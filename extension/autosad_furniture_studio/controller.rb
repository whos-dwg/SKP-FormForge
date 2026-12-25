# frozen_string_literal: true
require 'json'
require 'base64'
require 'uri'
require_relative 'codex_client'
require_relative 'recipe'
require_relative 'preview'
require_relative 'image_store'
require_relative 'prompt'
require_relative 'parameters'
require_relative 'adviser'
require_relative 'workspace_store'
require_relative 'library_store'
require_relative 'cloud_3d/provider'
require_relative 'cloud_3d/pending_task'
require_relative 'cloud_3d/tripo_provider'
require_relative 'cloud_3d/glb_parser'
require_relative 'cloud_3d/mesh_processor'

module Autosad
  module FurnitureStudio
    if defined?(Sketchup::ModelObserver)
      class DocumentRevisionObserver < Sketchup::ModelObserver
        def initialize(controller)
          @controller = controller
        end

        def onTransactionCommit(_model)
          @controller.document_changed
        end

        def onTransactionUndo(_model)
          @controller.document_changed
        end

        def onTransactionRedo(_model)
          @controller.document_changed
        end
      end
    end

    class Controller
      PREFERENCES = 'AutosadFurnitureStudio'.freeze
      TURN_IDLE_SECONDS = 300
      TURN_LIMIT_SECONDS = 1800
      CLOUD3D_DEFAULT_MODEL_VERSION = 'v3.1-20260211'.freeze
      CLOUD3D_DEFAULT_GEOMETRY_QUALITY = 'detailed'.freeze
      CLOUD3D_DEFAULT_FACE_LIMIT = 50_000

      def initialize(model)
        @model = model
        @preview = Preview.new(model)
        @images = ImageStore.new
        @client = nil
        @dialog = nil
        @connected = false
        @busy = false
        @account = nil
        @model_name = nil
        @thread_id = nil
        @turn_id = nil
        @recipe = nil
        @job_serial = 0
        @finished_turns = []
        @revision = 0
        @published_revision = 0
        @pending_task = Cloud3D::PendingTask.new
        @cloud_mutex = Mutex.new
        @cloud_queue = []
        @cloud_busy = false
        @cloud_cancel = false
        @cloud_serial = 0
        @cloud_balance = nil
        @cloud_provider_factory = nil
      end

      def bound_to?(model)
        @model.equal?(model)
      end

      def show
        @images = ImageStore.new unless @images && File.directory?(@images.directory) && !@images_closed
        @images_closed = false
        attach_observer
        if @dialog
          @dialog.show
          @dialog.bring_to_front
          return
        end
        @dialog = UI::HtmlDialog.new(
          dialog_title: "Autosad FormForge v#{VERSION} · SketchUp 2025",
          preferences_key: "#{PREFERENCES}Canvas", scrollable: false, resizable: true,
          width: 1380, height: 900, min_width: 900, min_height: 620,
          style: UI::HtmlDialog::STYLE_DIALOG
        )
        @dialog.add_action_callback('fs_action') { |_context, raw| receive(raw) }
        @dialog.set_on_closed { on_closed }
        @dialog.set_file(File.join(__dir__, 'ui', 'index.html'))
        @dialog.show
        @timer = UI.start_timer(0.1, true) { tick }
      end

      def close
        @dialog ? @dialog.close : on_closed
      end

      def receive(raw)
        raise ArgumentError, '訊息過大。' unless raw.is_a?(String) && raw.bytesize <= 35 * 1024 * 1024
        request = JSON.parse(raw)
        id = request['id']
        action = request['action']
        payload = request['payload'] || {}
        raise ArgumentError, '面板訊息格式錯誤。' unless id.is_a?(String) && action.is_a?(String) && payload.is_a?(Hash)
        result = dispatch(action, payload)
        # The preview event already carried the full model. Sending another
        # multi-megabyte recipe in the acknowledgement blocks the UI thread.
        result = {} if %w[apply_recipe accept discard].include?(action)
        emit('id' => id, 'ok' => true, 'result' => result || {})
      rescue StandardError => error
        emit('id' => id, 'ok' => false, 'error' => error.message) if id
        report(error.message)
      end

      def dispatch(action, payload)
        case action
        when 'library_list', 'library_get', 'library_add', 'library_remove'
          @library_store ||= LibraryStore.new
          @library_store.dispatch(action, payload)
        when 'library_export'
          require_idle!
          item = payload.fetch('item')
          filename = item.fetch('name').to_s.gsub(/[<>:"\\\/|?*\x00-\x1f]/, '_')[0, 80]
          path = UI.savepanel('匯出可攜資產', nil, "#{filename}.autosad-asset.json")
          return { 'saved' => false, 'cancelled' => true } unless path
          @library_store ||= LibraryStore.new
          @library_store.export(path, item)
          { 'saved' => true, 'name' => File.basename(path) }
        when 'ready'
          send_state
          send_preview
          { 'version' => VERSION, 'executable' => saved_executable, 'cloud3d' => cloud3d_status }
        when 'cloud3d_save_settings'
          cloud3d_save_settings(payload)
        when 'cloud3d_test_key'
          cloud3d_test_key
        when 'cloud3d_generate'
          cloud3d_generate(payload)
        when 'cloud3d_resume'
          cloud3d_start(nil)
        when 'cloud3d_received'
          delivered = @cloud_delivery
          if delivered && delivered['task_id'] && delivered['task_id'] == payload['task_id']
            @pending_task.clear(delivered)
            @cloud_delivery = nil
            send_state
          end
          cloud3d_status
        when 'cloud3d_forget'
          require_idle!
          previous = @pending_task.read
          if previous && previous['task_id'] != payload['task_id']
            send_state
            raise '原任務已變更，請重新核對。'
          end
          @pending_task.clear(previous) if previous
          send_state
          cloud3d_status
        when 'cloud3d_cancel'
          cloud3d_cancel
        when 'connect'
          require_idle!
          connect(payload['executable'])
          { 'connecting' => true }
        when 'browse_codex'
          require_idle!
          path = UI.openpanel('選擇本機 Codex 執行檔', nil, 'Executable|*.exe;*.cmd;*||')
          if path
            Sketchup.write_default(PREFERENCES, 'codex_executable', path)
            event('state', 'executable' => path)
          end
          { 'executable' => path }
        when 'login'
          require_idle!
          raise '請先按「連接 Codex」。' unless @connected
          login
          { 'pending' => true }
        when 'send'
          start_generation(payload)
          { 'started' => true }
        when 'interrupt'
          interrupt
          { 'stopping' => @busy }
        when 'demo'
          require_idle!
          require_document!
          candidate = Recipe.validate(Recipe.demo)
          @preview.stage(candidate)
          @recipe = candidate
          @compact = nil
          @thread_id = nil
          send_preview
          event('chat_done', 'text' => '已建立離線示範家具。這是測試幾何與預覽流程的固定範例，未使用 AI 或辨識圖片。')
          {}
        when 'apply_recipe'
          require_idle!
          require_document!
          candidate = Recipe.validate(payload['recipe'])
          transform = payload['root_transform']
          transform = WorkspaceStore.validate_transform(transform) if transform
          options = {root_transform: transform}
          options[:charts] = payload['charts'] if payload.key?('charts')
          @preview.stage(candidate, **options)
          @recipe = candidate
          @compact = nil
          @thread_id = nil
          @turn_id = nil
          send_preview
        when 'get_recipe'
          require_idle!
          require_document!
          preview_snapshot(@preview.info)
        when 'save_recipe'
          require_idle!
          recipe = Recipe.validate(payload['recipe'])
          filename = recipe['name'].gsub(/[<>:"\\\/|?*\x00-\x1f]/, '_')[0, 80]
          path = UI.savepanel('匯出模型配方', nil, "#{filename}.json")
          return { 'saved' => false, 'cancelled' => true } unless path
          raise ArgumentError, '請以 .json 副檔名儲存模型配方。' unless File.extname(path).downcase == '.json'

          WorkspaceStore.write_recipe(path, recipe)
          { 'saved' => true, 'name' => File.basename(path) }
        when 'save_workspace'
          require_idle!
          workspace = WorkspaceStore.validate(payload['workspace'])
          filename = workspace['title'].to_s.gsub(/[<>:"\\\/|?*\x00-\x1f]/, '_')[0, 80]
          filename = 'Autosad-FormForge' if filename.strip.empty?
          path = UI.savepanel('儲存建模畫布', nil, "#{filename}.autosad.json")
          if path
            raise ArgumentError, '請以 .json 副檔名儲存畫布。' unless File.extname(path).downcase == '.json'
            WorkspaceStore.write_validated(path, workspace)
            { 'saved' => true, 'name' => File.basename(path) }
          else
            { 'saved' => false, 'cancelled' => true }
          end
        when 'save_skp_copy'
          save_skp_copy(payload)
        when 'open_workspace'
          require_idle!
          path = UI.openpanel('開啟建模畫布', nil, 'Autosad FormForge|*.autosad.json;*.json||')
          path ? { 'workspace' => WorkspaceStore.read(path), 'name' => File.basename(path) } : { 'cancelled' => true }
        when 'apply_dimensions'
          require_idle!
          require_document!
          verify_candidate!(payload)
          dims = dimensions(payload)
          @preview.resize(dims['width'], dims['depth'], dims['height'])
          send_preview
          {}
        when 'accept'
          require_idle!
          require_document!
          verify_candidate!(payload)
          result = @preview.accept
          reset_candidate
          @accepted_pid = result['root_pid']
          send_preview(result)
          event('chat_done', 'text' => '已將候選保留為正式 SketchUp 家具。可在模型中繼續編輯、指派材質並儲存 SKP。')
          result
        when 'discard'
          require_idle!
          require_document!
          verify_candidate!(payload)
          result = @preview.cancel
          reset_candidate
          send_preview(result)
          result
        when 'fit'
          require_idle!
          require_document!
          @preview.fit_preview
          {}
        when 'capture'
          require_idle!
          require_document!
          path = @preview.capture(@images.capture_path)
          event('attachment', 'name' => '目前 SketchUp 視角.png', 'mime' => 'image/png', 'data' => Base64.strict_encode64(File.binread(path)))
          {}
        else
          raise ArgumentError, '未知的面板操作。'
        end
      end

      def save_skp_copy(payload)
        require_idle!
        id = payload['expected_root_pid']
        verify_accepted!(id)
        path = UI.savepanel('另存整份 SketchUp 文件副本（含場景內其他物件）', nil, 'Autosad-Copy.skp')
        return { 'cancelled' => true } unless path
        path += '.skp' if File.extname(path).empty?
        raise ArgumentError, '請使用 .skp 副檔名。' unless File.extname(path).downcase == '.skp'
        verify_accepted!(id)
        if File.exist?(path) || File.symlink?(path) || (!@model.path.empty? && File.expand_path(path).casecmp?(File.expand_path(@model.path)))
          raise ArgumentError, '請使用新檔名，避免覆寫現有文件。'
        end
        unless @model.save_copy(path) && File.file?(path) && File.size?(path)
          raise 'SketchUp 未確認完成副本，請檢查目的檔案。'
        end
        { 'saved' => true, 'name' => File.basename(path) }
      end

      def verify_accepted!(id)
        require_document!
        if id.is_a?(String) && id == @accepted_pid && id.match?(/\A[1-9][0-9]*\z/) && !@recipe
          group = @model.find_entity_by_persistent_id(id.to_i)
          return if group.is_a?(Sketchup::Group) && group.valid? && group.parent.equal?(@model) &&
                    group.get_attribute(Preview::DICTIONARY, 'role') == 'accepted'
        end
        raise '目前文件已無剛接受的群組，請先核對 SketchUp 模型。'
      end

      def connect(executable = nil)
        @client.stop if @client
        @connected = false
        @account = nil
        @model_name = nil
        @thread_id = nil
        @connecting = true
        @client = CodexClient.new
        chosen = executable.to_s.strip
        chosen = saved_executable if chosen.empty?
        @client.start(executable: chosen.empty? ? nil : chosen, cwd: @images.directory)
        activity('正在連接本機 Codex…')
        send_state
        @client.request('initialize', {
          'clientInfo' => { 'name' => 'autosad_furniture_studio', 'title' => 'Autosad FormForge', 'version' => VERSION },
          'capabilities' => { 'experimentalApi' => true }
        }) do |_result, error|
          if error
            connection_error(error)
          else
            @client.notify('initialized', {})
            @client.request('config/read', { 'includeLayers' => false, 'cwd' => @images.directory }) do |result, config_error|
              if config_error
                connection_error(config_error)
              else
                # Keep only isolated overrides, never retain or expose the complete user config.
                @thread_params = CodexClient.structured_thread_params(result, cwd: @images.directory, developer_instructions: FurniturePrompt::INSTRUCTIONS)
                @connected = true
                read_account
              end
            end
          end
        end
      rescue StandardError => error
        connection_error(error.message)
      end

      def chatgpt_identity(result)
        account = result.is_a?(Hash) && result['account']
        return unless account.is_a?(Hash) && %w[chatgpt chatgptAuthTokens].include?(account['type'])

        { 'type' => account['type'], 'planType' => account['planType'] }
      end

      def read_account
        # Account changes invalidate any in-flight catalog response. Do not
        # offer another login while an existing session is still being read.
        check = @account_check = Object.new
        @connecting = true
        @thread_id = nil unless @busy
        @account = nil
        @model_name = nil
        send_state
        @client.request('account/read', { 'refreshToken' => false }) do |result, error|
          next unless check.equal?(@account_check)
          @account = error ? nil : chatgpt_identity(result)
          if @account
            activity('已確認 ChatGPT 登入，正在尋找可讀取圖片的模型…')
            read_models(check)
            next
          end
          @connecting = false
          send_state
          error ? report(rpc_error(error)) : activity('請以 ChatGPT 登入。畫布不會改用 API Key 計費。')
        end
      end

      def read_models(check, cursors = [], fallback = nil)
        params = { 'modelProvider' => 'openai' }
        params['cursor'] = cursors.last unless cursors.empty?
        @client.request('model/list', params) do |result, error|
          next unless check.equal?(@account_check)
          rows = result['data'] if result.is_a?(Hash)
          if !error && rows.is_a?(Array)
            rows.each do |row|
              next unless row.is_a?(Hash) && !row['hidden']
              # Older app-server catalogs omit inputModalities for vision models.
              modes = row.fetch('inputModalities', ['text', 'image'])
              next unless modes.is_a?(Array) && modes.include?('image')
              name = row['model'] || row['id']
              next unless name.is_a?(String) && !name.strip.empty?
              fallback ||= name
              next unless row['isDefault'] == true
              @model_name = name
              break
            end
            cursor = result['nextCursor']
            if !@model_name && cursor.is_a?(String) && !cursor.empty? && !cursors.include?(cursor) && cursors.length < 20
              read_models(check, cursors + [cursor], fallback)
              next
            end
            @model_name ||= fallback
          end
          @connecting = false
          send_state
          report(error ? rpc_error(error) : '此帳戶未列出可讀取圖片的 Codex 模型。') unless @model_name
        end
      end

      def login
        @client.request('account/login/start', { 'type' => 'chatgpt' }) do |result, error|
          if error
            report(rpc_error(error))
          else
            url = result && result['authUrl']
            uri = URI.parse(url.to_s)
            allowed = ['auth.openai.com', 'auth0.openai.com', 'chatgpt.com', 'auth.chatgpt.com']
            raise 'Codex 回傳了無法驗證的登入網址。' unless uri.scheme == 'https' && allowed.include?(uri.host)
            UI.openURL(url)
            activity('請在剛開啟的官方瀏覽器頁面完成 ChatGPT 登入。')
          end
        end
      end

      def start_generation(payload)
        require_idle!
        require_document!
        raise '請先連接 Codex 並以 ChatGPT 登入。' unless @connected && chatgpt_identity('account' => @account)
        raise '尚未取得可用模型，請重新連接後再試。' unless @model_name
        prompt = payload['prompt'].to_s.strip
        raise '請描述要建立或修改的家具。' if prompt.empty?
        limit = payload['family'] == 'review' ? 32_000 : 12_000
        raise '描述太長，請精簡後再試。' if prompt.length > limit
        dims = dimensions(payload['dimensions'] || {})
        family = payload['family']
        advisor = %w[plan review].include?(family)
        if advisor
          images = payload['images']
          roles = images.map { |im| im.is_a?(Hash) && im.fetch('view', 'auto') } if images.is_a?(Array)
          review = family == 'review'
          references = review ? roles&.[](0...-3) : roles
          raise ArgumentError,'審查圖順序無效。' if review && !%w[detail top bottom].eql?(roles&.last(3))
          raise ArgumentError,'審查僅接收指定圖片。' unless payload['canvas_context']==false &&
            references&.length&.between?(2,4) && references.all? { |role| %w[auto front back angle reverse side right].include?(role) }
          raise ArgumentError,'請求代號無效。' unless payload['ticket'].is_a?(String) && payload['ticket'].match?(/\A[a-z0-9_-]{1,60}\z/)
        elsif !family.nil?
          raise ArgumentError, '不支援的參數模型。' unless Parameters::RANGES.key?(family)
          raise ArgumentError, '參數模式不會讀取場景。' unless payload['canvas_context'] == false
          raise ArgumentError, '請先確認尺寸單位。參數模型支援 100 至 5,000 mm。' unless dims.values.all? { |v| v.between?(100,5000) }
          raise ArgumentError, '不支援的細分精度。' unless %w[draft fine].include?(payload.fetch('detail','fine'))
        end
        use_context = payload.fetch('canvas_context', true)
        raise ArgumentError, '畫布模型來源無效。' unless [true, false].include?(use_context)
        verify_candidate!(payload) if use_context
        paths = @images.save_all(payload['images'] || [], review: family == 'review')
        views = payload.fetch('images', []).map { |image| image.fetch('view', 'auto') }
        raise ArgumentError, '參考圖視角無效。' unless views.all? { |v| ImageStore::VIEWS.include?(v) }
        # A new/imported canvas must not leak a previous document's candidate,
        # conversation, measured dimensions or viewport to the new request.
        @thread_id = nil unless use_context
        info = use_context ? @preview.info : {}
        previous = info['recipe'] if info['state'] == 'preview'
        # The panel fills every axis with the last measurements. Do not
        # describe unchanged estimates as newly supplied constraints.
        @job_dimensions = dims.reject { |axis, n| previous && info.dig('dimensions_mm', axis) == n }
        # Retain the small authored profile for a follow-up rather than
        # sending thousands of expanded coordinates back to the model.
        source = if previous && @compact && @compact[:pid] == info['root_pid'] && @compact[:expanded] == previous
                   @compact[:source]
                 else
                   previous
                 end
        source, @job_meshes = FurniturePrompt.context_meshes(source)
        input = [{ 'type' => 'text', 'text' => FurniturePrompt.input(prompt, @job_dimensions, source, info['dimensions_mm'], views) }]
        paths.each { |path| input << { 'type' => 'localImage', 'path' => path } }
        if previous && info['can_accept']
          path = @preview.capture(@images.capture_path)
          input << { 'type' => 'text', 'text' => 'The following image is the CURRENT SKETCHUP VIEWPORT, not the original reference.' }
          input << { 'type' => 'localImage', 'path' => path }
        end
        @advisor_ticket = advisor ? payload['ticket'] : nil
        @family = family
        @detail = payload.fetch('detail','fine')
        @job_serial += 1
        job = @job_serial
        @busy = true
        @job_started = Process.clock_gettime(Process::CLOCK_MONOTONIC)
        @last_progress = @job_started
        @job_revision = @revision
        @cancel_requested = false
        @final_text = ''
        @fragment = +''
        @fragment_id = nil
        @last_meter = nil
        @received_bytes = 0
        @phase = '準備請求'
        @turn_id = nil
        activity('AI 正在分析參考圖與家具比例…')
        send_state
        if @thread_id
          begin_turn(input, job)
        else
          params = @thread_params.merge('model' => @model_name)
          params['developerInstructions'] = @advisor_ticket ? Adviser.instructions(@family) : Parameters.instructions(@family) if @family
          @client.request('thread/start', params) do |result, error|
            next unless job == @job_serial && @busy
            if error
              generation_error(error, quiescent: true)
            elsif @cancel_requested
              finish_generation
            elsif !CodexClient.isolated_thread_response?(result) || (result['model'] && result['model'] != @model_name)
              generation_error('Codex 未確認此對話的工具與寫入限制，已停止生成。請核對 Codex 版本。')
            else
              @thread_id = result.dig('thread', 'id')
              raise 'Codex 未回傳對話識別碼。' unless @thread_id
              begin_turn(input, job)
            end
          end
        end
      rescue StandardError => error
        # A synchronous queue/transport failure after the UI was locked must
        # release that lock and invalidate the session as well.
        generation_error(error.message) if job && job == @job_serial && @busy
        raise
      end

      def begin_turn(input, job)
        # A running app-server may outlive a logout or account switch. A cached
        # UI label alone must never authorize sending the next prompt or image.
        @client.request('account/read', { 'refreshToken' => false }) do |result, error|
          next unless job == @job_serial && @busy
          @account = error ? nil : chatgpt_identity(result)
          if @cancel_requested
            finish_generation
          elsif !@account
            generation_error('無法確認 ChatGPT 登入，未傳送建模要求或圖片。請重新連接 Codex。', quiescent: true)
          elsif @job_revision != @revision || !Sketchup.active_model.equal?(@model)
            generation_error('文件已切換或模型已變更，未傳送建模要求。', quiescent: true)
          else
            submit_turn(input, job)
          end
        end
      end

      def submit_turn(input, job)
        @phase = '已送出，等候分析'
        body = { 'threadId' => @thread_id, 'input' => input,
                 'outputSchema' => @advisor_ticket ? Adviser.schema(@family) : (@family ? Parameters.schema(@family) : FurniturePrompt::OUTPUT_SCHEMA) }
        body['effort'] = @family == 'review' ? 'medium' : 'low' if @family
        @client.request('turn/start', body) do |result, error|
          next unless job == @job_serial && @busy
          if error
            # drain dispatches pending failures before it returns the preceding
            # chunks. Give this batch a chance to supply a complete draft.
            if error.is_a?(Hash) && error['code'] == -32_000
              @deferred_transport = rpc_error(error)
            else
              generation_error(error)
            end
          else
            @turn_id = result.dig('turn', 'id')
            interrupt if @cancel_requested
          end
        end
      end

      # SketchUp keeps Ruby's lock between callbacks, so a background connection only
      # advances while a timer callback sleeps. Without this a TLS handshake can time out.
      CLOUD_SLICE_SECONDS = 0.02

      def start_cloud_worker(&job)
        (@cloud_workers ||= []) << Thread.new(&job)
      end

      def yield_to_cloud_workers
        return unless @cloud_workers
        @cloud_workers.select!(&:alive?)
        sleep CLOUD_SLICE_SECONDS if @cloud_workers.any?
      end

      def tick
        drain_cloud3d_events
        yield_to_cloud_workers
        if !@busy && !@cloud_busy && @recipe && @published_revision != @revision
          @published_revision = @revision
          send_preview
        end
        return unless @client
        # Allow background transport threads to run between native callbacks.
        Thread.pass
        client = @client
        client.drain.each do |message|
          break unless @client.equal?(client)
          handle_message(message)
        end
        return unless @busy && @job_started
        return recover_disconnect(@deferred_transport) if @deferred_transport
        now = Process.clock_gettime(Process::CLOCK_MONOTONIC)
        elapsed = now - @job_started
        idle = now - (@last_progress || @job_started)
        if elapsed > TURN_LIMIT_SECONDS || idle > TURN_IDLE_SECONDS
          cause = elapsed > TURN_LIMIT_SECONDS ? "總時間超過 #{TURN_LIMIT_SECONDS / 60} 分鐘" : '連續 5 分鐘未收到進度'
          recover_disconnect("建模中斷（#{cause}），收到 #{@received_bytes.to_i} B。保留原候選，遠端結果未確認，請勿直接重送。")
        elsif !@last_meter || now-@last_meter >= 1
          @last_meter = now
          event('progress', 'elapsed'=>elapsed.to_i, 'idle'=>idle.to_i, 'bytes'=>@received_bytes.to_i,
                'phase'=>@cancel_requested ? '等待取消確認' : @phase)
        end
      rescue StandardError => error
        generation_error(error.message)
      end

      def handle_message(message)
        method = message['method']
        params = message['params'] || {}
        if message.key?('id') && method
          # No tool or shell approvals are part of this recipe-only prototype.
          @client.reject(message['id'], -32601, 'This client only accepts structured furniture responses.')
          return
        end
        # Slow vision turns can still be making progress. Account updates,
        # retries and output from other turns must not extend the deadline.
        if %w[turn/started item/started item/completed item/agentMessage/delta item/reasoning/summaryTextDelta].include?(method) && active_event?(params)
          @last_progress = Process.clock_gettime(Process::CLOCK_MONOTONIC)
        end
        case method
        when 'transport/exit'
          code = params['exitCode']
          reason = code.is_a?(Integer) ? "（結束碼 #{code}）" : ''
          note = @busy ? '原候選已保留。遠端結果尚未確認，請先核對工作狀態與用量，避免重複送出。' : '請重新連接。'
          recover_disconnect("本機 Codex 程序已結束#{reason}。#{note}")
        when 'transport/error'
          recover_disconnect(params['message'] || 'Codex 程序已結束。')
        when 'account/login/completed'
          if params['success']
            read_account
          else
            report(params['error'] || '登入未完成。')
          end
        when 'account/updated'
          read_account if @connected
        when 'turn/started'
          if active_event?(params)
            @turn_id = params.dig('turn', 'id')
            @phase = '分析造型與比例'
          end
        when 'item/completed'
          if active_event?(params) && params.dig('item', 'type') == 'agentMessage'
            @final_text = params.dig('item', 'text').to_s
            @received_bytes = @final_text.bytesize
            @phase = '等候完成確認'
          end
        when 'item/agentMessage/delta'
          # Structured JSON is kept out of the user-facing chat. Show the decoded message at completion.
          if active_event?(params)
            delta = params['delta'].to_s
            @received_bytes = @received_bytes.to_i + delta.bytesize
            @phase = @family ? '接收家具參數' : '接收零件配方'
            # A complete JSON stream can precede the final confirmation. Only
            # retain one item, bounded, for a user-confirmed local draft.
            if @fragment_id != params['itemId']
              @fragment_id = params['itemId']
              @fragment = +''
            end
            if @fragment
              @fragment = @fragment.bytesize + delta.bytesize <= (@advisor_ticket ? 32768 : (@family ? 8192 : 2097152)) ? @fragment << delta : nil
            end
            unless @receiving
              @receiving = true
              activity('正在整理家具零件與模型尺寸…')
            end
          end
        when 'turn/completed'
          complete_turn(params) if active_event?(params)
        when 'error'
          if @busy && (!params['threadId'] || params['threadId'] == @thread_id)
            if params['willRetry']
              activity('Codex 正在重新嘗試連線，候選模型保留…')
            else
              generation_error(params['error'] || params['message'] || 'Codex 發生錯誤。')
            end
          end
        end
      end

      def active_event?(params)
        return false unless @busy && @thread_id && params['threadId'] == @thread_id
        event_turn = params['turnId'] || params.dig('turn', 'id')
        return false if event_turn && @finished_turns.include?(event_turn)
        !@turn_id || !event_turn || event_turn == @turn_id
      end

      def complete_turn(params)
        turn = params['turn'] || {}
        @finished_turns << turn['id'] if turn['id']
        @finished_turns.shift while @finished_turns.length > 32
        if @cancel_requested || turn['status'] == 'interrupted'
          activity('已停止生成；原有候選模型保留。')
          finish_generation
          return
        end
        unless turn['status'] == 'completed'
          generation_error(turn['error'] || 'AI 未完成這次生成。', quiescent: true)
          return
        end
        if @final_text.to_s.empty?
          final = (turn['items'] || []).reverse.find { |item| item['type'] == 'agentMessage' }
          @final_text = final['text'].to_s if final
        end
        if @family
          require_document!
          raise '模型已變更，參數未套用。' unless @job_revision == @revision
          if @advisor_ticket
            begin
              advice=Adviser.decode(@final_text,@family)
            rescue ArgumentError => error
              event('advice','ticket'=>@advisor_ticket,'error'=>error.message,'format_error'=>true)
              @advisor_ticket=nil
              finish_generation
              return
            end
            event('advice', 'ticket'=>@advisor_ticket,'advice'=>advice)
            @advisor_ticket=nil
            finish_generation
            return
          end
          text, design = Parameters.decode(@final_text,@family,@job_dimensions,@detail)
          if design
            event('parameters', 'parameters'=>design, 'elapsed'=>job_seconds)
          elsif text.empty?
            text = '請核對造型或改用通用建模。'
          end
          event('chat_done','text'=>text)
          @thread_id = nil
          finish_generation
          return
        end
        compact = nil
        text, candidate, joined = FurniturePrompt.decode(@final_text, @job_meshes) { |source| compact = source }
        if candidate
          require_document!
          if @job_revision != @revision
            raise 'AI 生成期間模型已被編輯或復原，這次候選尚未套用。請確認目前模型後重新提出修改。'
          end
          normalized = Recipe.validate(candidate)
          @preview.stage(normalized)
          @recipe = normalized
          info = @preview.info
          targets = (@job_dimensions || {}).select do |axis, target|
            actual = info.dig('dimensions_mm', axis)
            actual && (actual - target).abs > 0.1
          end
          info = info.merge('target_dimensions' => targets) unless targets.empty?
          snapshot = send_preview(info.merge('elapsed' => job_seconds))
          @compact = if compact && snapshot['root_pid'] && snapshot['recipe'] == normalized
                       { pid: snapshot['root_pid'], expanded: snapshot['recipe'], source: compact }
                     end
          text = [text, joined, measurement_note(snapshot)].compact.join("\n")
          activity(joined ? '候選模型已建立。零件超過上限，已合併小零件，請看對話中的清單。' : '候選模型已建立。可旋轉檢視、調整尺寸或描述修改。')
        else
          activity('AI 需要補充資訊。')
        end
        event('chat_done', 'text' => text)
        finish_generation
      rescue StandardError => error
        generation_error(error.message, quiescent: true)
      end

      def measurement_note(snapshot)
        names = { 'width' => '寬', 'depth' => '深', 'height' => '高' }
        deviations = (@job_dimensions || {}).filter_map do |axis, target|
          actual = snapshot.dig('dimensions_mm', axis)
          next unless actual && (actual - target).abs > 0.1
          "#{names[axis]}度輸入 #{target} mm，實測 #{actual} mm"
        end
        z = snapshot['bottom_mm']
        deviations << "底部 Z 為 #{z} mm" if z && z.abs > 0.1
        return if deviations.empty?
        hint = snapshot['target_dimensions'] ? '已保留有差異的輸入值。核對後可按「套用尺寸」校正有差異的軸。' : '請核對後再接受。'
        "SketchUp 量測提醒　#{deviations.join('。')}。#{hint}"
      end

      def interrupt
        return unless @busy
        @cancel_requested = true
        activity('正在停止生成…')
        if @thread_id && @turn_id
          @client.request('turn/interrupt', { 'threadId' => @thread_id, 'turnId' => @turn_id }) do |_result, error|
            if error
              # Drop this whole process/session; a late response cannot be applied to the model.
              @client.stop
              @connected = false
              @thread_id = nil
              finish_generation
              report('停止要求未確認，已斷開本次連線。候選模型保留；重新連接即可繼續。')
            end
          end
        end
      rescue StandardError
        connection_error('無法送出停止要求，已斷開本次連線；候選模型保留。')
      end

      def dimensions(source)
        raise ArgumentError, '尺寸格式錯誤。' unless source.is_a?(Hash)
        ['width', 'depth', 'height'].each_with_object({}) do |key, result|
          value = source[key]
          next if value.nil? || value.to_s.strip.empty?
          number = Float(value)
          raise ArgumentError, '尺寸需介於 1 至 10,000 mm。' unless number.finite? && number >= 1 && number <= 10000
          result[key] = number
        end
      end

      def require_idle!
        raise '請先停止或等待目前生成完成。' if @busy || @cloud_busy
        raise 'Codex 正在連接，請稍候。' if @connecting
      end

      # Compare the selection at the moment of the action, including edits
      # made between an earlier JS snapshot and the next UI timer tick.
      def verify_candidate!(payload)
        return unless payload.key?('expected_root_pid') || payload.key?('expected_transform')

        current = @preview.info
        message = 'SketchUp 候選模型已變更。請先同步目前預覽，再確認操作。'
        raise message unless current['state'] == 'preview' && current['can_accept']
        if payload.key?('expected_root_pid')
          pid = payload['expected_root_pid']
          raise message unless pid.is_a?(String) && !pid.empty? && pid == current['root_pid'].to_s
        end
        if payload.key?('expected_transform')
          expected = WorkspaceStore.validate_transform(payload['expected_transform'])
          actual = WorkspaceStore.validate_transform(current['root_transform'])
          raise message unless expected.zip(actual).all? { |a, b| (a - b).abs <= 1.0e-9 }
        end
      end

      def require_document!
        raise '已切換 SketchUp 文件。請回到原文件，或關閉面板後在新文件重新開啟。' unless Sketchup.active_model.equal?(@model)
        raise '請先退出群組／元件編輯，再操作家具候選模型。' if @model.active_path && !@model.active_path.empty?
      end

      def reset_candidate
        @recipe = nil
        @compact = nil
        @thread_id = nil
        @turn_id = nil
      end

      # Time from sending the request until now, kept with the version it produced.
      def job_seconds
        @job_started && (Process.clock_gettime(Process::CLOCK_MONOTONIC) - @job_started).round
      end

      def finish_generation
        @busy = false
        @job_dimensions = nil
        @job_meshes = nil
        @deferred_transport = nil
        @thread_id = nil if @family
        if @advisor_ticket
          event('advice','ticket'=>@advisor_ticket,'error'=>'本次判讀已停止或未取得有效決策。請檢查建模紀錄。')
          @advisor_ticket=nil
        end
        @family = @fragment = @fragment_id = @final_text = nil
        @receiving = false
        @turn_id = nil
        @job_started = nil
        @last_progress = nil
        send_state
      end

      def generation_error(error, quiescent: false)
        if quiescent
          @thread_id = nil
          finish_generation
          report(rpc_error(error))
        else
          # An unconfirmed server failure must not leave a live turn that can
          # later overwrite a candidate or mix with the next user request.
          connection_error(error)
        end
      end

      # A full agentMessage may arrive before the server is lost. Only offer
      # it as a local draft. Never stage unconfirmed data or replay a turn.
      def recover_disconnect(error)
        draft = nil
        response = @final_text.to_s.empty? ? @fragment.to_s : @final_text
        if !@advisor_ticket && @busy && !@cancel_requested && @job_revision == @revision && !response.empty?
          begin
            require_document!
            if @family
              _, design = Parameters.decode(response,@family,@job_dimensions,@detail)
              draft = {'parameters'=>design} if design
            else
              _, candidate, joined = FurniturePrompt.decode(response, @job_meshes)
              draft = {'recipe'=>Recipe.validate(candidate)} if candidate
              draft['note'] = joined if draft && joined
            end
          rescue StandardError
            draft = nil
          end
        end
        draft['elapsed'] = job_seconds if draft
        connection_error(error)
        event('recoverable', draft) if draft
      end

      def connection_error(error)
        @client.stop if @client
        @client = nil
        @connected = false
        @connecting = false
        @account = nil
        @account_check = @model_name = nil
        @thread_id = nil
        finish_generation
        report(rpc_error(error))
      end

      def rpc_error(error)
        return error['message'].to_s if error.is_a?(Hash) && error['message']
        return error['error'].to_s if error.is_a?(Hash) && error['error']
        error.to_s
      end

      def saved_executable
        Sketchup.read_default(PREFERENCES, 'codex_executable', '').to_s
      end

      def saved_tripo_key
        Sketchup.read_default(PREFERENCES, 'tripo_api_key', '').to_s.strip
      end

      def cloud3d_status
        {
          'configured' => !saved_tripo_key.empty?,
          'provider' => 'tripo',
          'balance' => @cloud_balance,
          'busy' => @cloud_busy,
          'pending' => @pending_task.read&.slice('task_id', 'name'),
          'model_version' => CLOUD3D_DEFAULT_MODEL_VERSION
        }
      end

      def build_cloud3d_provider(api_key)
        return @cloud_provider_factory.call(api_key) if @cloud_provider_factory
        Cloud3D.build('tripo', api_key: api_key)
      end

      def enqueue_cloud3d(entry)
        @cloud_mutex.synchronize { @cloud_queue << entry }
      end

      def drain_cloud3d_events
        items = @cloud_mutex.synchronize do
          next [] if @cloud_queue.empty?
          list = @cloud_queue.dup
          @cloud_queue.clear
          list
        end
        items.each { |item| handle_cloud3d_event(item) }
      end

      def handle_cloud3d_event(item)
        case item[:kind]
        when :pending_changed
          send_state
        when :key_result
          @cloud_balance = item[:balance] if item[:ok]
          event('cloud3d_key_result', {
            'ok' => item[:ok],
            'balance' => item[:balance],
            'frozen' => item[:frozen],
            'error' => item[:error]
          })
          send_state
        when :progress
          return unless @cloud_busy && item[:serial] == @cloud_serial
          event('cloud3d_progress', {
            'stage' => item[:stage],
            'progress' => item[:progress],
            'message' => item[:message],
            'elapsed' => item[:elapsed]
          })
        when :done
          return unless @cloud_busy && item[:serial] == @cloud_serial
          @cloud_busy = false
          @cloud_cancel = false
          # execute_script queues delivery. Retain the ID if the dialog closes
          # or refuses the mesh before a local revision is actually created.
          @cloud_delivery = item[:record]
          event('cloud3d_done', {
            'recipe' => item[:recipe],
            'stats' => item[:stats],
            'material_groups' => item[:material_groups],
            'task_ids' => item[:task_ids],
            'elapsed' => item[:elapsed],
            'resumed' => item[:resumed]
          })
          send_state
        when :error
          return unless @cloud_busy && item[:serial] == @cloud_serial
          @cloud_busy = false
          @cloud_cancel = false
          send_state
          event('cloud3d_error', { 'message' => item[:message] })
        end
      end

      def cloud3d_save_settings(payload)
        raise '請先停止或等待雲端生成完成。' if @cloud_busy
        if payload['clear'] == true
          Sketchup.write_default(PREFERENCES, 'tripo_api_key', '')
          @cloud_balance = nil
        elsif payload.key?('api_key')
          key = payload['api_key'].to_s.strip
          raise ArgumentError, 'Tripo3D API Key 格式無效。' if key.length > 512 || key.match?(/[\x00-\x1f\x7f\s]/)
          Sketchup.write_default(PREFERENCES, 'tripo_api_key', key)
          @cloud_balance = nil
        end
        status = cloud3d_status
        send_state
        status
      end

      def cloud3d_test_key
        key = saved_tripo_key
        raise ArgumentError, '請先輸入並儲存 Tripo3D API Key。' if key.empty?
        provider = build_cloud3d_provider(key)
        start_cloud_worker do
          begin
            info = provider.verify_key
            enqueue_cloud3d(kind: :key_result, ok: true, balance: info[:balance], frozen: info[:frozen])
          rescue StandardError => error
            enqueue_cloud3d(kind: :key_result, ok: false, error: Cloud3D.redact(error.message, key))
          end
        end
        { 'testing' => true }
      end

      def cloud3d_generate(payload)
        cloud3d_start(payload)
      end

      def cloud3d_start(payload)
        require_idle!
        require_document!
        key = saved_tripo_key
        raise ArgumentError, '請先在右上角設定中填入 Tripo3D API Key。' if key.empty?
        lock = @pending_task.acquire
        record = @pending_task.read
        if payload
          raise '已有待處理的 Tripo3D 任務，請先恢復或清除紀錄。' if record
          record, images = cloud3d_inputs(payload, key)
        elsif !record || !record['task_id']
          raise '沒有可查詢的任務 ID，請先核對 Tripo3D 紀錄，勿重送。'
        end
        launch_cloud3d(record, images, key, lock)
      rescue StandardError
        lock&.close
        raise
      end

      def cloud3d_inputs(payload, key)
        raw_images = payload['images']
        unless raw_images.is_a?(Array) && raw_images.length.between?(1, ImageStore::MAX_IMAGES)
          raise ArgumentError, '請加入 1 至 4 張家具參考圖片。'
        end
        views = raw_images.map { |image| image.is_a?(Hash) ? image.fetch('view', 'auto').to_s : 'auto' }
        raise ArgumentError, '參考圖視角無效。' unless views.all? { |v| ImageStore::VIEWS.include?(v) }

        dims = dimensions(payload['dimensions'] || {})
        face_limit = (payload['face_limit'] || CLOUD3D_DEFAULT_FACE_LIMIT).to_i.clamp(5_000, 100_000)
        include_pbr = payload['include_pbr_textures'] == true
        model_name = payload['name'].to_s.strip
        model_name = '雲端 3D 家具' if model_name.empty?
        model_name = Cloud3D.redact(model_name, key)
        model_name = '雲端 3D 家具' if model_name.match?(%r{://|data:|tsk_}i)
        model_name = model_name[0, 100]

        paths = @images.save_all(raw_images)
        paired = paths.each_with_index.map { |path, idx| { path: path, view: views[idx] } }
        ortho = paired.select { |item| %w[front left side back right].include?(item[:view]) }
        selected_images = ortho.length >= 2 ? ortho : paired

        record = { 'name' => model_name, 'dimensions' => dims, 'face_limit' => face_limit,
                   'include_pbr_textures' => include_pbr, 'task_id' => nil }
        [record, selected_images]
      end

      def launch_cloud3d(record, selected_images, key, lock)
        @cloud_delivery = nil
        dims = dimensions(record['dimensions'])
        model_name = record['name']
        include_pbr = record['include_pbr_textures']
        provider = build_cloud3d_provider(key)
        serial = (@cloud_serial += 1)
        output_dir = File.join(@images.directory, "cloud3d_#{serial}")
        FileUtils.mkdir_p(output_dir)
        @cloud_busy = true
        @cloud_cancel = false
        started = Process.clock_gettime(Process::CLOCK_MONOTONIC)
        send_state

        start_cloud_worker do
          begin
            cancel_proc = -> { @cloud_cancel || @cloud_serial != serial }
            progress_callback = lambda do |progress|
              elapsed = (Process.clock_gettime(Process::CLOCK_MONOTONIC) - started).round(1)
              enqueue_cloud3d(
                kind: :progress,
                serial: serial,
                stage: progress[:stage].to_s,
                progress: progress[:progress].to_i,
                message: progress[:message].to_s,
                elapsed: elapsed
              )
            end

            options = { output_dir: output_dir, cancel_check: cancel_proc }
            if selected_images
              options.merge!(
                images: selected_images, face_limit: record['face_limit'],
                model_version: CLOUD3D_DEFAULT_MODEL_VERSION, geometry_quality: CLOUD3D_DEFAULT_GEOMETRY_QUALITY,
                texture_quality: include_pbr ? 'detailed' : nil, generate_parts: !include_pbr,
                segmentation: 'none', include_pbr_textures: include_pbr,
                before_submit: lambda {
                  raise Cloud3D::CancelledError, '已取消雲端建模。' if cancel_proc.call
                  @pending_task.write(record)
                  raise Cloud3D::CancelledError, '已取消雲端建模。' if cancel_proc.call
                },
                on_task_id: lambda { |task_id|
                  # A late POST response still belongs to this locked slot after cancellation.
                  record['task_id'] = task_id
                  @pending_task.write(record)
                  enqueue_cloud3d(kind: :pending_changed)
                }
              )
              result = provider.generate(options, &progress_callback)
            else
              result = provider.resume(record['task_id'], options, &progress_callback)
            end

            raise Cloud3D::CancelledError, '已取消雲端建模。' if cancel_proc.call

            elapsed_parse = (Process.clock_gettime(Process::CLOCK_MONOTONIC) - started).round(1)
            enqueue_cloud3d(kind: :progress, serial: serial, stage: 'process', progress: 96,
                            message: '正在解析 GLB 並歸類零件與材質槽…', elapsed: elapsed_parse)

            texture_dir = include_pbr ? File.join(output_dir, 'textures') : nil
            FileUtils.mkdir_p(texture_dir) if texture_dir
            parsed = Cloud3D::GlbParser.parse_file(result[:glb_path], texture_dir: texture_dir, front_axis: :neg_x)
            processed = Cloud3D::MeshProcessor.process(
              parsed,
              name: model_name,
              dimensions: dims,
              include_pbr_textures: include_pbr
            )
            validated = Recipe.validate(processed[:recipe])
            elapsed_total = (Process.clock_gettime(Process::CLOCK_MONOTONIC) - started).round(1)

            terminal = {
              kind: :done, record: record,
              serial: serial,
              recipe: validated,
              stats: stringify_keys(processed[:stats]),
              material_groups: processed[:material_groups].map { |g| stringify_keys(g) },
              task_ids: stringify_keys(result[:task_ids] || {}),
              elapsed: elapsed_total,
              resumed: selected_images.nil?
            }
          rescue StandardError => error
            message = Cloud3D.redact(error.message, key)
            if !record['task_id']
              # The slot is written just before the job is posted; without it nothing was submitted.
              message += if @pending_task.read
                           ' 尚未取得任務 ID，請先核對 Tripo3D 紀錄，勿重送。'
                         else
                           ' 這次沒有送出生成任務。'
                         end
            end
            terminal = { kind: :error, serial: serial, message: message }
          ensure
            lock.close
            enqueue_cloud3d(terminal) if terminal
            enqueue_cloud3d(kind: :pending_changed) if cancel_proc&.call
          end
        end

        { 'started' => true, 'serial' => serial }
      rescue StandardError
        @cloud_busy = false
        raise
      end

      def cloud3d_cancel
        return { 'stopping' => false } unless @cloud_busy
        @cloud_cancel = true
        @cloud_serial += 1
        @cloud_busy = false
        send_state
        activity('已取消雲端 3D 建模；原有候選模型保留。')
        { 'stopping' => true }
      end

      def stringify_keys(value)
        case value
        when Hash then value.each_with_object({}) { |(k, v), h| h[k.to_s] = stringify_keys(v) }
        when Array then value.map { |v| stringify_keys(v) }
        else value
        end
      end

      def document_changed
        @revision += 1
      end

      def attach_observer
        return if @observer || !defined?(DocumentRevisionObserver)
        @observer = DocumentRevisionObserver.new(self)
        @model.add_observer(@observer)
      end

      def send_state
        account_label = @account ? ['ChatGPT', @account['planType']].compact.join(' · ') : nil
        event('state', 'connected' => @connected, 'connecting' => !!@connecting,
              'account' => account_label, 'model' => @model_name, 'busy' => @busy,
              'executable' => saved_executable, 'cloud3d' => cloud3d_status)
      end

      def preview_snapshot(info)
        # Recipe is read from the current owned group, so an Undo/restored group
        # cannot silently leave the canvas showing a later authored candidate.
        if info['state'] == 'preview'
          @accepted_pid = nil
          @recipe = info['recipe'] if info.key?('recipe')
        end
        info.merge('parts' => info['part_count'], 'bounds' => info['dimensions_mm'])
      end

      def send_preview(info = nil)
        snapshot = preview_snapshot(info || @preview.info)
        @published_revision = @revision
        event('preview', snapshot)
        snapshot
      end

      def activity(message)
        event('activity', 'message' => message)
      end

      def report(message)
        event('error', 'message' => message.to_s[0, 2500])
      end

      def event(name, data)
        emit('event' => name, 'data' => data)
      end

      def emit(message)
        return unless @dialog
        payload = JSON.generate(message).gsub("\u2028", '\\u2028').gsub("\u2029", '\\u2029')
        @dialog.execute_script("window.FurnitureStudio && window.FurnitureStudio.receive(#{payload});")
      end

      def on_closed
        @cloud_delivery = nil
        @accepted_pid = nil
        UI.stop_timer(@timer) if @timer
        @timer = nil
        @client.stop if @client
        @images.close unless @images_closed
        @images_closed = true
        @account = nil
        @model_name = nil
        @client = nil
        @dialog = nil
        @connected = false
        @connecting = false
        @busy = false
        @cloud_busy = false
        @cloud_cancel = true
        @cloud_serial += 1
        @thread_id = nil
        @turn_id = nil
        @job_serial += 1
        if @observer
          @model.remove_observer(@observer) if @model.valid?
          @observer = nil
        end
        # The editable candidate is intentionally left in its model, and remains owned by Preview.
      end
    end
  end
end
