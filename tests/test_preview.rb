# frozen_string_literal: true

# State/ownership contract tests with a deliberately small SketchUp stand-in.
# These do not test SketchUp's geometry engine, undo engine, or native UI.
require 'minitest/autorun'
require_relative '../extension/autosad_furniture_studio/preview'

module Geom
  class Point3d
    attr_reader :x, :y, :z

    def initialize(x = 0.0, y = 0.0, z = 0.0)
      @x = x.to_f
      @y = y.to_f
      @z = z.to_f
    end
  end

  class PolygonMesh
    attr_reader :points, :uvs_front, :uvs_back, :polygons

    def initialize(_num_pts = 0, _num_polys = 0)
      @points = []
      @uvs_front = {}
      @uvs_back = {}
      @polygons = []
    end

    def add_point(pt)
      @points << pt
      @points.length
    end

    def set_uv(index, uv, front = true)
      (front ? @uvs_front : @uvs_back)[index] = uv
    end

    def add_polygon(indices)
      @polygons << indices
      @polygons.length
    end
  end

  class Transformation
    def initialize(values = Autosad::FurnitureStudio::WorkspaceStore::IDENTITY)
      @values = values.dup
    end

    def self.translation(_vec)
      new
    end

    def self.scaling(*_args)
      new
    end

    def *(other)
      other
    end

    def to_a
      @values.dup
    end
  end
end

module Sketchup
  class << self
    attr_accessor :active_model
  end

  class Face; end
  class Edge; end

  class Color
    attr_reader :rgba

    def initialize(*rgba)
      @rgba = rgba
    end

    def to_a
      @rgba
    end
  end

  class Material
    WORKFLOW_PBR_METALLIC_ROUGHNESS = 1
    attr_accessor :name, :color, :alpha, :workflow, :texture,
                  :metalness_enabled, :metallic_texture,
                  :roughness_enabled, :roughness_texture,
                  :normal_enabled, :normal_texture,
                  :ao_enabled, :ao_texture

    def initialize(name)
      @name = name
      @alpha = 1.0
    end

    def valid?
      true
    end
  end

  class Group
    attr_accessor :name, :valid_flag, :transformation
    attr_reader :parent, :persistent_id, :entities, :attributes

    def initialize(parent, model)
      @parent = parent
      @model = model
      @persistent_id = model.register(self)
      @valid_flag = true
      @attributes = {}
      @entities = PreviewFakeEntities.new(self, model)
      @name = ''
      @transformation = Geom::Transformation.new
    end

    def valid?
      @valid_flag
    end

    def set_attribute(dictionary, key, value)
      @attributes[[dictionary, key]] = value
    end

    def get_attribute(dictionary, key, fallback = nil)
      @attributes.fetch([dictionary, key], fallback)
    end

    def erase!
      @valid_flag = false
    end

    def bounds
      PreviewFakeBounds.new
    end
  end
end

class PreviewFakeBounds
  def center
    Geom::Point3d.new(1, 1.5, 2)
  end

  def min
    Struct.new(:z).new(0.0)
  end

  def width
    2.0 # X inches
  end

  def height
    3.0 # Y inches: deliberately not Z in the SketchUp API.
  end

  def depth
    4.0 # Z inches
  end

  def valid?
    true
  end
end

class PreviewFakeEntities
  include Enumerable

  def initialize(parent, model)
    @parent = parent
    @model = model
    @groups = []
    @faces = []
    @last_mesh = nil
    @last_material = nil
  end

  attr_reader :last_mesh, :last_material

  def each(&block)
    (@groups.select(&:valid?) + @faces).each(&block)
  end

  def fill_from_mesh(mesh, _weld = true, _smooth = 0, front_mat = nil, _back_mat = nil)
    @last_mesh = mesh
    @last_material = front_mat
    @faces = Array.new(mesh.polygons.length) { Sketchup::Face.new }
    true
  end

  def add_group
    group = Sketchup::Group.new(@parent, @model)
    @groups << group
    group
  end
end

class PreviewFakeView
  def invalidate; end
end

class PreviewFakeMaterials
  attr_reader :list

  def initialize
    @list = []
  end

  def add(name)
    mat = Sketchup::Material.new(name)
    @list << mat
    mat
  end
end

class PreviewFakeModel
  attr_accessor :active_path
  attr_reader :entities, :operations, :materials

  def initialize
    @registry = {}
    @next_id = 0
    @entities = PreviewFakeEntities.new(self, self)
    @materials = PreviewFakeMaterials.new
    @active_path = nil
    @operations = []
    @view = PreviewFakeView.new
  end

  def register(group)
    @next_id += 1
    @registry[@next_id] = group
    @next_id
  end

  def valid?
    true
  end

  def active_view
    @view
  end

  def find_entity_by_persistent_id(id)
    group = @registry[id]
    group if group && group.valid?
  end

  def start_operation(name, _disable_ui)
    @operations << [:start, name]
    @snapshot = @registry.transform_values { |group| [group.valid_flag, group.name, group.attributes.dup, group.transformation] }
    true
  end

  def commit_operation
    @operations << [:commit]
    @snapshot = nil
    true
  end

  def abort_operation
    @operations << [:abort]
    @registry.each do |id, group|
      old = @snapshot[id]
      group.valid_flag = old ? old[0] : false
      next unless old
      group.name = old[1]
      group.attributes.replace(old[2])
      group.transformation = old[3]
    end
    @snapshot = nil
    true
  end
end

class ContractPreview < Autosad::FurnitureStudio::Preview
  attr_accessor :fail_geometry

  private

  def build_part(root, part)
    raise PreviewError, 'Injected geometry failure' if @fail_geometry
    group = root.entities.add_group
    group.name = part['name']
    group.set_attribute(DICTIONARY, 'part_id', part['id'])
  end
end

class PreviewTest < Minitest::Test
  Recipe = Autosad::FurnitureStudio::Recipe
  Preview = Autosad::FurnitureStudio::Preview

  def setup
    @model = PreviewFakeModel.new
    Sketchup.active_model = @model
    @preview = ContractPreview.new(@model)
  end

  def candidate
    @model.find_entity_by_persistent_id(@preview.info.fetch('root_pid').to_i)
  end

  def test_invalid_recipe_keeps_existing_candidate_and_does_not_start_an_operation
    original = @preview.stage(Recipe.demo)
    count = @model.operations.length
    assert_raises(Recipe::ValidationError) { @preview.stage({ 'version' => 1 }) }
    assert_equal(original['root_pid'], @preview.info['root_pid'])
    assert_equal(count, @model.operations.length)
    assert(@preview.info['can_accept'])
  end

  def test_failed_geometry_aborts_and_preserves_previous_candidate
    original = @preview.stage(Recipe.demo)
    old = candidate
    @preview.fail_geometry = true
    assert_raises(Preview::PreviewError) { @preview.stage(Recipe.demo) }
    assert_equal([:abort], @model.operations.last)
    assert(old.valid?)
    assert_equal(original['root_pid'], @preview.info['root_pid'])
    assert_equal(1, @model.entities.to_a.length)
  end

  def test_incomplete_native_recipe_write_rolls_back_replacement
    first = @preview.stage(Recipe.demo)
    @model.entities.define_singleton_method(:add_group) do
      super().tap do |group|
        group.define_singleton_method(:set_attribute) do |dict, key, value|
          super(dict, key, key == 'recipe_json' ? value.chop : value)
        end
      end
    end
    assert_raises(Preview::PreviewError) { @preview.stage(Recipe.demo) }
    assert_equal [:abort], @model.operations.last
    assert_equal first['root_pid'], @preview.info['root_pid']
    assert_equal [candidate], @model.entities.to_a
  end

  def test_resize_rejects_unreadable_native_transform_before_commit
    @preview.stage(Recipe.demo)
    original = candidate.transformation
    invalid = original.to_a
    invalid[0] = 10_001
    scale = Geom::Transformation.new(invalid)
    scale.define_singleton_method(:*) { |_other| self }
    Geom::Transformation.stub(:scaling, scale) do
      assert_raises(Preview::PreviewError) { @preview.resize(800, nil, nil) }
    end
    assert_equal [:abort], @model.operations.last
    assert_same original, candidate.transformation
  end

  def test_accept_undo_redo_updates_status_without_reclaiming_the_group
    @preview.stage(Recipe.demo)
    group = candidate
    @preview.accept
    group.set_attribute(Preview::DICTIONARY, 'role', 'preview')
    assert_equal 'invalidated', @preview.info['state']
    refute @preview.info['can_accept']
    assert_nil @preview.current_recipe
    group.set_attribute(Preview::DICTIONARY, 'role', 'accepted')
    assert_equal 'accepted', @preview.info['state']
    reopened = Preview.new(@model)
    assert_equal 'idle', reopened.info['state']
    reopened.stage(Recipe.demo)
    reopened.cancel
    assert_equal [group], @model.entities.to_a
  end

  def test_plain_slots_reuse_only_unchanged_swatches_in_the_same_session
    @preview = Preview.new(@model)
    recipe = Recipe.demo
    recipe['parts'] = 2.times.map do |i|
      { 'id' => "leg_#{i}", 'name' => "Leg #{i}", 'kind' => 'mesh',
        'position' => [100 * i, 0, 0], 'vertices' => [[0, 0, 0], [50, 0, 0], [50, 50, 0]],
        'faces' => [[0, 1, 2]], 'material_group' => "slot #{i}",
        'color' => [100, 120, 130], 'opacity' => 0.5 }
    end
    @preview.stage(recipe)
    original, other = @model.materials.list
    refute_same original, other
    @preview.stage(recipe)
    assert_equal [candidate], @model.entities.to_a
    assert_equal 2, @model.materials.list.size
    original.alpha = 0.3
    @preview.stage(recipe)
    replacement = candidate.entities.first.entities.last_material
    refute_same original, replacement
    assert_equal 0.3, original.alpha
    assert_same other, candidate.entities.to_a.last.entities.last_material
    @preview.accept
    @preview.stage(recipe)
    refute_same replacement, candidate.entities.first.entities.last_material
  end

  def test_document_and_edit_context_guards_preserve_candidate
    original = @preview.stage(Recipe.demo)
    count = @model.operations.length
    Sketchup.active_model = PreviewFakeModel.new
    assert_raises(Preview::PreviewError) { @preview.stage(Recipe.demo) }
    assert_equal('unavailable', @preview.info['state'])
    Sketchup.active_model = @model
    assert_equal(original['root_pid'], @preview.info['root_pid'])
    @model.active_path = [Object.new]
    refute(@preview.info['can_accept'])
    assert_raises(Preview::PreviewError) { @preview.accept }
    assert_raises(Preview::PreviewError) { @preview.cancel }
    assert_equal(count, @model.operations.length)
    @model.active_path = nil
    assert(@preview.info['can_accept'])
  end

  def test_accept_then_generate_or_cancel_does_not_modify_accepted_furniture
    @preview.stage(Recipe.demo)
    accepted_group = candidate
    result = @preview.accept
    assert_equal('accepted', result['state'])
    refute(result['can_accept'])
    assert_equal('accepted', accepted_group.get_attribute(Preview::DICTIONARY, 'role'))
    @preview.stage(Recipe.demo)
    temporary = candidate
    refute_equal(accepted_group.persistent_id, temporary.persistent_id)
    assert(accepted_group.valid?)
    @preview.cancel
    refute(temporary.valid?)
    assert(accepted_group.valid?)
    assert_equal('cancelled', @preview.info['state'])
  end

  def test_discard_does_not_delete_other_geometry_or_a_user_copied_group
    external = @model.entities.add_group
    @preview.stage(Recipe.demo)
    original = candidate
    copied = @model.entities.add_group
    copied.attributes.replace(original.attributes)
    @preview.cancel
    refute(original.valid?)
    assert(external.valid?)
    assert(copied.valid?, 'A manual copy has a different persistent ID and is not owned by this session')
  end

  def test_undo_invalidated_handle_fails_closed
    @preview.stage(Recipe.demo)
    original = candidate
    original.erase! # Simulates the handle disappearing after Undo or deletion.
    assert_equal('invalidated', @preview.info['state'])
    refute(@preview.info['can_accept'])
    assert_raises(Preview::PreviewError) { @preview.accept }
    assert_equal('cancelled', @preview.cancel['state'])
  end

  def test_undo_and_redo_of_replacement_follow_only_original_candidate_ids
    first = @preview.stage(Recipe.demo)
    earlier = candidate
    second = @preview.stage(Recipe.demo.merge('name' => '第二版'))
    later = candidate
    copied = @model.entities.add_group
    copied.attributes.replace(earlier.attributes)
    later.valid_flag = false
    earlier.valid_flag = true
    assert_equal first['root_pid'], @preview.info['root_pid']
    assert_equal first['recipe'], @preview.current_recipe
    earlier.valid_flag = false
    later.valid_flag = true
    assert_equal second['root_pid'], @preview.info['root_pid']
    assert_equal '第二版', @preview.current_recipe['name']
    @preview.cancel
    assert copied.valid?
    earlier.valid_flag = true
    assert_nil @preview.current_recipe
  end

  def test_canvas_snapshot_includes_recipe_and_converts_root_translation_to_mm
    snapshot = @preview.stage(Recipe.demo)
    assert_equal Recipe.demo, snapshot['recipe']
    assert_equal Autosad::FurnitureStudio::WorkspaceStore::IDENTITY, snapshot['root_transform']
    matrix = Autosad::FurnitureStudio::WorkspaceStore::IDENTITY.dup
    matrix[0] = 2
    matrix[12] = 1.5
    matrix[13] = -2.0
    matrix[14] = 3.0
    candidate.transformation = Geom::Transformation.new(matrix)
    transformed = @preview.info['root_transform']
    assert_equal 2.0, transformed[0]
    assert_in_delta 38.1, transformed[12], 0.0001
    assert_in_delta(-50.8, transformed[13], 0.0001)
    assert_in_delta 76.2, transformed[14], 0.0001
  end

  def test_restoring_transformed_candidate_uses_native_inches
    matrix = Autosad::FurnitureStudio::WorkspaceStore::IDENTITY.dup
    matrix[0] = 1.5
    matrix[12] = 254.0
    result = @preview.stage(Recipe.demo, root_transform: matrix)
    assert_in_delta 10.0, candidate.transformation.to_a[12], 0.0001
    assert_equal matrix, result['root_transform']
    operation_count = @model.operations.length
    collapsed = matrix.dup
    collapsed[0] = 0
    assert_raises(Autosad::FurnitureStudio::WorkspaceStore::WorkspaceError) { @preview.stage(Recipe.demo, root_transform: collapsed) }
    assert_equal operation_count, @model.operations.length
    assert_equal result['root_pid'], @preview.info['root_pid']
  end

  def test_accept_event_retains_authored_geometry_snapshot
    @preview.stage(Recipe.demo)
    snapshot = @preview.accept
    assert_equal 'accepted', snapshot['state']
    assert_equal Recipe.demo, snapshot['recipe']
    refute snapshot['can_accept']
    assert_nil @preview.info['recipe']
    assert_nil @preview.info['root_transform']
  end

  def test_recipe_readback_comes_from_current_candidate
    @preview.stage(Recipe.demo)
    different = Recipe.demo
    different['name'] = 'Restored earlier candidate'
    candidate.set_attribute(Preview::DICTIONARY, 'recipe_json', JSON.generate(different))
    assert_equal 'Restored earlier candidate', @preview.info.dig('recipe', 'name')
    assert_equal different, @preview.current_recipe
  end

  def test_readback_cannot_mutate_verified_data_or_accept_corrupt_attributes
    first = @preview.stage(Recipe.demo)
    first['recipe']['parts'].clear
    assert_equal Recipe.demo, @preview.current_recipe
    group = candidate
    group.set_attribute(Preview::DICTIONARY, 'recipe_json', JSON.generate(Recipe.demo.merge('parts'=>[])))
    assert_raises(Preview::PreviewError) { @preview.accept }
    assert_equal 'preview', group.get_attribute(Preview::DICTIONARY,'role')
    group.set_attribute(Preview::DICTIONARY, 'recipe_json', JSON.generate(Recipe.demo))
    assert @preview.info['can_accept']
  end

  def test_failed_commit_cannot_retire_an_owned_preview
    first = @preview.stage(Recipe.demo)
    @model.define_singleton_method(:commit_operation) { false }
    assert_raises(Preview::PreviewError) { @preview.accept }
    assert_equal [:abort], @model.operations.last
    assert_equal first['root_pid'], @preview.info['root_pid']
    assert @preview.info['can_accept']
  end

  def test_measured_dimensions_map_sketchup_y_height_to_ui_depth
    dimensions = @preview.stage(Recipe.demo)['dimensions_mm']
    assert_equal({ 'width' => 50.8, 'depth' => 76.2, 'height' => 101.6 }, dimensions)
  end

  def test_build_part_applies_uvs_shared_material_group_and_pbr_textures
    require 'tmpdir'
    Dir.mktmpdir do |dir|
      base_png = File.join(dir, 'base.png')
      normal_png = File.join(dir, 'normal.png')
      File.binwrite(base_png, "\x89PNG\r\n\x1A\n".b)
      File.binwrite(normal_png, "\x89PNG\r\n\x1A\n".b)

      real_preview = Preview.new(@model)
      recipe_data = {
        'version' => 1,
        'unit' => 'mm',
        'name' => 'Segmented Chair',
        'parts' => [
          {
            'id' => 'leg_1', 'name' => '前左腳', 'kind' => 'mesh',
            'material_group' => '材質 01 · 木架',
            'position' => [0, 0, 100], 'color' => [120, 90, 60],
            'vertices' => [[0, 0, 0], [50, 0, 0], [50, 50, 0]],
            'faces' => [[0, 1, 2]],
            'uvs' => [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0]]
          },
          {
            'id' => 'leg_2', 'name' => '前右腳', 'kind' => 'mesh',
            'material_group' => '材質 01 · 木架',
            'position' => [200, 0, 100], 'color' => [122, 92, 61],
            'vertices' => [[0, 0, 0], [50, 0, 0], [50, 50, 0]],
            'faces' => [[0, 1, 2]],
            'uvs' => [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0]]
          },
          {
            'id' => 'seat', 'name' => '座墊', 'kind' => 'mesh',
            'material_group' => '材質 02 · 布藝',
            'position' => [100, 0, 450], 'color' => [70, 95, 78],
            'vertices' => [[0, 0, 0], [200, 0, 0], [200, 200, 0]],
            'faces' => [[0, 1, 2]],
            'uvs' => [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0]],
            'pbr_textures' => { 'base_color' => base_png, 'normal' => normal_png }
          }
        ]
      }
      real_preview.stage(recipe_data)
      root = @model.find_entity_by_persistent_id(real_preview.info['root_pid'].to_i)
      subgroups = root.entities.grep(Sketchup::Group)
      assert_equal(3, subgroups.length)
      assert_equal(2, @model.materials.list.length, 'Two legs in same material_group must share one SketchUp material')
      assert_same(subgroups[0].entities.last_material, subgroups[1].entities.last_material)
      refute_same(subgroups[0].entities.last_material, subgroups[2].entities.last_material)

      # Verify UVs were applied
      mesh0 = subgroups[0].entities.last_mesh
      assert_equal(3, mesh0.uvs_front.size)
      assert_in_delta(1.0, mesh0.uvs_front[3].y, 1e-9)

      # Verify PBR texture binding on seat material
      seat_mat = subgroups[2].entities.last_material
      assert_equal(Sketchup::Material::WORKFLOW_PBR_METALLIC_ROUGHNESS, seat_mat.workflow)
      assert_equal(base_png, seat_mat.texture)
      assert_equal(normal_png, seat_mat.normal_texture)
      assert(seat_mat.normal_enabled)

      # Reusing a slot label in a new version must not retain the old swatch.
      original = subgroups[0].entities.last_material
      recipe_data['parts'].first['color'] = [32, 45, 67]
      real_preview.stage(recipe_data)
      updated = @model.find_entity_by_persistent_id(real_preview.info['root_pid'].to_i)
      legs = updated.entities.grep(Sketchup::Group).first(2)
      assert_same legs.first.entities.last_material, legs.last.entities.last_material
      assert_equal [32, 45, 67], legs.first.entities.last_material.color.to_a
      assert_equal [120, 90, 60], original.color.to_a
    end
  end

  def test_cord_finishes_use_the_shipped_tile_at_its_physical_size
    texture = Struct.new(:path, :size)
    material = Class.new(Sketchup::Material) do
      define_method(:texture=) { |path| @tile = texture.new(path, nil) }
      define_method(:texture) { @tile }
    end
    had_mm = 1.respond_to?(:mm)
    Numeric.class_eval { def mm; self / 25.4; end } unless had_mm
    @model.materials.define_singleton_method(:add) { |name| material.new(name) }
    preview = Preview.new(@model)
    preview.instance_variable_set(:@slot_materials, {})
    { 'cord_charcoal' => [8, 8], 'cord_natural' => [8, 8], 'charcoal' => [226, 226], 'birch_bent' => [780, 205] }.each do |finish, size|
      made = preview.send(:material_for, { 'finish' => finish, 'material_group' => finish })
      assert_equal (finish.start_with?('cord_') ? finish : finish.split('_').first) + '.png', File.basename(made.texture.path)
      assert File.file?(made.texture.path), finish
      size.zip(made.texture.size).each { |mm, inches| assert_in_delta mm / 25.4, inches, 1e-9 }
    end
  ensure
    Numeric.send(:remove_method, :mm) unless had_mm
  end
end
