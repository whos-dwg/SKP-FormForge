# frozen_string_literal: true
require 'fiddle/import'

module Autosad
  module FurnitureStudio
    # SketchUp 2025 uses x64 MSVC Ruby. A Windows Terminal console can receive
    # the app-server's replies instead of the Open3 stream in a GUI process.
    # Explicitly pass only the three pipe handles, without allocating a console.
    module WindowsStdio
      extend self
      module API
        extend Fiddle::Importer
        dlload 'kernel32.dll', 'ucrtbase.dll'
        extern 'intptr_t _get_osfhandle(int)'
        extern 'int InitializeProcThreadAttributeList(void*, long, long, void*)'
        extern 'int UpdateProcThreadAttribute(void*, long, uintptr_t, void*, size_t, void*, void*)'
        extern 'void DeleteProcThreadAttributeList(void*)'
        extern 'int CreateProcessW(void*, void*, void*, void*, int, long, void*, void*, void*, void*)'
        extern 'int CloseHandle(uintptr_t)'
        extern 'long WaitForSingleObject(uintptr_t, long)'
        extern 'int GetExitCodeProcess(uintptr_t, void*)'
        extern 'int TerminateProcess(uintptr_t, int)'
      end
      CREATE_NO_WINDOW = 0x08000000
      CREATE_UNICODE_ENVIRONMENT = 0x400
      EXTENDED_STARTUPINFO_PRESENT = 0x80000
      PROC_THREAD_ATTRIBUTE_HANDLE_LIST = 0x20002
      STARTF_USESTDHANDLES = 0x100
      Status = Struct.new(:exitstatus)

      class Waiter
        attr_reader :pid
        def initialize(handle, pid)
          @handle, @pid, @lock = handle, pid, Mutex.new
          @thread = Thread.new do
            begin
              code = "\0".b * 4
              raise IOError unless API.WaitForSingleObject(handle, -1).zero?
              raise IOError if API.GetExitCodeProcess(handle, code).zero?
              Status.new(code.unpack1('V'))
            ensure
              @lock.synchronize { API.CloseHandle(handle); @handle = nil }
            end
          end
          @thread.report_on_exception = false
        end
        def value; @thread.value; end
        def join(timeout = nil); @thread.join(timeout); end
        def alive?; @thread.alive?; end
        def terminate_server
          @lock.synchronize { API.TerminateProcess(@handle, 1) if @handle }
        end
      end

      # Microsoft C runtime argument rules, including embedded JSON quotes.
      def quote(s)
        raise ArgumentError if s.include?("\0")
        '"' + s.gsub(/(\\*)"/) { |m| '\\' * (2*m.size-1) + '"' }.sub(/\\+\z/) { |m| m*2 } + '"'
      end

      def wide(s)
        (s + "\0").encode('UTF-16LE').b
      end

      def check(ok, operation)
        return unless ok.zero?
        code = Fiddle.respond_to?(:win32_last_error) ? Fiddle.win32_last_error : Fiddle.last_error
        raise IOError, "Codex 啟動失敗（#{operation}，Windows #{code}）。"
      end

      def spawn(env, exe, *argv, chdir:)
        raise IOError, '需要 64 位元 SketchUp。' unless Fiddle::SIZEOF_VOIDP == 8
        cin, input = IO.pipe
        output, cout = IO.pipe
        error, cerr = IO.pipe
        child = [cin, cout, cerr]
        handles = child.map do |io|
          io.close_on_exec = false
          h = API._get_osfhandle(io.fileno)
          raise IOError, '無法取得 Codex 管線。' unless h.positive?
          h
        end.pack('J*')
        size = [0].pack('J')
        API.InitializeProcThreadAttributeList(nil, 1, 0, size)
        bytes = size.unpack1('J')
        raise IOError, '無法初始化 Codex 管線。' unless bytes.positive?
        # UpdateProcThreadAttribute retains the pointer until list deletion.
        attrs = Fiddle::Pointer.malloc(bytes + handles.bytesize, Fiddle::RUBY_FREE)
        attrs[bytes,handles.bytesize] = handles
        check(API.InitializeProcThreadAttributeList(attrs, 1, 0, size), 'init')
        initialized = true
        check(API.UpdateProcThreadAttribute(attrs, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
                                           attrs + bytes, handles.bytesize, nil, nil), 'handles')
        # STARTUPINFOEXW (x64): cb, dwFlags, hStdInput/Output/Error and lpAttributeList.
        startup = "\0".b * 112
        startup[0,4] = [112].pack('V')
        startup[60,4] = [STARTF_USESTDHANDLES].pack('V')
        startup[80,24] = handles
        startup[104,8] = [attrs.to_i].pack('J')
        info = "\0".b * 24
        remove = env.keys.map(&:upcase)
        values = ENV.to_h.reject { |k,_| remove.include?(k.upcase) }.merge(env).compact
        block = values.sort_by { |k,_| k.upcase }.map { |k,v| "#{k}=#{v}\0" }.join
        cmd = ([exe]+argv).map { |a| quote(a) }.join(' ')
        flags = CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT | EXTENDED_STARTUPINFO_PRESENT
        check(API.CreateProcessW(wide(exe),wide(cmd),nil,nil,1,flags,wide(block),wide(chdir),startup,info),'create')
        process, thread, pid = info.unpack('JJV')
        API.CloseHandle(thread)
        waiter = Waiter.new(process, pid)
        [input,output,error,waiter]
      ensure
        API.DeleteProcThreadAttributeList(attrs) if initialized
        [cin,cout,cerr].compact.each(&:close)
        unless waiter
          if process
            API.TerminateProcess(process, 1)
            API.CloseHandle(process)
          end
          [input,output,error].compact.each(&:close)
        end
      end
    end
  end
end
