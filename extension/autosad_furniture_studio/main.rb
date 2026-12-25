# frozen_string_literal: true
require 'sketchup.rb'
require_relative 'controller'

module Autosad
  module FurnitureStudio
    def self.show_panel
      if @controller && !@controller.bound_to?(Sketchup.active_model)
        @controller.close
        @controller = nil
      end
      @controller ||= Controller.new(Sketchup.active_model)
      @controller.show
    end

    unless file_loaded?(__FILE__)
      UI.menu('Extensions').add_item('Autosad FormForge') { show_panel }
      file_loaded(__FILE__)
    end
  end
end
