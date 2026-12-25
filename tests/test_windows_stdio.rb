# frozen_string_literal: true
require 'minitest/autorun'
require 'rbconfig'
require 'tmpdir'
require 'json'
require_relative '../extension/autosad_furniture_studio/codex_client'

if RUBY_PLATFORM.match?(/mswin|mingw/i)
  require_relative '../extension/autosad_furniture_studio/windows_stdio'
  class WindowsStdioTest < Minitest::Test
    Transport = Autosad::FurnitureStudio::WindowsStdio
    def test_no_console_unicode_roundtrip_and_scoped_environment
      exe = ENV.fetch('FURNITURE_STUDIO_RUBY',RbConfig.ruby)
      Dir.mktmpdir('路徑 含空格') do |cwd|
        payload = ['model_provider="openai"', 'text "引號"', '尾端\\', '', 'a\\"b', 'c&d']
        code = <<~'RUBY'
          require 'json'
          require 'fiddle'
          console = Fiddle::Function.new(Fiddle::Handle.new('kernel32.dll')['GetConsoleWindow'],[],Fiddle::TYPE_VOIDP)
          STDOUT.binmode; STDIN.binmode; STDERR.binmode
          STDOUT.write JSON.generate([ARGV,STDIN.read.force_encoding('UTF-8'),ENV['AMC_TEST'],Dir.pwd,console.call.to_i])
          STDERR.write 'diagnostic'
        RUBY
        i,o,e,w=Transport.spawn({'AMC_TEST'=>'測試'},exe,'-e',code,'--',*payload,chdir:cwd)
        [i,o,e].each(&:binmode)
        i.write("請求\n");i.close
        assert w.join(10)
        assert_equal 0,w.value.exitstatus
        args,msg,setting,dir,console=JSON.parse(o.read)
        assert_equal payload,args
        assert_equal "請求\n",msg
        assert_equal '測試',setting
        assert File.identical?(cwd,dir)
        assert_equal 0,console
        assert_equal 'diagnostic',e.read
        refute w.alive?
      ensure
        w.terminate_server if w&.alive?
        [i,o,e].compact.each{|h| h.close unless h.closed?}
      end
    end
    def test_invalid_exe_does_not_break_parent_pipes
      assert_raises(IOError) { Transport.spawn({},'Z:/nonexistent/autosad-missing.exe',chdir:Dir.tmpdir) }
      r,w=IO.pipe
      w.write('ok');w.close
      assert_equal 'ok',r.read
      r.close
    end
  end
end
