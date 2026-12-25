# frozen_string_literal: true

module Autosad
  module FurnitureStudio
    module Cloud3D
      # Base error class for Cloud 3D generation providers.
      class Error < StandardError; end

      # Raised when API credentials are missing, invalid, or rejected.
      class AuthenticationError < Error; end

      # Raised when a generation task is cancelled by the user or provider.
      class CancelledError < Error; end

      # Raised when a network call or remote task poll exceeds its timeout.
      class TimeoutError < Error; end

      # Raised when a provider API returns an unexpected HTTP or business error.
      class ApiError < Error
        attr_reader :status_code, :api_code

        def initialize(message = nil, status_code: nil, api_code: nil)
          @status_code = status_code
          @api_code = api_code
          super(message)
        end
      end

      # Abstract base class for pluggable Cloud 3D model generation providers.
      class Provider
        def id
          raise NotImplementedError, "#{self.class}#id must be implemented"
        end

        def display_name
          raise NotImplementedError, "#{self.class}#display_name must be implemented"
        end

        def capabilities
          {
            multiview: false,
            segmentation: false,
            pbr_textures: false,
            max_images: 1
          }
        end

        # Verify credentials and return `{ valid: true, balance: ..., raw: ... }`.
        def verify_key
          raise NotImplementedError, "#{self.class}#verify_key must be implemented"
        end

        # Run a 3D generation request and return:
        #   {
        #     glb_path: String,
        #     provider: String,
        #     task_ids: { generation: String, segmentation: String | nil, texture: String | nil },
        #     metadata: Hash
        #   }
        def generate(_request, &_on_progress)
          raise NotImplementedError, "#{self.class}#generate must be implemented"
        end
      end

      @providers = {}

      class << self
        def register(id, klass)
          key = normalize_provider_id(id)
          raise ArgumentError, 'Provider id cannot be empty' if key.empty?
          unless klass.is_a?(Class) && klass <= Provider
            raise ArgumentError, 'Provider class must inherit from Cloud3D::Provider'
          end

          @providers[key] = klass
        end

        def provider_class(id)
          @providers[normalize_provider_id(id)]
        end

        def available_providers
          @providers.keys.sort
        end

        def build(id, **kwargs)
          klass = provider_class(id)
          raise Error, "找不到雲端 3D 供應商：#{id}" unless klass

          klass.new(**kwargs)
        end

        def redact(text, secret)
          str = text.nil? ? '' : text.to_s
          str = str.encode('UTF-8', invalid: :replace, undef: :replace) unless str.encoding == Encoding::UTF_8 && str.valid_encoding?
          return str if secret.nil?

          raw_secret = secret.to_s
          trimmed_secret = raw_secret.strip
          return str if trimmed_secret.empty?

          result = str.gsub(raw_secret, '[REDACTED]')
          result = result.gsub(trimmed_secret, '[REDACTED]') if trimmed_secret != raw_secret
          result
        end

        private

        def normalize_provider_id(id)
          id.to_s.strip.downcase
        end
      end
    end
  end
end
