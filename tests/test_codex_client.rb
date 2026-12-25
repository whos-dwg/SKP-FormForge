# frozen_string_literal: true

require 'minitest/autorun'
require 'tmpdir'
require 'fileutils'
require_relative '../extension/autosad_furniture_studio/codex_client'

class CodexClientTest < Minitest::Test
  Client = Autosad::FurnitureStudio::CodexClient
  Status = Struct.new(:exitstatus)

  # Real pipes, fake protocol peer: no Codex process or model request is made.
  class FakeProcess
    attr_reader :requests, :argv, :options, :environment

    def initialize
      @requests = Queue.new
      @input_reader, @input_writer = IO.pipe
      @output_reader, @output_writer = IO.pipe
      @error_reader, @error_writer = IO.pipe
      # Test the underlying JSONL bytes, including split UTF-8 sequences.
      # Windows text-mode pipes would transcode them before transport.
      [@input_reader, @output_writer, @error_writer].each(&:binmode)
      @worker = Thread.new do
        begin
          @input_reader.each_line { |line| @requests << JSON.parse(line) }
        rescue IOError
          nil
        ensure
          [@output_writer, @error_writer].each { |io| io.close unless io.closed? }
        end
        Status.new(0)
      end
      @worker.report_on_exception = false
    end

    def spawn(*args)
      @environment = args.shift
      @options = args.pop
      @argv = args
      [@input_writer, @output_reader, @error_reader, @worker]
    end

    def send_message(message)
      @output_writer.write(JSON.generate(message) + "\n")
      @output_writer.flush
    end

    def send_bytes(bytes)
      @output_writer.write(bytes)
      @output_writer.flush
    end

    def close
      [@input_writer, @input_reader, @output_writer, @error_writer].each do |io|
        io.close unless io.closed?
      rescue IOError
        nil
      end
      @worker.join(0.5)
    end
  end

  def setup
    # Embedded SketchUp Ruby provides a DLL without a standalone RbConfig.ruby.
    # Only check resolution of a file; the fake process never executes it.
    @fixture = Dir.mktmpdir('autosad cli fixture')
    @executable = File.join(@fixture, 'codex.exe')
    File.write(@executable, 'fixture')
    File.chmod(0o700, @executable)
    @peer = FakeProcess.new
    @client = Client.new(process_factory: @peer.method(:spawn))
    @client.start(executable: @executable, cwd: Dir.tmpdir)
  end

  def teardown
    @client.stop
    @peer.close
    @client.drain
    FileUtils.remove_entry(@fixture)
  end

  def eventually
    deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + 2.0
    loop do
      return if yield
      raise 'Timed out waiting for fake app-server' if Process.clock_gettime(Process::CLOCK_MONOTONIC) > deadline
      sleep 0.005
    end
  end

  def test_callbacks_run_only_in_drain_on_the_calling_thread
    calls = []
    id = @client.request('account/read', 'refreshToken' => false) do |result, error|
      calls << [result, error, Thread.current]
    end
    eventually { !@peer.requests.empty? }
    request = @peer.requests.pop
    assert_equal 'account/read', request['method']
    refute request.key?('jsonrpc')
    @peer.send_message('id' => id, 'result' => { 'account' => { 'type' => 'chatgpt' } })
    sleep 0.02
    assert_empty calls
    eventually { @client.drain; !calls.empty? }
    assert_equal 'chatgpt', calls.first[0].dig('account', 'type')
    assert_nil calls.first[1]
    assert_same Thread.current, calls.first[2]
  end

  def test_out_of_order_responses_and_server_requests_are_distinct
    order = []
    first = @client.request('first') { |result, _error| order << result }
    second = @client.request('second') { |result, _error| order << result }
    @peer.send_message('id' => second, 'result' => 'second')
    @peer.send_message('id' => 'server-1', 'method' => 'item/tool/call', 'params' => { 'tool' => 'unexpected' })
    @peer.send_message('id' => first, 'result' => 'first')
    messages = []
    eventually { messages.concat(@client.drain); order.length == 2 }
    assert_equal ['second', 'first'], order
    assert_equal 'item/tool/call', messages.first['method']
    @client.reject('server-1', -32_601, 'Tools are unavailable in recipe mode.')
    eventually { @peer.requests.length >= 3 }
    requests = 3.times.map { @peer.requests.pop }
    rejection = requests.find { |message| message['id'] == 'server-1' }
    assert_equal(-32_601, rejection.dig('error', 'code'))
  end

  def test_exit_waits_for_a_buffered_completion_to_finish_decoding
    entered = Queue.new
    @client.define_singleton_method(:receive_line) do |run,line|
      entered << true
      sleep 0.65
      super(run,line)
    end
    @peer.send_message('method'=>'turn/completed','params'=>{'turn'=>{'status'=>'completed'}})
    eventually { !entered.empty? }
    @peer.close
    messages = []
    eventually do
      messages.concat(@client.drain)
      messages.any? { |m| m['method']=='transport/exit' }
    end
    assert_equal %w[turn/completed transport/exit], messages.map { |m| m['method'] }
  end

  def test_split_unicode_jsonl_and_notifications
    encoded = JSON.generate('method' => 'item/agentMessage/delta', 'params' => { 'delta' => '椅子' }) + "\n"
    bytes = encoded.b
    split = bytes.index('椅'.b) + 1
    @peer.send_bytes(bytes.byteslice(0, split))
    @peer.send_bytes(bytes.byteslice(split, bytes.bytesize - split))
    notifications = []
    eventually { notifications.concat(@client.drain); !notifications.empty? }
    assert_equal '椅子', notifications.first.dig('params', 'delta')
  end

  def test_malformed_protocol_fails_pending_requests_without_echoing_bytes
    errors = []
    @client.request('test') { |_result, error| errors << error }
    @peer.send_bytes("SECRET_NOT_JSON\n")
    notifications = []
    eventually { notifications.concat(@client.drain); !errors.empty? }
    assert_equal(-32_000, errors.first['code'])
    assert notifications.any? { |message| message['method'] == 'transport/error' }
    refute_includes JSON.generate(notifications), 'SECRET_NOT_JSON'
    refute @client.running?
  end

  def test_stop_is_nonblocking_and_cancels_callbacks_in_drain
    errors = []
    @client.request('pending') { |_result, error| errors << error }
    started = Process.clock_gettime(Process::CLOCK_MONOTONIC)
    @client.stop
    assert_operator Process.clock_gettime(Process::CLOCK_MONOTONIC) - started, :<, 0.2
    assert_empty errors
    @client.drain
    assert_equal(-32_000, errors.first['code'])
  end

  def test_unanswered_rpc_times_out_and_stops_the_process
    @client.stop
    @peer.close
    @peer = FakeProcess.new
    @client = Client.new(process_factory: @peer.method(:spawn), request_timeout: 0.03)
    @client.start(executable: @executable, cwd: Dir.tmpdir)
    errors = []
    notifications = []
    @client.request('initialize') { |_result, error| errors << [error, Thread.current] }
    eventually { notifications.concat(@client.drain); !errors.empty? }
    assert_same Thread.current, errors.first[1]
    assert_includes errors.first[0]['message'], 'initialize'
    assert notifications.any? { |message| message['method'] == 'transport/error' }
    refute @client.running?
  end

  def test_only_initialization_gets_the_longer_budget
    init=@client.request('initialize')
    normal=@client.request('config/read')
    pending=@client.instance_variable_get(:@pending)
    assert_equal 120, pending[init][:seconds]
    assert_equal 45, pending[normal][:seconds]
  end

  def test_spawn_uses_separate_arguments_and_no_global_config_write
    assert_equal File.expand_path(@executable), @peer.argv[0]
    assert_equal({ 'OPENAI_API_KEY' => nil, 'CODEX_API_KEY' => nil, 'OPENAI_BASE_URL' => nil }, @peer.environment)
    refute @peer.environment.key?('CODEX_HOME')
    assert_equal ['app-server', '--listen', 'stdio://'], @peer.argv[1, 3]
    assert_includes @peer.argv, 'features.shell_tool=false'
    assert_includes @peer.argv, 'features.hooks=false'
    assert_includes @peer.argv, 'model_provider="openai"'
    refute @peer.argv.any? { |argument| argument.include?('auth.json') }
  end

  def test_uses_codex_managed_index_without_creating_another_history_or_notify_hook
    refute @peer.argv.any? { |arg| arg.start_with?('sqlite_home=') }
    refute @peer.environment.key?('CODEX_HOME')
    refute @peer.environment.key?('CODEX_SQLITE_HOME')
    assert_includes @peer.argv, 'history.persistence="none"'
    assert_includes @peer.argv, 'notify=[]'
    params = Client.structured_thread_params({ 'config' => {} }, cwd: Dir.tmpdir)
    assert_equal true, params['ephemeral']
    assert_equal ':read-only', params['permissions']
    refute params['allowProviderModelFallback']
  end

  def test_windows_desktop_fallback_without_inherited_path
    profile = File.join(@fixture, 'desktop user')
    native = File.join(profile, '.codex', '.sandbox-bin', 'codex.exe')
    FileUtils.mkdir_p(File.dirname(native))
    File.write(native, 'fixture')
    previous = %w[USERPROFILE PATH APPDATA].to_h { |key| [key, ENV[key]] }
    ENV['USERPROFILE'] = profile
    ENV['APPDATA'] = File.join(profile, 'AppData', 'Roaming')
    ENV['PATH'] = ''
    Client.stub(:windows?, true) do
      assert_equal native, Client.resolve_executable
      assert_equal @executable, Client.resolve_executable(@executable)
      assert_raises(ArgumentError) { Client.resolve_executable(File.join(@fixture, 'nonexistent.exe')) }
      ENV['PATH'] = @fixture
      assert_equal @executable, Client.resolve_executable
    end
  ensure
    previous&.each { |key, value| ENV[key] = value }
  end

  def test_config_disables_each_mcp_and_does_not_copy_secrets_or_mutate_input
    input = { 'config' => { 'mcp_servers' => {
      'writes.with.dots' => { 'command' => 'private-command', 'env' => { 'KEY' => 'secret' } },
      'other' => { 'url' => 'https://example.invalid', 'enabled' => true }
    }, 'arbitrary_secret' => 'private' } }
    before = JSON.generate(input)
    isolated = Client.isolated_config(input)
    assert_equal({ 'writes.with.dots' => { 'enabled' => false }, 'other' => { 'enabled' => false } }, isolated['mcp_servers'])
    assert_equal false, isolated['features.shell_tool']
    assert_equal false, isolated['features.apps']
    assert_equal false, isolated['features.plugins']
    assert_equal 'disabled', isolated['web_search']
    refute_includes JSON.generate(isolated), 'private'
    refute_includes JSON.generate(isolated), 'secret'
    assert_equal before, JSON.generate(input)
  end

  def test_config_read_failure_fails_closed
    [nil, {}, { 'config' => nil }, { 'config' => { 'mcp_servers' => [] } }].each do |malformed|
      assert_raises(Client::IsolationError) { Client.isolated_config(malformed) }
    end
  end

  def test_structured_thread_cannot_inherit_custom_provider_or_capabilities
    params = Client.structured_thread_params({ 'config' => {} }, cwd: Dir.tmpdir, model: 'vision-model')
    assert_equal 'openai', params['modelProvider']
    assert_equal false, params['allowProviderModelFallback']
    assert_equal ':read-only', params['permissions']
    assert_equal 'never', params['approvalPolicy']
    assert_equal [], params['environments']
    assert_equal [], params['dynamicTools']
    assert_equal [], params['selectedCapabilityRoots']
    assert_equal [], params['runtimeWorkspaceRoots']
    assert_equal true, params['ephemeral']
    refute params.key?('sandbox')
    response = { 'modelProvider' => 'openai', 'approvalPolicy' => 'never', 'sandbox' => { 'type' => 'readOnly', 'networkAccess' => false } }
    assert Client.isolated_thread_response?(response)
    refute Client.isolated_thread_response?(response.merge('modelProvider' => 'custom'))
    refute Client.isolated_thread_response?(response.merge('sandbox' => { 'type' => 'workspaceWrite' }))
  end

  def test_executable_text_is_never_interpreted_as_a_command
    assert_raises(ArgumentError) { Client.resolve_executable('codex --some-option; echo unsafe') }
    Dir.mktmpdir('codex-path-test') do |directory|
      launcher = File.join(directory, 'codex.cmd')
      File.write(launcher, '@echo should-not-run')
      assert_raises(ArgumentError) { Client.resolve_executable(launcher) }
      native = File.join(directory, 'node_modules', '@openai', 'codex', 'vendor', 'x86_64-pc-windows-msvc', 'codex', 'codex.exe')
      FileUtils.mkdir_p(File.dirname(native))
      File.write(native, 'mock binary, never executed')
      assert_equal native, Client.resolve_executable(launcher)
    end
  end
end
