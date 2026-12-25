# frozen_string_literal: true

require 'minitest/autorun'
require_relative '../extension/autosad_furniture_studio/recipe'

class RecipeTest < Minitest::Test
  Recipe = Autosad::FurnitureStudio::Recipe

  def recipe(part = nil)
    { 'version' => 1, 'unit' => 'mm', 'name' => 'Test', 'parts' => [part || {
      'id' => 'top', 'kind' => 'box', 'size' => [600, 400, 30]
    }] }
  end

  def assert_rejected(value, pattern = nil)
    error = assert_raises(Recipe::ValidationError) { Recipe.validate(value) }
    assert_match(pattern, error.message) if pattern
  end

  def test_demo_is_normalized_without_modifying_callers
    demo = Recipe.demo
    assert_equal(6, demo['parts'].length)
    assert_equal(demo, Recipe.validate(demo))
    assert_equal([0.0, 0.0, 0.0], demo['parts'][0]['rotation'])
    input = recipe
    clean = Recipe.validate(input)
    clean['parts'][0]['size'][0] = 800
    assert_equal(600, input['parts'][0]['size'][0])
  end

  def test_rotated_cushion_matches_canvas_vertices_instead_of_enclosing_box_corners
    part = Recipe.validate(recipe('id'=>'back','kind'=>'rounded_box','size'=>[594,116,438],
                                  'radius'=>44,'segments'=>16,'rotation'=>[-17,0,0],
                                  'position'=>[0,210,576]))['parts'].first
    vertices, faces = Recipe.oriented_mesh_for(part)
    assert_equal 972, faces.size
    assert_in_delta 791.387684, vertices.map(&:last).max + 576, 0.000001
    assert_in_delta 318.494462, vertices.map { |v| v[1] }.max + 210, 0.000001
    assert_equal [-17,0,0], part['rotation']
  end

  def test_local_mesh_rotation_order_xyz_excludes_group_translation
    part = Recipe.validate(recipe('id'=>'brace','kind'=>'mesh','rotation'=>[90,90,90],
                                  'position'=>[44,33,22],'faces'=>[[0,1,2]],
                                  'vertices'=>[[1,2,3],[-1,-2,-3],[1,-2,3]]))['parts'].first
    original = Marshal.load(Marshal.dump(part))
    points, triangles = Recipe.oriented_mesh_for(part)
    [3,2,-1].zip(points.first).each { |expected, got| assert_in_delta expected, got, 1e-9 }
    assert_equal [[0,1,2]], triangles
    assert_equal original, part
  end

  def test_strict_schema_and_numbers
    value = recipe
    value['ruby'] = 'do not execute'
    assert_rejected(value, /unsupported keys/)
    [Float::NAN, Float::INFINITY, -1, 0, '600', 100_000].each do |invalid|
      value = recipe
      value['parts'][0]['size'][0] = invalid
      assert_rejected(value, /finite number/)
    end
    value = recipe
    value['parts'][0]['color'] = [255, 2.5, 0]
    assert_rejected(value, /integers/)
    value = recipe
    value['parts'][0]['radius'] = 20
    assert_rejected(value, /unsupported keys/)
  end

  def test_part_identity_and_count_limits
    value = recipe
    value['parts'] << value['parts'][0].dup
    assert_rejected(value, /duplicate part id/)
    value = recipe
    value['parts'] = Array.new(97) { value['parts'][0] }
    assert_rejected(value, /1..96/)
    value = recipe
    value['parts'][0]['id'] = '../escape'
    assert_rejected(value, /stable/)
  end

  def test_segment_and_radius_limits
    value = recipe('id' => 'round', 'kind' => 'rounded_box', 'size' => [10, 20, 30], 'radius' => 6)
    assert_rejected(value, /radius/)
    [7, 65, 16.5].each do |segments|
      value = recipe('id' => 'round', 'kind' => 'cylinder', 'radius' => 20, 'height' => 100, 'segments' => segments)
      assert_rejected(value, /segments/)
    end
  end

  def test_geometry_budget_blocks_many_high_resolution_objects
    value = recipe
    value['parts'] = 80.times.map do |index|
      { 'id' => "part_#{index}", 'kind' => 'ellipsoid', 'size' => [100, 100, 100], 'segments' => 64 }
    end
    assert_rejected(value, /geometry budget/)
  end

  def test_mesh_indices_recentring_and_quad_triangulation
    part = { 'id' => 'patch', 'kind' => 'mesh',
             'vertices' => [[10, 20, 0], [30, 20, 0], [30, 40, 0], [10, 40, 0]],
             'faces' => [[0, 1, 2, 3]] }
    clean = Recipe.validate(recipe(part))['parts'][0]
    assert_equal([[-10.0, -10.0, 0.0], [10.0, -10.0, 0.0], [10.0, 10.0, 0.0], [-10.0, 10.0, 0.0]], clean['vertices'])
    assert_equal([[0, 1, 2], [0, 2, 3]], clean['faces'])
    assert_equal(clean, Recipe.validate(recipe(clean))['parts'][0])
    part['faces'] = [[0, 1, 4]]
    assert_rejected(recipe(part), /vertex index/)
    part['faces'] = [[0, 1, 1]]
    assert_rejected(recipe(part), /repeats/)
    part['faces'] = [[0, 1, 2], [2, 1, 0]]
    assert_rejected(recipe(part), /duplicates/)
    part['vertices'] = [[0, 0, 0], [1, 0, 0], [2, 0, 0]]
    part['faces'] = [[0, 1, 2]]
    assert_rejected(recipe(part), /zero-area/)
  end

  def test_all_primitives_have_closed_consistently_wound_meshes
    parts = [
      { 'id' => 'box', 'kind' => 'box', 'size' => [120, 90, 35] },
      { 'id' => 'round', 'kind' => 'rounded_box', 'size' => [120, 90, 35], 'radius' => 12, 'segments' => 16 },
      { 'id' => 'capsule', 'kind' => 'rounded_box', 'size' => [20, 20, 60], 'radius' => 10, 'segments' => 8 },
      { 'id' => 'cylinder', 'kind' => 'cylinder', 'radius' => 24, 'height' => 100, 'segments' => 24 },
      { 'id' => 'ellipsoid', 'kind' => 'ellipsoid', 'size' => [120, 90, 35], 'segments' => 24 }
    ]
    parts.each do |part|
      clean = Recipe.validate(recipe(part))['parts'][0]
      vertices, faces = Recipe.mesh_for(clean)
      directed_edges = Hash.new(0)
      volume = 0.0
      faces.each do |face|
        assert_equal(3, face.length, part['id'])
        assert_operator(Recipe.triangle_area_squared(vertices, face), :>, 1.0e-12, part['id'])
        3.times { |index| directed_edges[[face[index], face[(index + 1) % 3]]] += 1 }
        a, b, c = face.map { |index| vertices[index] }
        volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) +
                   a[1] * (b[2] * c[0] - b[0] * c[2]) +
                   a[2] * (b[0] * c[1] - b[1] * c[0])) / 6.0
      end
      directed_edges.each do |(a, b), count|
        assert_equal(1, count, "duplicate edge #{part['id']}")
        assert_equal(1, directed_edges[[b, a]], "open or reversed edge #{part['id']}")
      end
      assert_operator(volume, :>, 0, "inside-out #{part['id']}")
      estimate = Recipe.mesh_budget(clean)
      assert_operator(vertices.length, :<=, estimate[0])
      assert_operator(faces.length, :<=, estimate[1])
    end
  end

  def test_rotations_are_normalized
    value = recipe
    value['parts'][0]['rotation'] = [360, -450, 720]
    assert_equal([0.0, -90.0, 0.0], Recipe.validate(value)['parts'][0]['rotation'])
  end

  def test_segment_normalization_preserves_center_and_requested_size
    value = recipe('id' => 'curve', 'kind' => 'ellipsoid', 'size' => [120, 90, 35], 'segments' => 9)
    part = Recipe.validate(value)['parts'][0]
    assert_equal(12, part['segments'])
    vertices, = Recipe.mesh_for(part)
    3.times do |axis|
      extent = vertices.map { |point| point[axis] }
      assert_in_delta(-part['size'][axis] / 2.0, extent.min, 1.0e-10)
      assert_in_delta(part['size'][axis] / 2.0, extent.max, 1.0e-10)
    end
  end

  def test_mesh_uvs_material_group_and_pbr_textures_validation
    part = {
      'id' => 'cushion',
      'kind' => 'mesh',
      'material_group' => '材質 01 · 布藝',
      'vertices' => [[0, 0, 0], [100, 0, 0], [100, 100, 0]],
      'faces' => [[0, 1, 2]],
      'uvs' => [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0]],
      'pbr_textures' => {
        'base_color' => 'C:/temp/base.png',
        'normal' => 'C:/temp/normal.jpg'
      }
    }
    clean = Recipe.validate(recipe(part))['parts'][0]
    assert_equal('材質 01 · 布藝', clean['material_group'])
    assert_equal([[0.0, 0.0], [1.0, 0.0], [1.0, 1.0]], clean['uvs'])
    assert_equal({ 'base_color' => 'C:/temp/base.png', 'normal' => 'C:/temp/normal.jpg' }, clean['pbr_textures'])

    bad_uv = part.merge('uvs' => [[0.0, 0.0]])
    assert_rejected(recipe(bad_uv), /uvs must match vertices length/)

    bad_tex = part.merge('pbr_textures' => { 'base_color' => 'C:/temp/evil.exe' })
    assert_rejected(recipe(bad_tex), /valid image path/)

    bad_channel = part.merge('pbr_textures' => { 'unknown' => 'C:/temp/a.png' })
    assert_rejected(recipe(bad_channel), /unsupported keys/)

    bad_group = part.merge('material_group' => 'x' * 65)
    assert_rejected(recipe(bad_group), /material_group/)
  end
end
