# frozen_string_literal: true

require 'fileutils'
require 'base64'
require 'json'
require 'securerandom'
require 'tempfile'
require 'time'
require_relative 'workspace_store'

module Autosad
  module FurnitureStudio
    # Each file contains a bounded JSON header followed by one JSON body.
    # Listing never deserializes geometry. No index needs a second commit.
    class LibraryStore
      UUID = /\A[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z/
      HEADER_LIMIT = 136 * 1024
      BODY_LIMIT = 24 * 1024 * 1024
      JPEG = 'data:image/jpeg;base64,'
      BODY_KEYS = %w[recipe root_transform parameters].freeze
      FIELDS = {
        'finish' => %w[kind name category color opacity],
        'furniture' => %w[kind name category thumbnail dimensions partCount]
      }.freeze
      REQUESTS = {
        'library_list' => [], 'library_get' => ['id'],
        'library_add' => ['item'], 'library_remove' => ['id']
      }.freeze

      def initialize(directory = nil)
        unless directory
          base = ENV['LOCALAPPDATA']
          raise ArgumentError, '無法定位本機資產庫。' if base.to_s.empty?
          directory = File.join(base, 'AutosadModelCanvas', 'library-v1')
        end
        @directory = File.expand_path(directory)
      end

      def dispatch(action, payload)
        check(payload.is_a?(Hash) && payload.keys == REQUESTS[action])
        case action
        when 'library_list' then { 'items' => list }
        when 'library_get' then { 'item' => read(payload['id']) }
        when 'library_add' then { 'item' => add(payload['item']) }
        when 'library_remove'
          File.unlink(existing_path(payload['id']))
          { 'removed' => true }
        end
      rescue SystemCallError, IOError
        raise ArgumentError, '無法存取本機資產，請重新整理清單或檢查資料夾權限。'
      rescue JSON::JSONError
        raise ArgumentError, '資產資料格式錯誤。'
      end

      # Called only with the path chosen in the host save dialog.
      def export(path, item)
        check(File.extname(path).downcase == '.json')
        meta, body = normalize(item)
        bytes = JSON.generate(meta.merge(body))
        check(bytes.bytesize <= BODY_LIMIT)
        Tempfile.create(['.autosad-asset-', '.tmp'], File.dirname(path)) do |temp|
          temp.binmode
          temp.write(bytes)
          temp.flush
          temp.fsync
          temp.close
          File.rename(temp.path, path)
        end
      end

      private

      def check(condition)
        raise ArgumentError, '資產欄位或內容無效。' unless condition
      end

      def path(id)
        check(id.is_a?(String) && UUID.match?(id))
        File.join(@directory, "#{id}.jsonl")
      end

      def check_directory
        check(!File.symlink?(File.dirname(@directory)) && !File.symlink?(@directory))
      end

      def existing_path(id)
        file = path(id)
        check_directory
        check(File.lstat(file).file? && !File.symlink?(file))
        file
      end

      def list
        check_directory
        return [] unless File.directory?(@directory)

        items = Dir.children(@directory).filter_map do |file|
          next unless file.end_with?('.jsonl')
          id = file.delete_suffix('.jsonl')
          next unless UUID.match?(id)
          read(id, header_only: true)
        rescue ArgumentError, JSON::JSONError, Errno::ENOENT
          # A broken header or a concurrent removal affects only this item.
          next
        end
        items.sort_by { |item| item['createdAt'] }.reverse
      end

      def read(id, header_only: false)
        File.open(existing_path(id), 'rb') do |io|
          check(io.size <= HEADER_LIMIT + BODY_LIMIT)
          line = io.gets("\n", HEADER_LIMIT)
          check(line && line.end_with?("\n"))
          meta = JSON.parse(line, max_nesting: 8)
          check(meta.is_a?(Hash) && meta['id'] == id)
          stamp = meta['createdAt']
          check(stamp.is_a?(String) && stamp.length == 24 && Time.iso8601(stamp).utc.iso8601(3) == stamp)
          validate_meta(meta.except('id', 'createdAt'))
          return meta if header_only

          data = io.read(BODY_LIMIT + 1)
          check(data && data.bytesize <= BODY_LIMIT)
          body = JSON.parse(data, max_nesting: 32)
          meta.merge(validate_body(meta, body))
        end
      end

      def normalize(item)
        check(item.is_a?(Hash))
        meta = item.except(*BODY_KEYS)
        validate_meta(meta)
        body = validate_body(meta, item.slice(*BODY_KEYS))
        [meta, body]
      end

      def add(item)
        meta, body = normalize(item)
        meta.merge!('id' => SecureRandom.uuid, 'createdAt' => Time.now.utc.iso8601(3))
        header = JSON.generate(meta) + "\n"
        data = JSON.generate(body, max_nesting: 32)
        check(header.bytesize <= HEADER_LIMIT && data.bytesize <= BODY_LIMIT)
        check_directory
        FileUtils.mkdir_p(@directory)
        Tempfile.create(['asset-', '.tmp'], @directory) do |temp|
          temp.binmode
          temp.write(header)
          temp.write(data)
          temp.fsync
          temp.close
          # An atomic hard link fails if the UUID is already present.
          File.link(temp.path, path(meta['id']))
        end
        meta
      end

      def label(value, limit)
        check(value.is_a?(String) && value.valid_encoding? && value.length.between?(1, limit))
        check(!value.strip.empty? && !value.match?(%r{[[:cntrl:]]|[\\/]|(?:bearer\s+|(?:sk-|tsk_)[a-z0-9_-]{12,}|(?:api[_-]?key|password|token|authorization)["']?\s*[:=])}i))
      end

      def validate_meta(meta)
        fields = FIELDS[meta['kind']]
        check(fields && fields.length == meta.size && (meta.keys - fields).empty?)
        label(meta['name'], 80)
        label(meta['category'], 32)
        if meta['kind'] == 'finish'
          check(meta['color'].is_a?(String) && meta['color'].match?(/\A#[0-9a-f]{6}\z/i))
          opacity = meta['opacity']
          check(opacity.is_a?(Numeric) && opacity.finite? && opacity.between?(0.05, 1))
        else
          dims = meta['dimensions']
          check(dims.is_a?(Array) && dims.size == 3 && dims.all? { |n| n.is_a?(Numeric) && n.finite? && n.positive? })
          check(meta['partCount'].is_a?(Integer) && meta['partCount'].between?(1, Recipe::MAX_PARTS))
          thumb = meta['thumbnail']
          return if thumb == ''
          check(thumb.is_a?(String) && thumb.bytesize <= 128 * 1024 && thumb.start_with?(JPEG))
          bytes = Base64.strict_decode64(thumb.delete_prefix(JPEG))
          check(bytes.start_with?("\xff\xd8\xff".b) && bytes.end_with?("\xff\xd9".b))
        end
      end

      def validate_body(meta, body)
        check(body.is_a?(Hash) && (body.keys - BODY_KEYS).empty?)
        if meta['kind'] == 'finish'
          check(body.empty?)
          return {}
        end
        recipe = body['recipe']
        check(recipe.is_a?(Hash) && recipe.keys.all?(String))
        parts = recipe['parts']
        check(parts.is_a?(Array) && parts.size == meta['partCount'])
        parts.each do |part|
          check(part.is_a?(Hash) && part.keys.all?(String) && !part.key?('pbr_textures'))
        end
        clean = Recipe.validate(recipe)
        label(clean['name'], 128)
        clean['parts'].each do |part|
          label(part['id'], 64)
          label(part['name'], 128)
          label(part['material_group'], 64) if part['material_group']
        end
        matrix = body['root_transform']
        result = { 'recipe' => clean, 'root_transform' => matrix.nil? ? nil : WorkspaceStore.validate_transform(matrix) }
        result['parameters'] = Parameters.validate(body['parameters']) if body.key?('parameters')
        result
      rescue Recipe::ValidationError
        raise ArgumentError, '家具配方無效。'
      end
    end
  end
end
