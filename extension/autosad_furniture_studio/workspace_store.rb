# frozen_string_literal: true

require 'json'
require_relative 'image_store'
require 'tempfile'
require 'base64'
require 'zlib'
require_relative 'recipe'
require_relative 'parameters'

module Autosad
  module FurnitureStudio
    # Portable canvas documents contain design data only. Paths always come
    # from SketchUp's native file picker, never from a message in the canvas.
    module WorkspaceStore
      MAX_BYTES = 24 * 1024 * 1024
      MAX_IMAGE_BYTES = 8 * 1024 * 1024
      ROOT_KEYS = %w[format version title updatedAt view nodes images brief dimensions recipe root_transform history activeSeq messages].freeze
      PRIVATE_KEYS = %w[account accounts accountlabel email password apikey api_key tripo_api_key tripoapikey access_token accesstoken refresh_token refreshtoken authorization auth credentials token codex_executable executable busy connected connecting].freeze
      # Version 2 stores each distinct mesh array once as deflated binary; see
      # ui/workspace_pack.js. width: numbers per row, rows: largest single mesh.
      MESH_KINDS = {
        'v' => { key: 'vertices', width: 3, bytes: 8, rows: 30_000, format: 'E*' },
        'f' => { key: 'faces', width: 3, bytes: 2, rows: 60_000, format: 'v*' },
        'uv' => { key: 'uvs', width: 2, bytes: 8, rows: 30_000, format: 'E*' }
      }.freeze
      MAX_VERSIONS = 40
      MAX_BLOBS = (MAX_VERSIONS + 1) * Recipe::MAX_PARTS * 3
      MAX_ELEMENTS = 8_000_000
      IDENTITY = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0].freeze

      module_function

      # Returns an independent copy in the form it was given (version 1 or 2).
      def validate(value)
        invalid!('畫布資料必須是物件。') unless value.is_a?(Hash)
        invalid!('這不是支援的建模畫布檔案。') unless value['format'] == 'autosad-model-canvas' && [1, 2].include?(value['version'])
        if value['version'] == 2
          # The limit applies to what is stored; expand only after checking it.
          encoded = encode(value)
          validate_document(expand(value))
        else
          validate_document(value)
          encoded = encode(value)
        end
        # JSON round trip ensures no external mutable objects escape validation.
        JSON.parse(encoded)
      rescue JSON::GeneratorError, JSON::NestingError, TypeError, ArgumentError => error
        raise error if error.is_a?(WorkspaceError)
        raise WorkspaceError, "畫布格式無效：#{error.message}"
      end

      def encode(value)
        encoded = JSON.generate(value)
        invalid!('畫布超過 24 MB，請減少參考圖片或版本。') if encoded.bytesize > MAX_BYTES
        encoded
      end

      # Turns a version 2 document into the version 1 form. Identical stored
      # recipes share one object, so each is validated only once.
      def expand(value)
        blobs = value['blobs']
        invalid_mesh! unless blobs.is_a?(Array) && blobs.length <= MAX_BLOBS
        history = value.fetch('history', [])
        invalid!('history 記錄過多。') unless history.is_a?(Array) && history.length <= MAX_VERSIONS
        blobs.each { |blob| validate_blob(blob) }

        recipes = [value['recipe']] + history.map { |entry| entry.is_a?(Hash) ? entry['recipe'] : nil }
        used = {}
        total = 0
        recipes.compact.each do |recipe|
          total += count_elements(recipe, blobs, used)
          if total > MAX_ELEMENTS
            invalid!('版本的網格資料總量超過上限（800 萬筆頂點、面與 UV），請刪除部分版本。')
          end
        end
        invalid_mesh! unless used.length == blobs.length

        rows = blobs.map { |blob| inflate_blob(blob) }
        shared = {}
        full = lambda do |recipe|
          next recipe unless recipe
          shared[recipe] ||= recipe.merge('parts' => recipe['parts'].map { |part| expand_part(part, rows) })
        end
        result = value.reject { |key, _| key == 'blobs' }.merge('version' => 1)
        result['recipe'] = full.call(value['recipe']) if value.key?('recipe')
        if value.key?('history')
          result['history'] = history.map do |entry|
            entry.is_a?(Hash) && entry.key?('recipe') ? entry.merge('recipe' => full.call(entry['recipe'])) : entry
          end
        end
        result
      end

      def validate_blob(blob)
        invalid_mesh! unless blob.is_a?(Hash) && blob.keys.sort == %w[data kind n]
        kind = MESH_KINDS[blob['kind']]
        count = blob['n']
        invalid_mesh! unless kind && count.is_a?(Integer) && count.between?(1, kind[:rows])
        # Deflate grows incompressible input by only a few bytes per block.
        longest = ((count * kind[:width] * kind[:bytes] * 1.01 + 64) / 3).ceil * 4
        invalid_mesh! unless blob['data'].is_a?(String) && blob['data'].bytesize <= longest
      end

      # Checks one stored recipe's references and budget before anything is built.
      def count_elements(recipe, blobs, used)
        parts = recipe.is_a?(Hash) && recipe['parts']
        invalid_mesh! unless parts.is_a?(Array) && parts.length <= Recipe::MAX_PARTS
        counts = { 'v' => 0, 'f' => 0, 'uv' => 0 }
        parts.each do |part|
          next unless part.is_a?(Hash) && part['kind'] == 'mesh'
          MESH_KINDS.each do |name, kind|
            reference = part[kind[:key]]
            next if reference.nil? && name == 'uv'
            unless reference.is_a?(Integer) && reference >= 0 && reference < blobs.length && blobs[reference]['kind'] == name
              invalid!('畫布參照了不存在或類型不符的網格資料。')
            end
            used[reference] = true
            counts[name] += blobs[reference]['n']
          end
        end
        if counts['v'] > Recipe::MAX_TOTAL_VERTICES || counts['f'] > Recipe::MAX_TOTAL_TRIANGLES
          invalid!('模型超出 60,000 個頂點或 100,000 個三角面的限制，請減少分段或零件。')
        end
        counts.values.sum
      end

      def inflate_blob(blob)
        kind = MESH_KINDS.fetch(blob['kind'])
        size = blob['n'] * kind[:width] * kind[:bytes]
        packed = Base64.strict_decode64(blob['data'])
        raw = ''.b
        inflater = Zlib::Inflate.new
        begin
          inflater.inflate(packed) do |chunk|
            raw << chunk
            invalid_mesh! if raw.bytesize > size
          end
          invalid_mesh! unless inflater.finished? && inflater.total_in == packed.bytesize && raw.bytesize == size
        ensure
          inflater.close
        end
        numbers = raw.unpack(kind[:format])
        if blob['kind'] == 'f'
          previous = 0
          numbers.map! { |difference| previous = (previous + difference) & 0xffff }
        end
        numbers.each_slice(kind[:width]).to_a
      rescue Zlib::Error, ArgumentError => error
        raise error if error.is_a?(WorkspaceError)
        invalid_mesh!
      end

      def expand_part(part, rows)
        return part unless part.is_a?(Hash) && part['kind'] == 'mesh'
        full = part.dup
        MESH_KINDS.each_value do |kind|
          reference = part[kind[:key]]
          full[kind[:key]] = rows[reference] unless reference.nil?
        end
        full
      end

      def invalid_mesh!
        invalid!('畫布的網格資料損毀或格式不符。')
      end

      def validate_document(value)
        invalid!('畫布包含未支援的資料欄位。') unless (value.keys - ROOT_KEYS).empty?
        invalid!('畫布名稱格式錯誤。') unless value['title'].is_a?(String) && value['title'].length <= 160
        if value.key?('updatedAt') && (!value['updatedAt'].is_a?(String) || value['updatedAt'].length > 64)
          invalid!('畫布修改時間格式錯誤。')
        end
        invalid!('建模描述格式錯誤。') if value.key?('brief') && (!value['brief'].is_a?(String) || value['brief'].length > 12_000)
        invalid!('畫布視角格式錯誤。') if value.key?('view') && !value['view'].is_a?(Hash)
        invalid!('畫布節點格式錯誤。') if value.key?('nodes') && !value['nodes'].is_a?(Array) && !value['nodes'].is_a?(Hash)
        invalid!('畫布節點過多。') if value['nodes'] && value['nodes'].length > 64
        %w[history messages].each do |key|
          next unless value.key?(key)
          invalid!("#{key} 必須是清單。") unless value[key].is_a?(Array)
          limit = key == 'history' ? 40 : 160
          invalid!("#{key} 記錄過多。") if value[key].length > limit
        end
        unless value['activeSeq'].nil?
          seq = value['activeSeq']
          matches = value.fetch('history', []).count { |entry| entry.is_a?(Hash) && seq.eql?(entry['seq']) }
          unless seq.is_a?(Integer) && seq.between?(1, 99_999_999) && matches == 1
            invalid!('目前版本編號必須對應到唯一的歷史版本。')
          end
        end
        if value.key?('dimensions')
          invalid!('尺寸格式錯誤。') unless value['dimensions'].is_a?(Hash)
          invalid!('尺寸欄位不支援。') unless (value['dimensions'].keys - %w[width depth height]).empty?
          value['dimensions'].each_value do |dimension|
            next if dimension.nil? || dimension == ''
            number = Float(dimension)
            invalid!('尺寸需介於 1 至 10,000 mm。') unless number.finite? && number.between?(1, 10_000)
          end
        end
        validate_images(value['images']) if value.key?('images')
        validate_tree(value, 0, nil, {}.compare_by_identity)
      end

      class WorkspaceError < ArgumentError; end

      def validate_transform(value)
        invalid!('模型變換需包含 16 個數字。') unless value.is_a?(Array) && value.length == 16
        matrix = value.map do |number|
          invalid!('模型變換包含無效數字。') unless number.is_a?(Numeric) && number.finite?
          number.to_f
        end
        unless [3, 7, 11].all? { |i| matrix[i].abs < 1.0e-9 } && (matrix[15] - 1.0).abs < 1.0e-9
          invalid!('模型只支援仿射變換。')
        end
        invalid!('模型位置超出支援範圍。') unless [12, 13, 14].all? { |i| matrix[i].abs <= Recipe::MAX_POSITION_MM }
        invalid!('模型縮放超出支援範圍。') unless (0..11).all? { |i| matrix[i].abs <= 10_000 }
        determinant = matrix[0] * (matrix[5] * matrix[10] - matrix[9] * matrix[6]) -
                      matrix[4] * (matrix[1] * matrix[10] - matrix[9] * matrix[2]) +
                      matrix[8] * (matrix[1] * matrix[6] - matrix[5] * matrix[2])
        invalid!('模型變換不可壓成零厚度。') unless determinant.finite? && determinant.abs > 1.0e-9
        matrix
      end

      def validate_images(images)
        invalid!("參考圖片最多 #{ImageStore::MAX_IMAGES} 張。") unless images.is_a?(Array) && images.length <= ImageStore::MAX_IMAGES
        images.each do |entry|
          invalid!('參考圖片格式錯誤。') unless entry.is_a?(Hash)
          invalid!('參考圖視角無效。') unless ImageStore::VIEWS.include?(entry.fetch('view', 'auto'))
          mime = entry['mime']
          invalid!('參考圖片只支援 PNG、JPEG、WebP。') unless %w[image/png image/jpeg image/webp].include?(mime)
          invalid!('圖片名稱格式錯誤。') unless entry['name'].is_a?(String) && entry['name'].length <= 240
          data = entry['data']
          invalid!('參考圖片資料格式錯誤。') unless data.is_a?(String) && data.bytesize <= (MAX_IMAGE_BYTES * 4 / 3 + 4)
          decoded = Base64.strict_decode64(data)
          invalid!('單張參考圖片不可超過 8 MB。') if decoded.bytesize > MAX_IMAGE_BYTES
          recognized = case mime
                       when 'image/png' then decoded.start_with?("\x89PNG\r\n\x1A\n".b)
                       when 'image/jpeg' then decoded.start_with?("\xFF\xD8\xFF".b)
                       when 'image/webp' then decoded.start_with?('RIFF') && decoded.byteslice(8, 4) == 'WEBP'
                       end
          invalid!('圖片內容與格式不符。') unless recognized
        end
      end

      def validate_tree(value, depth, key, checked)
        invalid!('畫布資料巢狀層級太深。') if depth > 24
        if key == 'parameters'
          Parameters.validate(value)
          return
        end
        if key == 'recipe'
          unless value.nil? || checked[value]
            Recipe.validate(value)
            checked[value] = true
          end
          return
        end
        if key == 'root_transform'
          validate_transform(value) unless value.nil?
          return
        end
        case value
        when Hash
          invalid!('畫布物件欄位過多。') if value.length > 128
          value.each do |child_key, child|
            invalid!('畫布欄位名稱無效。') unless child_key.is_a?(String) && child_key.length <= 128
            invalid!('畫布不儲存帳號或憑證資料。') if PRIVATE_KEYS.include?(child_key.downcase)
            validate_tree(child, depth + 1, child_key, checked)
          end
        when Array
          invalid!('畫布清單過長。') if value.length > 512
          value.each { |item| validate_tree(item, depth + 1, nil, checked) }
        when String
          limit = key == 'data' ? (MAX_IMAGE_BYTES * 4 / 3 + 4) : 64_000
          invalid!('畫布文字超過支援長度。') if value.bytesize > limit
          invalid!('畫布文字編碼錯誤。') unless value.valid_encoding?
        when Numeric
          invalid!('畫布包含無效數字。') unless value.finite?
        when NilClass, TrueClass, FalseClass
          nil
        else
          invalid!('畫布包含無法儲存的資料。')
        end
      end

      def read(path)
        invalid!('畫布檔案超過 24 MB。') if File.size(path) > MAX_BYTES
        bytes = File.binread(path, MAX_BYTES + 1)
        invalid!('畫布檔案超過 24 MB。') if bytes.bytesize > MAX_BYTES
        bytes.force_encoding(Encoding::UTF_8)
        invalid!('畫布必須使用 UTF-8 編碼。') unless bytes.valid_encoding?
        validate(JSON.parse(bytes, max_nesting: 32))
      rescue JSON::ParserError => error
        raise WorkspaceError, "無法讀取畫布 JSON：#{error.message}"
      end

      def write(path, value)
        write_validated(path, validate(value))
      end

      # For the result of validate only: a long history takes seconds to check.
      def write_validated(path, workspace)
        write_json(path, workspace)
      end

      def write_recipe(path, recipe)
        write_json(path, Recipe.validate(recipe))
      end

      def write_json(path, value)
        bytes = JSON.generate(value)
        directory = File.dirname(File.expand_path(path))
        temporary = Tempfile.new(['.autosad-canvas-', '.json'], directory, binmode: true)
        begin
          temporary.write(bytes)
          temporary.flush
          temporary.fsync
          temporary.close
          File.rename(temporary.path, path)
        ensure
          temporary.close unless temporary.closed?
          temporary.unlink
        end
        true
      end
      private_class_method :write_json

      def invalid!(message)
        raise WorkspaceError, message
      end
    end
  end
end
