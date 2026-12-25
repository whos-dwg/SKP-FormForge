# frozen_string_literal: true
require 'minitest/autorun'
require_relative '../extension/autosad_furniture_studio/prompt'

class ProfileTest < Minitest::Test
  Recipe = Autosad::FurnitureStudio::Recipe
  Prompt = Autosad::FurnitureStudio::FurniturePrompt

  def decode(*parts)
    raw = { 'version' => 1, 'unit' => 'mm', 'name' => '試件', 'parts' => parts }
    _, result = Prompt.decode(JSON.generate('message' => '完成', 'recipe_json' => JSON.generate(raw)))
    Recipe.validate(result)
  end

  def lathe
    { 'id' => 'lamp', 'kind' => 'lathe', 'profile' => [[36, 0], [47, 12], [44, 70]], 'segments' => 32 }
  end

  def rail
    { 'id' => 'leg', 'name' => '彎腳', 'kind' => 'rail', 'path' => [[5, 0], [5, 55], [4, 60], [0, 63], [-10, 63]],
      'radius' => 1, 'position' => [150, 0, 32], 'rotation' => [0, 0, 15] }
  end

  def solid(part)
    vertices, faces = Recipe.mesh_for(part)
    edges = Hash.new { |h, k| h[k] = [] }
    volume = 0
    faces.each do |f|
      a, b, c = vertices.values_at(*f)
      volume += a[0] * (b[1] * c[2] - c[1] * b[2]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])
      f.zip(f.rotate).each { |x,y| edges[[x,y].sort] << (x <=> y) }
    end
    assert edges.values.all? { |v| v.sort == [-1,1] }
    assert_operator volume, :>, 0
    vertices.transpose.each { |axis| assert_in_delta 0, axis.max + axis.min, 1e-8 }
  end

  def test_turning_bore_and_flutes
    plain = decode(lathe)['parts'].first
    assert_equal 'mesh', plain['kind']
    solid(plain)
    shape = decode(lathe.merge('bore' => 10, 'flutes' => 40, 'amplitude' => 1.5))['parts'].first
    solid(shape)
    radii = shape['vertices'].first(240).map { |x,y,_| Math.hypot(x,y) }
    assert_equal 40, radii.each_index.count { |i| radii[i] > radii[i-1] && radii[i] > radii[(i+1)%240] }
    assert shape['vertices'].all? { |x, y, _| Math.hypot(x, y) >= 9.999 }
  end

  def test_round_and_rectangular_bent_sections_and_radial_pattern
    solid(decode(rail.reject { |key,_| key == 'radius' }.merge('width' => 10, 'thickness' => 3))['parts'].first)
    parts = decode(rail.merge('radial_count' => 4))['parts']
    solid(parts.first)
    assert_equal %w[leg leg_2 leg_3 leg_4], parts.map { |part| part['id'] }
    assert_in_delta 150, parts[1]['position'][1], 1e-5
    assert_equal [0,0,105], parts[1]['rotation']
    assert_equal [0,0,-165], parts[2]['rotation']
    refute parts.first.key?('radial_count')
    assert_equal 3, decode(Recipe.demo['parts'].first.merge('radial_count' => 3))['parts'].length
  end

  def test_variable_inner_wall_is_closed_and_keeps_clear_of_outer_profile
    wall = lathe.merge('inner_profile'=>[[32,0],[40,11],[38,50],[40,70]],'flutes'=>8,'amplitude'=>2)
    part = decode(wall)['parts'].first
    solid(part)
    assert_equal 7 * 48, part['vertices'].length
    [wall.merge('bore'=>10), wall.merge('inner_profile'=>[[20,1],[32,70]]),
     wall.merge('inner_profile'=>[[20,0],[42,70]]), wall.merge('inner_profile'=>[[10,0],[46,12],[20,70]]),
     wall.merge('inner_profile'=>[[10,0],[25,60],[20,59],[20,70]]),
     wall.merge('profile'=>[[36,0],[15,30],[44,70]])].each do |bad|
      assert_raises(Recipe::ValidationError) { decode(bad) }
    end
  end

  def test_end_lips_cannot_overlap_caps_or_bored_rims
    [[[8,0],[5,0],[5,12]], [[5,0],[5,12],[8,12]]].each do |points|
      [0, 2].each do |hole|
        assert_raises(Recipe::ValidationError) { decode(lathe.merge('profile'=>points,'bore'=>hole)) }
      end
    end
    solid(decode(lathe.merge('profile'=>[[5,0],[8,0],[8,12],[5,12]],'bore'=>2))['parts'].first)
  end

  def test_non_neighboring_rail_segments_cannot_cross_or_touch
    [[[0,0],[100,100],[0,100],[100,0]], [[0,0],[100,0],[100,50],[50,0]]].each do |points|
      err = assert_raises(Recipe::ValidationError) { decode(rail.merge('path'=>points)) }
      assert_includes err.message, '自交'
    end
    solid(decode(rail.merge('path'=>[[0,0],[10,0],[20,0],[30,0]]))['parts'].first)
  end

  def test_blind_recess_both_opening_directions
    top = lathe.merge('inner_profile'=>[[8,29],[12,70]], 'pocket'=>'top')
    bottom = lathe.merge('inner_profile'=>[[9,0],[9,12]], 'pocket'=>'bottom','flutes'=>4,'amplitude'=>1)
    [top,bottom].each do |src|
      model = decode(src)['parts'].first
      solid(model)
      assert_equal 162, model['vertices'].size
    end
    [top.merge('pocket'=>'bottom'),bottom.merge('pocket'=>'side'),lathe.merge('pocket'=>'bottom'),
     top.merge('inner_profile'=>[[8,29],[53,70]])].each do |src|
      assert_raises(Recipe::ValidationError) { decode(src) }
    end
  end

  def test_transparent_linear_parts_keep_identity_and_do_not_bypass_bounds
    raw=rail.merge('linear_count'=>3,'step'=>[12,0,-6],'opacity'=>0.28)
    parts=decode(raw)['parts']
    assert_equal [[150,0,32],[162,0,26],[174,0,20]], parts.map{|p|p['position']}
    assert_equal [0.28]*3, parts.map{|p|p['opacity']}
    assert_equal %w[leg leg_2 leg_3], parts.map{|p|p['id']}
    assert_equal [[0,0,15]]*3,parts.map{|p|p['rotation']}
    [nil,0,0.049,1.01,'1'].each do |bad|
      assert_raises(Recipe::ValidationError){decode(raw.merge('opacity'=>bad))}
    end
    [raw.merge('step'=>[0,0,0]),raw.merge('radial_count'=>2),raw.merge('linear_count'=>501)].each do |bad|
      assert_raises(Recipe::ValidationError){decode(bad)}
    end
  end

  def test_rejects_invalid_or_excessive_shapes
    [lathe.merge('profile' => [[2,1],[2,1]]), lathe.merge('profile' => [[2,1],[2,5],[3,3]]),
     lathe.merge('profile' => [[2,0],[0,5]]), lathe.merge('bore' => 36), lathe.merge('amplitude' => 3),
     lathe.merge('flutes' => 20, 'amplitude' => 38), lathe.merge('segments' => 1_000_000),
     lathe.merge('segments' => 512, 'profile' => Array.new(30) { |i| [5,i] }),
     lathe.merge('radial_count' => 80, 'segments' => 320), rail.merge('path' => [[0,0],[0,2],[0,0]]),
     rail.merge('path' => [[1,1],[1,1]]), rail.merge('radial_count' => 501), rail.merge('unknown' => true),
     rail.merge('width' => 10), rail.merge('radius' => -4)].each do |bad|
      assert_raises(Recipe::ValidationError) { decode(bad) }
    end
    assert_raises(Recipe::ValidationError) { decode(rail.merge('radial_count'=>2), lathe.merge('id'=>'leg_2')) }
    assert_raises(Recipe::ValidationError) { Autosad::FurnitureStudio::Profiles.expand({ 'parts'=>[rail.merge('radial_count'=>96), lathe] }) }
  end
end
