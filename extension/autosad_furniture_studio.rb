# frozen_string_literal: true
require 'sketchup.rb'
require 'extensions.rb'

module Autosad
  module FurnitureStudio
    VERSION = '1.7.0'.freeze unless const_defined?(:VERSION)
    unless file_loaded?(__FILE__)
      extension = SketchupExtension.new('Autosad FormForge', 'autosad_furniture_studio/main')
      extension.description = '從參考圖片或參數建立可編輯的家具群組，調整零件並管理模型版本。'
      extension.version = VERSION
      extension.creator = 'Autosad'
      Sketchup.register_extension(extension, true)
      file_loaded(__FILE__)
    end
  end
end
