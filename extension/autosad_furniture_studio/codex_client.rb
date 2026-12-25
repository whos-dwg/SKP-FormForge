# frozen_string_literal: true

require 'json'
require 'open3'
require 'thread'

module Autosad
  module FurnitureStudio
    # A JSONL transport for the locally installed Codex app-server.
    #
    # Worker threads only move bytes and enqueue messages. Call #drain from the
    # SketchUp UI timer; it is the only place that invokes request callbacks.
    # This class never reads auth.json, persists configuration, evaluates model
    # output, or calls the SketchUp API.
    class CodexClient
      MAX_FRAME_BYTES = 8 * 1024 * 1024
      MAX_PENDING_REQUESTS = 128
      MAX_DRAIN_MESSAGES = 256
      REQUEST_TIMEOUT_SECONDS = 45.0
      INITIALIZE_TIMEOUT_SECONDS = 120.0
      # Open3 removes nil entries from the child environment only. Keep
      # CODEX_HOME so the existing user's Codex session can authenticate.
      CHATGPT_ENV = { 'OPENAI_API_KEY' => nil, 'CODEX_API_KEY' => nil, 'OPENAI_BASE_URL' => nil }.freeze

      class IsolationError < StandardError; end

      # Mirrors the tool exclusions used by OpenAI's temporary structured
      # request client, with desktop/browser features also disabled.
      # https://github.com/openai/codex/blob/main/codex-rs/tui/src/temporary_structured_request.rs
      # Each override is scoped to our child process or new thread. Never write
      # these values to the user's global config.toml.
      ISOLATION_OVERRIDES = {
        'features.apps' => false,
        'features.browser_use' => false,
        'features.browser_use_external' => false,
        'features.computer_use' => false,
        'features.code_mode' => false,
        'features.code_mode_only' => false,
        'features.context_management' => false,
        'features.deferred_executor' => false,
        'features.goals' => false,
        'features.hooks' => false,
        'features.image_generation' => false,
        'features.memories' => false,
        'features.multi_agent' => false,
        'features.multi_agent_v2' => false,
        'features.plugins' => false,
        'features.request_permissions_tool' => false,
        'features.shell_snapshot' => false,
        'features.shell_tool' => false,
        'features.skill_mcp_dependency_install' => false,
        'features.standalone_web_search' => false,
        'features.tool_suggest' => false,
        'features.unified_exec' => false,
        'features.view_image' => false,
        'agents.enabled' => false,
        'cloud.skills.enabled' => false,
        'skills.bundled.enabled' => false,
        'skills.include_instructions' => false,
        'tools.experimental_request_user_input.enabled' => false,
        'tools.update_plan.enabled' => false,
        'web_search' => 'disabled'
      }.freeze

      class << self
        # An empty mcp_servers table is MERGED into existing configuration. It
        # does not remove inherited servers. Enumerate effective server names
        # and explicitly disable each, retaining none of their credentials.
        # A failed/malformed config/read must stop generation, not fall back to
        # weaker settings.
        def isolated_config(config_read_result)
          unless config_read_result.is_a?(Hash) && config_read_result['config'].is_a?(Hash)
            raise IsolationError, 'Codex did not return an effective configuration; generation is stopped.'
          end

          config = config_read_result['config']
          servers = config.fetch('mcp_servers', {})
          unless servers.is_a?(Hash)
            raise IsolationError, 'Codex returned an invalid MCP configuration; generation is stopped.'
          end

          disabled = {}
          servers.each_key do |name|
            unless name.is_a?(String) && !name.empty?
              raise IsolationError, 'Codex returned an invalid MCP server name; generation is stopped.'
            end
            disabled[name] = { 'enabled' => false }
          end
          ISOLATION_OVERRIDES.merge('mcp_servers' => disabled)
        end

        # initialize.capabilities.experimentalApi must be true because the
        # empty capability/environment selections and named permission field
        # are experimental in current Codex. outputSchema itself is stable.
        # Unsupported fields are a hard error: do not retry after removing them.
        def structured_thread_params(config_read_result, cwd:, model: nil, developer_instructions: nil)
          params = {
            'modelProvider' => 'openai',
            'allowProviderModelFallback' => false,
            'cwd' => File.expand_path(cwd),
            'approvalPolicy' => 'never',
            'permissions' => ':read-only',
            'ephemeral' => true,
            'runtimeWorkspaceRoots' => [],
            'environments' => [],
            'dynamicTools' => [],
            'selectedCapabilityRoots' => [],
            'config' => isolated_config(config_read_result)
          }
          params['model'] = model unless model.nil? || model.empty?
          params['developerInstructions'] = developer_instructions unless developer_instructions.nil?
          params
        end

        # Check the server's actual result before sending the first turn. Named
        # permission profiles can be constrained by managed configuration.
        def isolated_thread_response?(result)
          result.is_a?(Hash) && result['modelProvider'] == 'openai' &&
            result['approvalPolicy'] == 'never' &&
            result['sandbox'].is_a?(Hash) && result['sandbox']['type'] == 'readOnly' &&
            result['sandbox']['networkAccess'] != true
        end

        def resolve_executable(optional_path = nil)
          value = optional_path.to_s.strip
          raise ArgumentError, 'The Codex executable path contains a null byte.' if value.include?("\0")

          candidates = []
          if value.empty? || value == 'codex' || value == 'codex.exe'
            names = windows? ? ['codex.exe', 'codex.cmd'] : ['codex']
            ENV.fetch('PATH', '').split(File::PATH_SEPARATOR).each do |directory|
              next if directory.empty?

              directory = directory[1...-1] if directory.start_with?('"') && directory.end_with?('"')
              next if directory.empty?
              names.each { |name| candidates << File.join(directory, name) }
            end
            # The Windows desktop app exposes a per-user native binary which
            # may be absent from the PATH inherited by an already-open SketchUp.
            if windows?
              profile = ENV['USERPROFILE'].to_s
              unless profile.empty?
                candidates << File.join(profile, 'AppData', 'Local', 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe')
              end
              candidates << File.join(profile, '.codex', '.sandbox-bin', 'codex.exe') unless profile.empty?
              appdata = ENV['APPDATA'].to_s
              candidates << File.join(appdata, 'npm', 'codex.cmd') unless appdata.empty?
            end
          else
            # This is a file path, never a shell command or command-line string.
            candidates << File.expand_path(value)
          end

          candidates.each do |candidate|
            next unless File.file?(candidate)

            if candidate.match?(/\.(?:cmd|bat)\z/i)
              native = native_binary_for_npm_launcher(candidate)
              return native if native
              next
            end
            next unless windows? ? candidate.match?(/\.exe\z/i) : File.executable?(candidate)

            return File.expand_path(candidate)
          end

          raise ArgumentError, '找不到本機 Codex。請選擇已安裝的 codex.exe，或可解析到原生執行檔的 npm 啟動器。'
        end

        private

        def windows?
          RUBY_PLATFORM.match?(/mswin|mingw|cygwin/i)
        end

        def native_binary_for_npm_launcher(launcher)
          directory = File.dirname(File.expand_path(launcher))
          targets = ['x86_64-pc-windows-msvc', 'aarch64-pc-windows-msvc']
          packages = ['codex', 'codex-win32-x64', 'codex-win32-arm64',
                      'codex/node_modules/@openai/codex-win32-x64', 'codex/node_modules/@openai/codex-win32-arm64']
          packages.each do |package|
            targets.each do |target|
              candidate = File.join(directory, 'node_modules', '@openai', package,
                                    'vendor', target, 'codex', 'codex.exe')
              return candidate if File.file?(candidate)
            end
          end
          nil
        end
      end

      # process_factory is injectable solely so tests can use pipes without
      # starting Codex, authenticating, or spending model credits.
      def initialize(process_factory: nil, max_frame_bytes: MAX_FRAME_BYTES,
                     request_timeout: nil)
        @process_factory = process_factory || method(:spawn_server)
        @max_frame_bytes = max_frame_bytes
        @request_timeout = Float(request_timeout.nil? ? REQUEST_TIMEOUT_SECONDS : request_timeout)
        @startup_timeout = request_timeout.nil? ? INITIALIZE_TIMEOUT_SECONDS : @request_timeout
        unless @request_timeout.finite? && @request_timeout.positive?
          raise ArgumentError, 'The Codex request timeout must be positive.'
        end
        @incoming = Queue.new
        @state_mutex = Mutex.new
        @pending = {}
        @next_id = 0
        @generation = 0
        @run = nil
      end

      def start(executable:, cwd:)
        raise IOError, 'Codex is already running.' if running?

        stop if @run
        executable = self.class.resolve_executable(executable)
        directory = File.expand_path(cwd)
        raise ArgumentError, 'The Codex working directory does not exist.' unless File.directory?(directory)

        argv = [executable, 'app-server', '--listen', 'stdio://']
        ISOLATION_OVERRIDES.each do |key, value|
          # Values here are only booleans or a controlled string. These are
          # separate argv entries; no shell parses the executable or arguments.
          argv.concat(['-c', "#{key}=#{JSON.generate(value)}"])
        end
        argv.concat(['-c', 'model_provider="openai"'])
        # A fresh sqlite_home makes app-server rebuild the user's entire
        # rollout index on every connection. Let Codex manage its own state.
        # The thread is still ephemeral, with its own cwd and no tool grants.
        argv.concat(['-c', 'history.persistence="none"', '-c', 'notify=[]'])
        stdin, stdout, stderr, waiter = @process_factory.call(CHATGPT_ENV, *argv, chdir: directory)
        [stdin, stdout, stderr].each(&:binmode)
        @generation += 1
        run = {
          generation: @generation, stdin: stdin, stdout: stdout, stderr: stderr,
          waiter: waiter, outgoing: Queue.new, stopping: false
        }
        @state_mutex.synchronize { @run = run }
        run[:writer] = worker_thread { write_loop(run) }
        run[:reader] = worker_thread { read_loop(run) }
        run[:stderr_reader] = worker_thread { discard_stderr(run) }
        run[:monitor] = worker_thread { monitor_exit(run) }
        true
      rescue StandardError
        [stdin, stdout, stderr].compact.each { |io| close_io(io) }
        raise
      end

      def running?
        @state_mutex.synchronize do
          !!(@run && !@run[:stopping] && @run[:waiter].alive?)
        end
      end

      def request(method, params = {}, &block)
        run = active_run!
        id = @state_mutex.synchronize do
          raise IOError, 'Too many pending Codex requests.' if @pending.length >= MAX_PENDING_REQUESTS
          @next_id += 1
        end
        line = encode_message('id' => id, 'method' => method, 'params' => params)
        seconds = method == 'initialize' ? @startup_timeout : @request_timeout
        @state_mutex.synchronize do
          @pending[id] = {
            generation: run[:generation], callback: block, method: method,
            seconds: seconds, deadline: monotonic_time + seconds
          }
        end
        run[:outgoing] << line
        id
      end

      def notify(method, params = {})
        enqueue('method' => method, 'params' => params)
        true
      end

      def respond(id, result)
        enqueue('id' => id, 'result' => result)
        true
      end

      def reject(id, code, message)
        enqueue('id' => id, 'error' => { 'code' => code, 'message' => message })
        true
      end

      # Return notifications and server-initiated requests to the controller.
      # Request callbacks run here, on the caller's (SketchUp UI) thread.
      # No response/config/auth payload is logged or forwarded to the web UI.
      def drain
        messages = []
        MAX_DRAIN_MESSAGES.times do
          entry = begin
            @incoming.pop(true)
          rescue ThreadError
            nil
          end
          break unless entry

          generation, kind, payload = entry
          if kind == :cancel
            fail_pending(generation, payload, messages)
            next
          end
          next unless generation == @generation

          case kind
          when :message
            dispatch_message(generation, payload, messages)
          when :error
            fail_pending(generation, rpc_transport_error(payload), messages)
            messages << transport_message('error', 'message' => payload)
            stop
          when :exit
            fail_pending(generation, rpc_transport_error('The Codex process exited before answering.'), messages)
            messages << transport_message('exit', payload)
            stop
          end
        end
        expire_requests(messages)
        messages
      end

      # Closing pipes and reaping the child take place off the SketchUp thread.
      # Pending callbacks receive a cancellation error on a later #drain.
      def stop
        run = @state_mutex.synchronize do
          current = @run
          @run = nil
          current[:stopping] = true if current
          current
        end
        return true unless run

        @incoming << [run[:generation], :cancel, rpc_transport_error('The Codex connection was stopped.')]
        run[:outgoing] << nil
        worker_thread do
          close_io(run[:stdin])
          unless run[:waiter].join(0.5)
            terminate_child(run, 'TERM')
            terminate_child(run, 'KILL') unless run[:waiter].join(0.75)
          end
          close_io(run[:stdout])
          close_io(run[:stderr])
          run[:waiter].join(1.0)
        end
        true
      end

      private

      def spawn_server(env, exe, *args, chdir:)
        if RUBY_PLATFORM.match?(/mswin|mingw/i)
          require_relative 'windows_stdio'
          WindowsStdio.spawn(env, exe, *args, chdir: chdir)
        else
          Open3.popen3(env, exe, *args, chdir: chdir)
        end
      end

      def active_run!
        run = @state_mutex.synchronize { @run }
        unless run && !run[:stopping] && run[:waiter].alive?
          raise IOError, 'Codex is not running.'
        end
        run
      end

      def enqueue(message)
        run = active_run!
        run[:outgoing] << encode_message(message)
      end

      def encode_message(message)
        line = JSON.generate(message)
        raise ArgumentError, 'The Codex request is too large.' if line.bytesize > @max_frame_bytes
        line << "\n"
      end

      def worker_thread(&block)
        thread = Thread.new(&block)
        thread.report_on_exception = false if thread.respond_to?(:report_on_exception=)
        thread
      end

      def write_loop(run)
        loop do
          line = run[:outgoing].pop
          break unless line
          break if run[:stopping]
          run[:stdin].write(line)
          run[:stdin].flush
        end
      rescue IOError, SystemCallError
        queue_error(run, 'Unable to write to the Codex process.') unless run[:stopping]
      end

      def read_loop(run)
        buffer = ''.b
        loop do
          buffer << run[:stdout].readpartial(16 * 1024)
          while (newline = buffer.index("\n"))
            line = buffer.slice!(0, newline + 1)
            unless receive_line(run, line)
              return
            end
          end
          if buffer.bytesize > @max_frame_bytes
            queue_error(run, 'Codex sent a message exceeding the transport limit.')
            return
          end
        end
      rescue EOFError
        receive_line(run, buffer) unless buffer.empty? || run[:stopping]
      rescue IOError, SystemCallError
        queue_error(run, 'Unable to read from the Codex process.') unless run[:stopping]
      end

      def receive_line(run, line)
        return true if line.strip.empty?
        if line.bytesize > @max_frame_bytes
          queue_error(run, 'Codex sent a message exceeding the transport limit.')
          return false
        end
        line.force_encoding(Encoding::UTF_8)
        message = JSON.parse(line)
        unless message.is_a?(Hash)
          queue_error(run, 'Codex sent an invalid protocol message.')
          return false
        end
        @incoming << [run[:generation], :message, message]
        true
      rescue JSON::ParserError, EncodingError
        # Never echo unparsed bytes: diagnostics may contain private data.
        queue_error(run, 'Codex sent invalid JSON. Check that the selected executable supports app-server.')
        false
      end

      def discard_stderr(run)
        # Drain stderr so a full pipe cannot deadlock the child. Deliberately
        # do not expose raw diagnostics, credentials, or configuration in UI.
        loop { run[:stderr].readpartial(16 * 1024) }
      rescue EOFError, IOError, SystemCallError
        nil
      end

      def monitor_exit(run)
        status = run[:waiter].value
        # A large final line can still be decoding after the process exits.
        # Join on this worker, never on SketchUp's UI thread. A child which
        # inherits stdout must not prevent a disconnect being reported.
        unless run[:reader].join(5)
          close_io(run[:stdout])
          run[:reader].join(1)
        end
        @incoming << [run[:generation], :exit, {
          'exitCode' => (status.exitstatus if status.respond_to?(:exitstatus)),
          'expected' => run[:stopping],
          'message' => 'The Codex process has stopped.'
        }]
      rescue StandardError
        queue_error(run, 'Unable to determine the Codex process status.') unless run[:stopping]
      end

      def queue_error(run, message)
        @incoming << [run[:generation], :error, message]
      end

      def dispatch_message(generation, message, messages)
        if message['method'].is_a?(String)
          messages << message
          return
        end
        if message.key?('id') && (message.key?('result') || message.key?('error'))
          pending = @state_mutex.synchronize { @pending.delete(message['id']) }
          return unless pending && pending[:generation] == generation
          invoke_callback(pending[:callback], message['result'], message['error'], messages)
        else
          messages << transport_message('error', 'message' => 'Codex sent an unrecognized protocol message.')
        end
      end

      def fail_pending(generation, error, messages)
        failed = []
        @state_mutex.synchronize do
          @pending.delete_if do |_id, pending|
            matching = pending[:generation] == generation
            failed << pending if matching
            matching
          end
        end
        failed.each { |pending| invoke_callback(pending[:callback], nil, error, messages) }
      end

      # Bounds initialization, configuration reads, and turn acknowledgments.
      # The controller must also impose a whole-turn deadline after turn/start
      # has acknowledged, because that work is delivered as notifications.
      def expire_requests(messages)
        now = monotonic_time
        expired = @state_mutex.synchronize do
          @pending.values.find do |pending|
            pending[:generation] == @generation && pending[:deadline] <= now
          end
        end
        return unless expired

        message = "外掛在 #{expired[:seconds].to_i} 秒內未收到 Codex 回覆（#{expired[:method]}），已中斷連線。"
        fail_pending(@generation, rpc_transport_error(message), messages)
        messages << transport_message('error', 'message' => message)
        stop
      end

      def monotonic_time
        Process.clock_gettime(Process::CLOCK_MONOTONIC)
      end

      def invoke_callback(callback, result, error, messages)
        return unless callback
        callback.call(result, error)
      rescue StandardError => exception
        messages << transport_message('error', 'message' => "A Codex response callback failed (#{exception.class}).")
      end

      def rpc_transport_error(message)
        { 'code' => -32_000, 'message' => message }
      end

      def transport_message(kind, params)
        { 'method' => "transport/#{kind}", 'params' => params }
      end

      def close_io(io)
        io.close unless io.closed?
      rescue IOError, SystemCallError
        nil
      end

      def terminate_child(run, signal)
        waiter = run[:waiter]
        return unless waiter.alive? && waiter.respond_to?(:pid)
        return waiter.terminate_server if waiter.respond_to?(:terminate_server)
        Process.kill(signal, waiter.pid)
      rescue SystemCallError, ArgumentError, NotImplementedError
        nil
      end
    end
  end
end
