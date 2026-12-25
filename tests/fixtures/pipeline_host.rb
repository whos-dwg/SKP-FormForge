# frozen_string_literal: true

# Isolated subprocess only. These stand-ins implement the API used by Preview
# with inch-based bounds. No SketchUp, Codex executable or user model is opened.
require 'fileutils'
require_relative '../../extension/autosad_furniture_studio/controller'

Studio = Autosad::FurnitureStudio
Studio::VERSION = 'pipeline-test' unless Studio.const_defined?(:VERSION)

module Geom
  Point3d = Struct.new(:x, :y, :z)
  Bounds = Struct.new(:min, :center, :width, :height, :depth) do
    def valid? = true
  end

  class Transformation
    def initialize(values = Studio::WorkspaceStore::IDENTITY)
      @matrix = values.dup
    end

    def to_a = @matrix.dup

    def self.scaling(anchor, *scale)
      m = Studio::WorkspaceStore::IDENTITY.dup
      3.times do |axis|
        m[5 * axis] = scale[axis]
        m[12 + axis] = (1 - scale[axis]) * anchor[axis]
      end
      new(m)
    end

    def *(other)
      b = other.to_a
      self.class.new(Array.new(16) { |i| 4.times.sum { |j| @matrix[(i % 4) + 4 * j] * b[i / 4 * 4 + j] } })
    end

    def apply(point)
      Array.new(3) { |i| @matrix[12+i] + 3.times.sum { |j| @matrix[i+4*j] * point[j] } }
    end
  end
end

module Sketchup
  class << self
    attr_accessor :active_model
    def read_default(_, _, default) = default
  end

  class Entities < Array
    def initialize(parent)
      super()
      @parent = parent
    end

    def add_group
      item = Group.new(@parent)
      self << item
      item
    end
  end

  class Group
    attr_reader :entities, :parent, :persistent_id
    attr_accessor :name, :transformation, :points
    def initialize(parent)
      @parent = parent
      @entities = Entities.new(self)
      @attributes = {}
      @persistent_id = Sketchup.active_model.register(self)
      @transformation = Geom::Transformation.new
    end

    def valid? = parent.entities.include?(self)
    def erase! = parent.entities.delete(self)
    def set_attribute(dictionary, key, value) = @attributes[[dictionary, key]] = value
    def get_attribute(dictionary, key, fallback = nil) = @attributes.fetch([dictionary, key], fallback)
    def role = get_attribute(Studio::Preview::DICTIONARY, 'role')

    def bounds
      # Measure from real Ruby part meshes, independently of the JS viewport.
      corners = entities.flat_map(&:points).map { |v| transformation.apply(v) }.transpose.map(&:minmax)
      lower = Geom::Point3d.new(*corners.map(&:first))
      center = Geom::Point3d.new(*corners.map { |lo, hi| (lo + hi) / 2.0 })
      Geom::Bounds.new(lower, center, *corners.map { |lo, hi| hi - lo })
    end
  end

  class Model
    attr_reader :entities
    def initialize
      @registry = {}
      @entities = Entities.new(self)
    end

    def register(item)
      id = (2**53) + 1 + @registry.size
      @registry[id] = item
      id
    end

    def find_entity_by_persistent_id(id) = @registry[id]
    def active_path = nil
    def valid? = true
    def active_view = self
    def invalidate; end
    def start_operation(*) = true
    def commit_operation = true
    def abort_operation = true
  end
end

class MeshPreview < Studio::Preview
  private

  def build_part(root, part)
    # This fixture uses only the supplied sample, its baked export and demo
    # recipe, all of which have identity Euler angles.
    raise 'fixture requires unrotated local mesh' unless part.fetch('rotation').all?(&:zero?)
    group = root.entities.add_group
    vertices, = Studio::Recipe.mesh_for(part)
    group.points = vertices.map do |v|
      v.each_with_index.map { |n, i| (n + part.fetch('position')[i]) / MILLIMETERS_PER_INCH }
    end
  end
end

module UI
  class << self
    attr_accessor :callback, :directory, :messages
    def start_timer(*) = 1
    def stop_timer(*); end
    def openpanel(*) = File.join(directory, 'canvas.autosad.json')
    def savepanel(_, _, default) = default.end_with?('.autosad.json') ? openpanel : File.join(directory, 'model.json')
  end

  class HtmlDialog
    STYLE_DIALOG = 0
    def initialize(**); end
    def set_file(path) = File.file?(path) || raise('missing dialog UI')
    def add_action_callback(name, &cb)
      raise 'unexpected callback' unless name == 'fs_action'
      UI.callback = cb
    end

    def set_on_closed(&cb) = @close = cb
    def close = @close.call
    def show; end
    def execute_script(script)
      # Extract the production JSON envelope. Never eval source from a model.
      prefix = 'window.FurnitureStudio && window.FurnitureStudio.receive('
      raise 'unexpected outbound script' unless script.start_with?(prefix) && script.end_with?(');')
      UI.messages << JSON.parse(script.delete_prefix(prefix).delete_suffix(');'))
    end
  end
end

class FixtureTransport
  def start(**)
    @queue = []
  end
  def stop; end
  def notify(*); end

  def request(method, payload, &callback)
    @queue << proc { callback.call(response(method, payload), nil) }
  end

  def drain
    items = @queue
    @queue = []
    items.reject { |item| item.is_a?(Proc) && (item.call; true) }
  end

  def response(method, payload)
    case method
    when 'initialize' then {}
    when 'config/read' then { 'config' => {} }
    when 'account/read' then { 'account' => { 'type' => 'chatgpt', 'planType' => 'fixture' } }
    when 'model/list' then { 'data' => [{ 'id' => 'local-fixture', 'inputModalities' => ['image'] }] }
    when 'thread/start'
      raise 'unexpected policy' unless payload['permissions'] == ':read-only'
      { 'modelProvider' => 'openai', 'approvalPolicy' => 'never', 'sandbox' => { 'type' => 'readOnly' },
        'thread' => { 'id' => 'demo-thread' } }
    when 'turn/start'
      images = payload.fetch('input').select { |item| item['type'] == 'localImage' }
      raise 'expected one fixture image' unless images.one? && File.file?(images.first.fetch('path'))
      response = JSON.generate('message' => '本機固定測試資料', 'recipe_json' => JSON.generate(Studio::Recipe.demo))
      turn = { 'id' => 'demo-turn', 'status' => 'completed', 'items' => [{ 'type' => 'agentMessage', 'text' => response }] }
      @queue << { 'method' => 'turn/completed', 'params' => { 'threadId' => 'demo-thread', 'turn' => turn } }
      { 'turn' => { 'id' => 'demo-turn' } }
    else raise 'unsupported fixture request'
    end
  end
end

Studio::CodexClient.define_singleton_method(:new) { FixtureTransport.new }
UI.directory = ARGV.fetch(0)
raise 'expected empty test directory' unless Dir.empty?(UI.directory)

$stdout.sync = true
model = Sketchup.active_model = Sketchup::Model.new
controller = Studio::Controller.new(model)
controller.instance_variable_set(:@preview, MeshPreview.new(model))
begin
  controller.show
  STDIN.each_line do |raw|
    UI.messages = []
    UI.callback.call(nil, raw)
    8.times { controller.tick }
    roles = model.entities.map { |group| [group.persistent_id.to_s, group.role] }
    puts JSON.generate('messages' => UI.messages, 'roots' => roles)
  end
ensure
  images_dir = controller.instance_variable_get(:@images).directory
  controller.close
  FileUtils.remove_entry(images_dir) if File.directory?(images_dir)
end
