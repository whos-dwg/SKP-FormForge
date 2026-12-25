# frozen_string_literal: true

require 'fileutils'
require 'json'
require 'net/http'
require 'openssl'
require 'securerandom'
require 'tmpdir'
require 'uri'
require_relative 'provider'

module Autosad
  module FurnitureStudio
    module Cloud3D
      # Tripo3D Official OpenAPI v3 provider (pure Ruby 3.2 stdlib).
      class TripoProvider < Provider
        DEFAULT_BASE_URL = 'https://openapi.tripo3d.ai/v3'
        # v3 has no server-side default and rejects requests without a version.
        DEFAULT_MODEL_VERSION = 'v3.1-20260211'
        TASK_PATHS = {
          image_to_model: '/generation/image-to-model',
          multiview_to_model: '/generation/multiview-to-model',
          mesh_segmentation: '/mesh/segment',
          texture_model: '/models/texture'
        }.freeze
        MAX_UPLOAD_BYTES = 20 * 1024 * 1024
        MIN_FACE_LIMIT = 5_000
        DEFAULT_FACE_LIMIT = 30_000
        MAX_FACE_LIMIT = 100_000
        DEFAULT_POLL_INTERVAL = 2.0
        DEFAULT_TIMEOUT = 600.0
        OPEN_TIMEOUT = 30
        READ_TIMEOUT = 120
        MAX_REDIRECTS = 3

        SUPPORTED_VIEWS = %w[auto front back side right left angle reverse].freeze
        VALID_SEGMENTATIONS = %w[simple balanced detailed none].freeze
        MODEL_OUTPUT_KEYS = %w[model_url].freeze
        TERMINAL_FAILURE_STATUSES = %w[failed banned expired unknown].freeze

        PNG_MAGIC = "\x89PNG\r\n\x1A\n".b.freeze
        JPEG_MAGIC = "\xFF\xD8\xFF".b.freeze
        RIFF_MAGIC = 'RIFF'.b.freeze
        WEBP_MAGIC = 'WEBP'.b.freeze
        GLB_MAGIC = 'glTF'.b.freeze

        INSUFFICIENT_BALANCE = 2010
        BUSY_CODES = [1007, 2000].freeze
        DROPPED_CONNECTION = [Errno::ECONNABORTED, Errno::ECONNRESET, Errno::EPIPE, EOFError].freeze

        ALLOWED_EXTENSIONS = %w[.png .jpg .jpeg .webp].freeze

        # Default Net::HTTP transport with SSL, timeouts, and redirect support.
        class NetHttpAdapter
          def initialize(open_timeout: OPEN_TIMEOUT, read_timeout: READ_TIMEOUT, max_redirects: MAX_REDIRECTS)
            @open_timeout = open_timeout
            @read_timeout = read_timeout
            @max_redirects = max_redirects
          end

          def request(method, uri, headers: {}, body: nil, timeout: nil)
            target = uri.is_a?(URI) ? uri : URI.parse(uri.to_s)
            http = build_http(target, timeout || @read_timeout)
            req = build_request(method, target, headers, body)
            res = http.request(req)
            {
              status: res.code.to_i,
              body: res.body.to_s,
              headers: res.to_hash
            }
          end

          def download(url, dest_path, timeout: nil)
            current_url = url.to_s
            redirects = 0

            loop do
              target = URI.parse(current_url)
              http = build_http(target, timeout || @read_timeout)
              req = Net::HTTP::Get.new(target.request_uri)

              redirect_target = nil
              http.request(req) do |res|
                code = res.code.to_i
                if res.is_a?(Net::HTTPRedirection) && res['location']
                  redirects += 1
                  if redirects > @max_redirects
                    raise ApiError.new('下載 GLB 模型時重新導向次數過多。', status_code: code)
                  end

                  redirect_target = URI.join(current_url, res['location']).to_s
                elsif code >= 200 && code < 300
                  FileUtils.mkdir_p(File.dirname(dest_path))
                  write_stream(dest_path, res)
                  return dest_path
                else
                  raise ApiError.new("下載 GLB 模型失敗（HTTP #{code}）。", status_code: code)
                end
              end

              current_url = redirect_target
            end
          end

          private

          def build_http(uri, read_timeout)
            http = Net::HTTP.new(uri.host, uri.port)
            if uri.scheme == 'https'
              http.use_ssl = true
              http.verify_mode = OpenSSL::SSL::VERIFY_PEER
              ca_file = resolve_ca_file
              if ca_file
                store = OpenSSL::X509::Store.new
                store.add_file(ca_file)
                http.cert_store = store
              end
            end
            http.open_timeout = @open_timeout
            http.read_timeout = read_timeout
            http
          end

          def resolve_ca_file
            candidates = []
            candidates << ENV['SSL_CERT_FILE'] if ENV['SSL_CERT_FILE'] && !ENV['SSL_CERT_FILE'].empty?
            if defined?(OpenSSL::X509::DEFAULT_CERT_FILE) && OpenSSL::X509::DEFAULT_CERT_FILE
              candidates << OpenSSL::X509::DEFAULT_CERT_FILE
            end
            if defined?(Sketchup) && Sketchup.respond_to?(:find_support_file)
              found = Sketchup.find_support_file('Tools/cacert.pem')
              candidates << found if found && !found.empty?
            end
            $LOAD_PATH.each do |entry|
              next unless entry.is_a?(String) && entry.end_with?('RubyStdLib')
              candidates << File.expand_path('../cacert.pem', entry)
            end
            candidates.find { |path| File.file?(path) }
          end

          def build_request(method, uri, headers, body)
            req_class = case method.to_s.downcase
                        when 'get' then Net::HTTP::Get
                        when 'post' then Net::HTTP::Post
                        when 'put' then Net::HTTP::Put
                        when 'delete' then Net::HTTP::Delete
                        else
                          raise ArgumentError, "Unsupported HTTP method: #{method}"
                        end
            req = req_class.new(uri.request_uri)
            headers.each { |k, v| req[k] = v.to_s }
            req.body = body unless body.nil?
            req
          end

          def write_stream(dest_path, response)
            File.open(dest_path, 'wb') do |file|
              response.read_body { |chunk| file.write(chunk) }
            end
          rescue StandardError
            FileUtils.rm_f(dest_path)
            raise
          end
        end

        attr_reader :base_url

        def initialize(api_key:, base_url: DEFAULT_BASE_URL, http_adapter: nil, sleep_fn: nil, clock_fn: nil)
          @api_key = api_key.to_s.strip
          raise AuthenticationError, '請先輸入 Tripo3D API Key。' if @api_key.empty?

          @base_url = base_url.to_s.sub(%r{/+\z}, '')
          @http_adapter = http_adapter || NetHttpAdapter.new
          @sleep_fn = sleep_fn || ->(seconds) { sleep(seconds) }
          @clock_fn = clock_fn || -> { Process.clock_gettime(Process::CLOCK_MONOTONIC) }
        end

        def id
          'tripo'
        end

        def display_name
          'Tripo3D'
        end

        def capabilities
          {
            multiview: true,
            segmentation: true,
            pbr_textures: true,
            max_images: 4
          }
        end

        def verify_key
          response = api_request(:get, '/account/balance')
          data = response['data'].is_a?(Hash) ? response['data'] : {}
          {
            valid: true,
            balance: data['balance'],
            frozen: data['frozen'],
            raw: response
          }
        end

        def upload_image(path)
          format = inspect_image_file(path)
          upload_inspected_image(path, format)
        end

        def generate(request, &on_progress)
          opts = normalize_request(request)
          deadline = @clock_fn.call + opts[:timeout]

          check_cancelled!(opts[:cancel_check])

          # Step 1: Upload images
          uploaded = upload_all_images(opts[:images], opts[:cancel_check], on_progress)

          # Step 2: Generate 3D model
          check_cancelled!(opts[:cancel_check])
          gen_type, gen_payload = build_generation_payload(uploaded, opts)
          fetch_opt(request, :before_submit)&.call
          gen_task_id = submit_task(gen_type, gen_payload)
          fetch_opt(request, :on_task_id)&.call(validate_id!(gen_task_id))
          gen_task_data = poll_task(
            gen_task_id,
            stage: 'generate',
            progress_range: 15..55,
            message: '正在生成 3D 幾何模型…',
            deadline: deadline,
            timeout: opts[:timeout],
            poll_interval: opts[:poll_interval],
            cancel_check: opts[:cancel_check],
            on_progress: on_progress
          )

          last_task_id = gen_task_id
          last_task_data = gen_task_data
          seg_task_id = nil
          texture_task_id = nil

          # Step 3: Mesh segmentation (unless 'none')
          unless opts[:segmentation] == 'none'
            check_cancelled!(opts[:cancel_check])
            seg_payload = { original_model_task_id: gen_task_id }
            if opts[:part_names] && !opts[:part_names].empty?
              seg_payload[:part_names] = opts[:part_names]
            end

            seg_task_id = submit_task(:mesh_segmentation, seg_payload)
            seg_task_data = poll_task(
              seg_task_id,
              stage: 'segment',
              progress_range: 55..85,
              message: '正在執行語意自動拆件…',
              deadline: deadline,
              timeout: opts[:timeout],
              poll_interval: opts[:poll_interval],
              cancel_check: opts[:cancel_check],
              on_progress: on_progress
            )
            last_task_id = seg_task_id
            last_task_data = seg_task_data
          end

          # Step 4: Optional PBR texture baking after segmentation
          if opts[:include_pbr_textures] && seg_task_id
            check_cancelled!(opts[:cancel_check])
            tex_payload = {
              original_model_task_id: seg_task_id,
              pbr: true
            }
            texture_task_id = submit_task(:texture_model, tex_payload)
            tex_task_data = poll_task(
              texture_task_id,
              stage: 'texture',
              progress_range: 85..95,
              message: '正在烘焙 PBR 材質貼圖…',
              deadline: deadline,
              timeout: opts[:timeout],
              poll_interval: opts[:poll_interval],
              cancel_check: opts[:cancel_check],
              on_progress: on_progress
            )
            last_task_id = texture_task_id
            last_task_data = tex_task_data
          end

          glb_path = download_result(last_task_id, last_task_data, opts, on_progress)
          {
            glb_path: glb_path,
            provider: id,
            task_ids: {
              generation: gen_task_id,
              segmentation: seg_task_id,
              texture: texture_task_id
            },
            metadata: {
              face_limit: opts[:face_limit],
              segmentation: opts[:segmentation],
              include_pbr_textures: opts[:include_pbr_textures],
              image_count: uploaded.length
            }
          }
        end

        # No submission or upload path, even when the remote task failed.
        def resume(task_id, request, &on_progress)
          validate_id!(task_id)
          opts = transfer_options(request)
          data = poll_task(
            task_id, stage: 'generate', progress_range: 0..95, message: '正在查詢原 Tripo3D 任務…',
            deadline: @clock_fn.call + opts[:timeout], timeout: opts[:timeout],
            poll_interval: opts[:poll_interval], cancel_check: opts[:cancel_check], on_progress: on_progress
          )
          {
            glb_path: download_result(task_id, data, opts, on_progress),
            provider: id, task_ids: { generation: task_id, segmentation: nil, texture: nil }
          }
        end

        private

        def validate_id!(task_id)
          unless task_id.is_a?(String) && task_id.match?(/\A[a-zA-Z0-9_-]{1,128}\z/) && !task_id.include?(@api_key)
            raise ApiError, 'Tripo3D 任務 ID 無效，請先核對供應商紀錄。'
          end
          task_id
        end

        def download_result(last_task_id, last_task_data, opts, on_progress)
          # Step 5: Download and validate GLB
          check_cancelled!(opts[:cancel_check])
          emit_progress(on_progress, stage: 'download', progress: 95, message: '正在下載 GLB 3D 模型…')
          model_url = extract_model_url(last_task_data)
          safe_id = last_task_id.to_s.gsub(/[^A-Za-z0-9._-]/, '_')
          glb_path = File.join(opts[:output_dir], "#{safe_id}.glb")
          FileUtils.mkdir_p(opts[:output_dir])
          download_and_validate_glb(model_url, glb_path)

          emit_progress(on_progress, stage: 'complete', progress: 100, message: '雲端 3D 模型生成完成。')

          glb_path
        end

        def redact(text)
          Cloud3D.redact(text, @api_key)
        end

        def fetch_opt(hash, key, default = nil)
          return default unless hash.is_a?(Hash)

          sym_key = key.to_sym
          str_key = key.to_s
          if hash.key?(sym_key)
            hash[sym_key]
          elsif hash.key?(str_key)
            hash[str_key]
          else
            default
          end
        end

        def normalize_request(request)
          raise Error, '請求參數必須是 Hash。' unless request.is_a?(Hash)

          raw_images = fetch_opt(request, :images)
          unless raw_images.is_a?(Array) && !raw_images.empty? && raw_images.length <= capabilities[:max_images]
            raise Error, "請提供 1 至 #{capabilities[:max_images]} 張參考圖片。"
          end

          images = raw_images.map do |entry|
            if entry.is_a?(String)
              path = entry
              view = 'auto'
            elsif entry.is_a?(Hash)
              path = fetch_opt(entry, :path).to_s
              view = fetch_opt(entry, :view, 'auto').to_s.strip.downcase
              view = 'auto' if view.empty?
            else
              raise Error, '參考圖片項目格式無效。'
            end

            unless SUPPORTED_VIEWS.include?(view)
              raise Error, "不支援的視角標籤：#{view}"
            end

            { path: path, view: view }
          end

          raw_face_limit = fetch_opt(request, :face_limit, DEFAULT_FACE_LIMIT)
          face_limit = raw_face_limit.nil? ? DEFAULT_FACE_LIMIT : raw_face_limit.to_i
          face_limit = face_limit.clamp(MIN_FACE_LIMIT, MAX_FACE_LIMIT)

          segmentation = fetch_opt(request, :segmentation, 'balanced').to_s.strip.downcase
          segmentation = 'balanced' if segmentation.empty?
          unless VALID_SEGMENTATIONS.include?(segmentation)
            raise Error, "不支援的拆件模式：#{segmentation}"
          end

          include_pbr = !!fetch_opt(request, :include_pbr_textures, false)
          generate_parts = !!fetch_opt(request, :generate_parts, false)

          raw_model_version = fetch_opt(request, :model_version, nil)
          model_version = raw_model_version.nil? ? nil : raw_model_version.to_s.strip
          model_version = DEFAULT_MODEL_VERSION if model_version.nil? || model_version.empty?

          raw_geom_q = fetch_opt(request, :geometry_quality, nil)
          geometry_quality = raw_geom_q.nil? ? nil : raw_geom_q.to_s.strip
          geometry_quality = nil if geometry_quality && geometry_quality.empty?

          raw_tex_q = fetch_opt(request, :texture_quality, nil)
          texture_quality = raw_tex_q.nil? ? nil : raw_tex_q.to_s.strip
          texture_quality = nil if texture_quality && texture_quality.empty?

          raw_part_names = fetch_opt(request, :part_names, nil)
          part_names = raw_part_names.is_a?(Array) ? raw_part_names.map(&:to_s).reject(&:empty?) : nil

          transfer_options(request).merge(
            images: images,
            face_limit: face_limit,
            segmentation: segmentation,
            include_pbr_textures: include_pbr,
            generate_parts: generate_parts,
            model_version: model_version,
            geometry_quality: geometry_quality,
            texture_quality: texture_quality,
            part_names: part_names
          )
        end

        def transfer_options(request)
          raw_output_dir = fetch_opt(request, :output_dir)
          output_dir = raw_output_dir.to_s.strip
          output_dir = Dir.tmpdir if output_dir.empty?

          poll_interval = fetch_opt(request, :poll_interval, DEFAULT_POLL_INTERVAL).to_f
          poll_interval = 0.0 if poll_interval.negative?

          timeout = fetch_opt(request, :timeout, DEFAULT_TIMEOUT).to_f
          timeout = DEFAULT_TIMEOUT if timeout <= 0.0

          cancel_check = fetch_opt(request, :cancel_check, nil)
          if cancel_check && !cancel_check.respond_to?(:call)
            raise Error, 'cancel_check 必須為可呼叫物件。'
          end

          {
            output_dir: output_dir,
            poll_interval: poll_interval,
            timeout: timeout,
            cancel_check: cancel_check
          }
        end

        def inspect_image_file(path)
          file_path = path.to_s
          if file_path.empty? || !File.file?(file_path)
            raise Error, redact("找不到參考圖片檔案：#{file_path}")
          end

          size = File.size(file_path)
          raise Error, redact("參考圖片檔案為空：#{file_path}") if size <= 0
          if size > MAX_UPLOAD_BYTES
            raise Error, redact("參考圖片超過 20 MB 上限：#{file_path}")
          end

          ext_name = File.extname(file_path).downcase
          if !ext_name.empty? && !ALLOWED_EXTENSIONS.include?(ext_name)
            raise Error, '僅支援 PNG、JPEG 或 WebP 格式的圖片檔案。'
          end

          bytes = File.binread(file_path)
          detected = detect_magic_format(bytes)
          unless detected
            raise Error, '圖片內容格式無效，僅支援 PNG、JPEG 或 WebP。'
          end

          detected.merge(bytes: bytes)
        end

        def detect_magic_format(bytes)
          if bytes.bytesize >= 8 && bytes.start_with?(PNG_MAGIC)
            { ext: 'png', mime: 'image/png' }
          elsif bytes.bytesize >= 3 && bytes.start_with?(JPEG_MAGIC)
            { ext: 'jpg', mime: 'image/jpeg' }
          elsif bytes.bytesize >= 12 && bytes.byteslice(0, 4) == RIFF_MAGIC && bytes.byteslice(8, 4) == WEBP_MAGIC
            { ext: 'webp', mime: 'image/webp' }
          end
        end

        def sanitize_filename(name)
          cleaned = name.to_s.gsub(/["\r\n\\]/, '_')
          cleaned.empty? ? 'image.png' : cleaned
        end

        def build_multipart_body(boundary:, field_name:, filename:, content_type:, bytes:)
          body = String.new(encoding: Encoding::BINARY)
          body << "--#{boundary}\r\n".b
          body << "Content-Disposition: form-data; name=\"#{field_name}\"; filename=\"#{filename}\"\r\n".b
          body << "Content-Type: #{content_type}\r\n\r\n".b
          body << bytes.b
          body << "\r\n--#{boundary}--\r\n".b
          body
        end

        def upload_inspected_image(path, format)
          boundary = "----AutosadTripoBoundary#{SecureRandom.hex(16)}"
          body = build_multipart_body(
            boundary: boundary,
            field_name: 'file',
            filename: sanitize_filename(File.basename(path)),
            content_type: format[:mime],
            bytes: format[:bytes]
          )

          response = api_request(
            :post,
            '/files',
            body: body,
            headers: { 'Content-Type' => "multipart/form-data; boundary=#{boundary}" }
          )

          token = response.dig('data', 'file_token').to_s.strip
          if token.empty?
            raise ApiError.new(redact('Tripo3D 上傳圖片成功，但未回傳 file_token。'))
          end

          token
        end

        def upload_all_images(images, cancel_check, on_progress)
          total = images.length
          uploaded = []

          images.each_with_index do |img, idx|
            check_cancelled!(cancel_check)
            pct = 2 + ((idx.to_f / total) * 12).round
            emit_progress(on_progress, stage: 'upload', progress: pct, message: '正在上傳參考圖片…')

            format = inspect_image_file(img[:path])
            token = upload_inspected_image(img[:path], format)
            uploaded << { ext: format[:ext], token: token, view: img[:view] }
          end

          emit_progress(on_progress, stage: 'upload', progress: 15, message: '參考圖片上傳完成。')
          uploaded
        end

        def build_generation_payload(uploaded, opts)
          use_parts = opts[:generate_parts] == true
          use_texture = use_parts ? false : opts[:include_pbr_textures]
          type = uploaded.length == 1 ? :image_to_model : :multiview_to_model
          payload = if type == :image_to_model
                      {
                        file: {
                          type: uploaded[0][:ext],
                          file_token: uploaded[0][:token]
                        },
                        face_limit: opts[:face_limit],
                        texture: use_texture,
                        pbr: use_texture
                      }
                    else
                      {
                        files: build_multiview_slots(uploaded),
                        face_limit: opts[:face_limit],
                        texture: use_texture,
                        pbr: use_texture
                      }
                    end

          payload[:model_version] = opts[:model_version]
          payload[:geometry_quality] = opts[:geometry_quality] if opts[:geometry_quality]
          payload[:texture_quality] = opts[:texture_quality] if use_texture && opts[:texture_quality]
          payload[:generate_parts] = true if use_parts
          [type, payload]
        end

        # Build 4-slot [front, left, back, right] array for Tripo multiview_to_model.
        def build_multiview_slots(uploaded)
          slots = Array.new(4)
          unslotted = []

          uploaded.each do |item|
            preferred = case item[:view]
                        when 'front' then 0
                        when 'left', 'side' then 1
                        when 'back' then 2
                        when 'right' then 3
                        else nil
                        end

            if preferred && slots[preferred].nil?
              slots[preferred] = item
            else
              unslotted << item
            end
          end

          unslotted.each do |item|
            empty_idx = slots.index(nil)
            slots[empty_idx] = item if empty_idx
          end

          if slots[0].nil?
            first_item = uploaded.first
            current_idx = slots.index { |s| s.equal?(first_item) }
            slots[current_idx] = nil if current_idx
            slots[0] = first_item
          end

          slots.map do |item|
            item ? { type: item[:ext], file_token: item[:token] } : {}
          end
        end

        def submit_task(type, payload)
          response = api_request(
            :post,
            TASK_PATHS.fetch(type),
            body: JSON.generate(payload),
            headers: { 'Content-Type' => 'application/json' }
          )
          task_id = response.dig('data', 'task_id').to_s.strip
          if task_id.empty?
            raise ApiError.new(redact('Tripo3D 建立任務失敗，未回傳 task_id。'))
          end

          task_id
        end

        def poll_task(task_id, stage:, progress_range:, message:, deadline:, timeout:, poll_interval:, cancel_check:, on_progress:)
          encoded_id = URI.encode_www_form_component(task_id.to_s)

          loop do
            check_cancelled!(cancel_check)
            if @clock_fn.call > deadline
              raise TimeoutError, redact("Tripo3D 任務 #{task_id} 等待逾時（超過 #{timeout.round} 秒）。")
            end

            response = api_request(:get, "/tasks/#{encoded_id}")
            data = response['data']
            unless data.is_a?(Hash)
              raise ApiError.new(redact("Tripo3D 任務 #{task_id} 回傳格式異常。"))
            end

            status = data['status'].to_s.strip.downcase
            raw_pct = data['progress'].to_f.clamp(0.0, 100.0)
            mapped_pct = (progress_range.begin + (progress_range.end - progress_range.begin) * (raw_pct / 100.0)).round
            emit_progress(on_progress, stage: stage, progress: mapped_pct, message: message)

            case status
            when 'success'
              emit_progress(on_progress, stage: stage, progress: progress_range.end, message: message)
              return data
            when 'cancelled'
              raise CancelledError, redact("Tripo3D 任務 #{task_id} 已取消。")
            when *TERMINAL_FAILURE_STATUSES
              detail = data['error_message'] || data['message'] || data['error'] || data['reason']
              suffix = detail && !detail.to_s.strip.empty? ? "：#{detail}" : ''
              raise ApiError.new(
                redact("Tripo3D 任務 #{task_id} 失敗（狀態：#{status}）#{suffix}"),
                api_code: status
              )
            else
              remaining = deadline - @clock_fn.call
              if remaining <= 0
                raise TimeoutError, redact("Tripo3D 任務 #{task_id} 等待逾時（超過 #{timeout.round} 秒）。")
              end

              if poll_interval > 0
                @sleep_fn.call([poll_interval, remaining].min)
              end
            end
          end
        end

        def extract_model_url(task_data)
          output = task_data['output']
          if task_data['files_expired'] == true
            raise ApiError.new(redact('Tripo3D 只保留成品 7 天，這個任務的檔案已過期，無法再下載。'))
          end
          unless output.is_a?(Hash)
            raise ApiError.new(redact('Tripo3D 任務完成但缺少 output 欄位。'))
          end

          MODEL_OUTPUT_KEYS.each do |key|
            value = output[key]
            url = if value.is_a?(String)
                    value.strip
                  elsif value.is_a?(Hash)
                    (value['url'] || value[:url]).to_s.strip
                  end
            return url if url && !url.empty?
          end

          raise ApiError.new(redact('Tripo3D 任務已完成，但未找到有效的 GLB 模型下載連結。'))
        end

        def download_and_validate_glb(url, dest_path)
          execute_download(url, dest_path)

          unless File.file?(dest_path) && File.size(dest_path) >= 4
            FileUtils.rm_f(dest_path)
            raise Error, '下載的 GLB 檔案為空或不完整。'
          end

          magic = File.binread(dest_path, 4)
          unless magic == GLB_MAGIC
            FileUtils.rm_f(dest_path)
            raise Error, '下載的檔案不是有效的 GLB 模型（缺少 glTF 檔頭）。'
          end

          dest_path
        end

        def api_request(method, path, body: nil, headers: {}, timeout: READ_TIMEOUT)
          uri = URI.parse("#{@base_url}#{path}")
          req_headers = {
            'Authorization' => "Bearer #{@api_key}",
            'Accept' => 'application/json'
          }.merge(headers)

          raw_res = execute_request(method, uri, headers: req_headers, body: body, timeout: timeout)
          status, res_body = normalize_http_response(raw_res)

          parsed = parse_json_safe(res_body)
          api_code = parsed.is_a?(Hash) ? parsed['code'] : nil

          # v3 also answers 403 when the account has no points left.
          if status == 401 || (status == 403 && api_code.to_i != INSUFFICIENT_BALANCE)
            raise AuthenticationError, 'Tripo3D API Key 無效或已過期，請檢查設定。'
          end

          unless status >= 200 && status < 300
            api_msg = parsed.is_a?(Hash) ? (parsed['message'] || parsed['error']) : nil
            raise ApiError.new(
              redact(http_error_message(status, api_code, api_msg)),
              status_code: status,
              api_code: api_code
            )
          end

          unless parsed.is_a?(Hash)
            raise ApiError.new(redact('Tripo3D API 回傳了無效的 JSON 內容。'), status_code: status)
          end

          if parsed.key?('code') && parsed['code'].to_i != 0
            api_code = parsed['code']
            api_msg = parsed['message'] || parsed['error'] || '未知錯誤'
            raise ApiError.new(
              redact("Tripo3D API 回傳錯誤（代碼 #{api_code}）：#{api_msg}"),
              status_code: status,
              api_code: api_code
            )
          end

          parsed
        end

        # Gateway pages are HTML meant for a browser, so they never reach the user.
        def http_error_message(status, api_code, api_msg)
          return 'Tripo3D 點數不足，請先到 Tripo3D 後台加值。' if api_code.to_i == INSUFFICIENT_BALANCE
          if status == 429 || BUSY_CODES.include?(api_code.to_i)
            return "Tripo3D 目前請求過多（HTTP #{status}），請稍後再試。"
          end

          detail = api_msg.to_s.strip
          return "Tripo3D API 錯誤（HTTP #{status}）：#{detail[0, 300]}" unless detail.empty?
          return "Tripo3D 伺服器暫時無法使用（HTTP #{status}），請稍後再試。" if status >= 500

          "Tripo3D 無法處理這次請求（HTTP #{status}）。"
        end

        def execute_request(method, uri, headers:, body:, timeout:)
          if @http_adapter.respond_to?(:request)
            @http_adapter.request(method, uri, headers: headers, body: body, timeout: timeout)
          elsif @http_adapter.respond_to?(:call)
            @http_adapter.call(:request, method, uri, headers: headers, body: body, timeout: timeout)
          else
            raise Error, 'http_adapter 必須支援 request 方法或可呼叫介面。'
          end
        rescue Net::OpenTimeout, Net::ReadTimeout, Timeout::Error => e
          raise TimeoutError, redact("連線 Tripo3D 逾時：#{e.message}")
        rescue ApiError => e
          raise ApiError.new(redact(e.message), status_code: e.status_code, api_code: e.api_code)
        rescue Error => e
          raise e.class, redact(e.message)
        rescue *DROPPED_CONNECTION
          raise ApiError.new('與 Tripo3D 的連線中途中斷。請檢查網路，或防毒、VPN 軟體是否擋下連線。')
        rescue StandardError => e
          raise ApiError.new(redact("連線 Tripo3D 失敗：#{e.message}"))
        end

        def execute_download(url, dest_path)
          if @http_adapter.respond_to?(:download)
            @http_adapter.download(url, dest_path)
          elsif @http_adapter.respond_to?(:call)
            @http_adapter.call(:download, url, dest_path)
          else
            raise Error, 'http_adapter 必須支援 download 方法或可呼叫介面。'
          end
        rescue Net::OpenTimeout, Net::ReadTimeout, Timeout::Error => e
          raise TimeoutError, redact("下載 GLB 模型逾時：#{e.message}")
        rescue ApiError => e
          raise ApiError.new(redact(e.message), status_code: e.status_code, api_code: e.api_code)
        rescue Error => e
          raise e.class, redact(e.message)
        rescue StandardError => e
          raise ApiError.new(redact("下載 GLB 模型失敗：#{e.message}"))
        end

        def normalize_http_response(raw)
          if raw.is_a?(Hash)
            status = (raw[:status] || raw['status'] || raw[:code] || raw['code']).to_i
            body = (raw[:body] || raw['body']).to_s
            [status, body]
          elsif raw.respond_to?(:code) && raw.respond_to?(:body)
            [raw.code.to_i, raw.body.to_s]
          elsif raw.respond_to?(:status) && raw.respond_to?(:body)
            [raw.status.to_i, raw.body.to_s]
          else
            raise ApiError.new(redact('HTTP 配接器回傳了無法解析的回應物件。'))
          end
        end

        def parse_json_safe(text)
          return nil if text.nil? || text.strip.empty?

          JSON.parse(text)
        rescue JSON::ParserError
          nil
        end

        def check_cancelled!(cancel_check)
          return unless cancel_check && cancel_check.call

          raise CancelledError, '使用者已取消雲端 3D 生成任務。'
        end

        def emit_progress(on_progress, stage:, progress:, message:)
          return unless on_progress

          on_progress.call({ stage: stage, progress: progress, message: message })
        end
      end

      register('tripo', TripoProvider)
    end
  end
end
