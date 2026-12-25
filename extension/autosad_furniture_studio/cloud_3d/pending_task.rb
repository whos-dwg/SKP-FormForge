# frozen_string_literal: true

require 'json'
require 'fileutils'
require 'securerandom'
require_relative 'provider'

module Autosad
  module FurnitureStudio
    module Cloud3D
      # One per-user slot, independent of the model, workspace and image cache.
      class PendingTask
        def initialize(directory = File.join(ENV['LOCALAPPDATA'] || Dir.home, 'AutosadModelCanvas'))
          @path = File.join(directory, 'tripo-pending.json')
        end

        def acquire
          FileUtils.mkdir_p(File.dirname(@path))
          lock = File.open("#{@path}.lock", 'a+b', 0o600)
          raise Error, '原雲端作業仍在處理，請稍後再試。' unless lock.flock(File::LOCK_EX | File::LOCK_NB)

          lock
        rescue StandardError
          lock&.close
          raise
        end

        def read
          raw = File.binread(@path, 4097)
          raise Error if !raw || raw.bytesize > 4096
          data = JSON.parse(raw)
          raise Error unless data.is_a?(Hash) && data['name'].is_a?(String) && data['name'].length <= 100 &&
                             !data['name'].match?(%r{://|data:|tsk_}i) && data['dimensions'].is_a?(Hash) &&
                             [true, false].include?(data['include_pbr_textures']) &&
                             (data['task_id'].nil? || data['task_id'].is_a?(String) && data['task_id'].match?(/\A[a-zA-Z0-9_-]{1,128}\z/))
          data
        rescue Errno::ENOENT
          nil
        rescue StandardError
          { 'task_id' => nil, 'name' => '無法讀取原任務，請先核對 Tripo3D 紀錄' }
        end

        def write(record)
          temp = "#{@path}.#{SecureRandom.hex(8)}.tmp"
          File.open(temp, 'wbx', 0o600) do |file|
            file.write(JSON.generate(record.slice('name', 'dimensions', 'face_limit', 'include_pbr_textures', 'task_id')))
            file.fsync
          end
          File.rename(temp, @path)
        rescue SystemCallError, IOError
          raise Error, "無法保存 Tripo3D 任務 #{record['task_id']}，請核對供應商紀錄，勿重送。"
        ensure
          FileUtils.rm_f(temp) if temp
        end

        def clear(expected = nil)
          lock = acquire
          File.delete(@path) if !expected || read == expected
        rescue Errno::ENOENT
          nil
        ensure
          lock&.close
        end
      end
    end
  end
end
