# frozen_string_literal: true
require 'base64'
require 'tmpdir'
require 'securerandom'

module Autosad
  module FurnitureStudio
    # Attachments never determine a filesystem path. No credentials live here.
    class ImageStore
      MAX_BYTES = 8 * 1024 * 1024
      MAX_IMAGES = 4
      MAX_REVIEW_IMAGES = 7
      VIEWS = %w[auto front back side right angle reverse top bottom detail drawing].freeze
      attr_reader :directory

      def initialize
        @directory = Dir.mktmpdir('autosad-furniture-')
        @created = []
      end

      def save_all(images, review: false)
        limit = review ? MAX_REVIEW_IMAGES : MAX_IMAGES
        raise ArgumentError, "最多可加入 #{limit} 張圖片。" unless images.is_a?(Array) && images.size <= limit
        images.map { |item| save(item) }
      end

      def save(item)
        raise ArgumentError, '圖片資料格式錯誤。' unless item.is_a?(Hash)
        encoded = item['data']
        raise ArgumentError, '圖片超過 8 MB 或資料無效。' unless encoded.is_a?(String) && encoded.bytesize <= (MAX_BYTES * 4 / 3 + 8)
        bytes = Base64.strict_decode64(encoded)
        raise ArgumentError, '圖片超過 8 MB。' if bytes.bytesize > MAX_BYTES
        ext = if bytes.start_with?("\x89PNG\r\n\x1a\n".b)
                '.png'
              elsif bytes.start_with?("\xff\xd8\xff".b)
                '.jpg'
              elsif bytes.start_with?('RIFF') && bytes.byteslice(8, 4) == 'WEBP'
                '.webp'
              end
        expected_mime = { '.png' => 'image/png', '.jpg' => 'image/jpeg', '.webp' => 'image/webp' }[ext]
        raise ArgumentError, '請使用 PNG、JPEG 或 WebP 圖片。' unless expected_mime
        raise ArgumentError, '圖片內容與格式不符。' if item.key?('mime') && item['mime'] != expected_mime
        path = File.join(@directory, SecureRandom.hex(16) + ext)
        @created << path
        File.binwrite(path, bytes)
        path
      rescue ArgumentError => error
        raise ArgumentError, error.message == 'invalid base64' ? '圖片編碼無效。' : error.message
      end

      def capture_path
        path = File.join(@directory, 'viewport-' + SecureRandom.hex(10) + '.png')
        @created << path
        path
      end

      # Only files provisioned by this instance are ours. Unexpected files,
      # locked attachments and their containing directory are left untouched.
      def close
        @created.each do |path|
          File.delete(path) if File.file?(path)
        rescue SystemCallError
          next
        end
        @created.clear
        Dir.rmdir(@directory)
      rescue SystemCallError
        nil
      end
    end
  end
end
