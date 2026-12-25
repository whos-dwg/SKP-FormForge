# frozen_string_literal: true
require 'minitest/autorun'
require_relative '../extension/autosad_furniture_studio/prompt'

class PartLimitTest < Minitest::Test
  Recipe = Autosad::FurnitureStudio::Recipe
  Limit = Autosad::FurnitureStudio::PartLimit
  Prompt = Autosad::FurnitureStudio::FurniturePrompt
  Profiles = Autosad::FurnitureStudio::Profiles
  WOOD = [160, 120, 80].freeze
  STEEL = [90, 90, 90].freeze

  def box(id, name, size, position, color = WOOD, extra = {})
    { 'id' => id, 'name' => name, 'kind' => 'box', 'size' => size, 'position' => position, 'color' => color }.merge(extra)
  end

  def raw(parts)
    { 'version' => 1, 'unit' => 'mm', 'name' => '試件', 'parts' => parts }
  end

  def decode(parts, &block)
    message, recipe, note = Prompt.decode(JSON.generate('message' => '完成', 'recipe_json' => JSON.generate(raw(parts))), &block)
    assert_equal '完成', message
    [Recipe.validate(recipe), note]
  end

  # Every triangle in world space with its colour and opacity, regardless of part.
  def surface(recipe)
    recipe['parts'].flat_map do |part|
      points, faces = Recipe.oriented_mesh_for(part)
      points = points.map { |p| 3.times.map { |i| (p[i] + part['position'][i]).round(4) + 0.0 } }
      faces.map { |f| [part['color'], part['opacity'], points.values_at(*f)] }
    end.sort_by(&:inspect)
  end

  def original(parts)
    expanded = Profiles.expand(raw(parts), limit: Limit::DRAFT_PARTS)['parts']
    { 'parts' => expanded.each_with_index.map { |p, i| Recipe.validate_part(p, i) } }
  end

  def slatted
    [box('top', '頂板', [2000, 400, 20], [0, 0, 890]), box('base', '底板', [2000, 400, 20], [0, 0, 10]),
     box('slat', '格柵', [8, 20, 860], [-950, -190, 450], WOOD, 'linear_count' => 120, 'step' => [16, 0, 0], 'rotation' => [0, 0, 5]),
     { 'id' => 'foot', 'name' => '腳', 'kind' => 'cylinder', 'radius' => 20, 'height' => 40, 'segments' => 16,
       'position' => [800, 150, -20], 'color' => STEEL, 'radial_count' => 4 }]
  end

  def test_repeated_slats_are_joined_in_equal_runs_without_moving_anything
    recipe, note = decode(slatted)
    names = recipe['parts'].map { |p| p['name'] }
    assert_equal 66, names.length
    assert_equal %w[頂板 底板], names.first(2)
    assert_equal '格柵 第 1–2 件', names[2]
    assert_equal '格柵 第 119–120 件', names[61]
    assert_equal ['腳', '腳 2', '腳 3', '腳 4'], names.last(4)
    assert_equal surface(original(slatted)), surface(recipe)
    assert_includes note, '126 個零件'
    assert_includes note, '共 66 件'
    assert_includes note, '格柵：120 件合為 60 件'
    refute_includes note, '腳：'
  end

  def test_exactly_ninety_six_parts_are_left_alone
    parts = [box('slat', '格柵', [8, 20, 860], [0, 0, 430], WOOD, 'linear_count' => 96, 'step' => [16, 0, 0])]
    source = nil
    recipe, note = decode(parts) { |value| source = value }
    assert_nil note
    assert_equal 96, recipe['parts'].length
    assert_equal parts, source['parts']
    decode([parts.first.merge('linear_count' => 97)]) { flunk 'a joined model must not keep the compact source' }
  end

  def test_different_parts_join_small_neighbours_of_the_same_look_only
    # Unique sizes: no repeats to use. Two clusters of small pieces, wood and steel, plus glass.
    small = 100.times.map do |i|
      far = i.even? ? 0 : 3000
      box("p#{i}", "配件#{('A'.ord + i % 26).chr}#{i}號", [5 + i * 0.5, 6, 7], [far + i * 9, 0, 4], i % 4 < 2 ? WOOD : STEEL)
    end
    parts = [box('seat', '座板', [4000, 900, 30], [1500, 0, 400])] + small +
            [box('glass', '玻璃', [50, 50, 5], [0, 40, 4], WOOD, 'opacity' => 0.3)]
    recipe, note = decode(parts)
    assert_equal 96, recipe['parts'].length
    assert_equal surface(original(parts)), surface(recipe)
    kept = recipe['parts'].map { |p| p['id'] }
    assert_includes kept, 'glass'
    seat = recipe['parts'].find { |p| p['id'] == 'seat' }
    assert_equal ['座板', 'box'], seat.values_at('name', 'kind')
    recipe['parts'].select { |p| p['kind'] == 'mesh' }.each do |p|
      width = p['vertices'].map(&:first).minmax
      assert_operator width[1] - width[0], :<, 400, p['name']
    end
    assert_includes note, '合為 1 件'
  end

  def test_grain_and_textured_parts_keep_their_mapping
    tri = { 'kind' => 'mesh', 'vertices' => [[0, 0, 0], [9, 0, 0], [0, 9, 0]], 'faces' => [[0, 1, 2]], 'material_group' => '木', 'color' => WOOD }
    grain = 90.times.map { |i| tri.merge('id' => "g#{i}", 'name' => '木條', 'position' => [i * 10, 0, 0], 'uvs' => [[0, 0], [1, 0], [0, 1]], 'finish' => 'birch_straight') }
    plain = 10.times.map { |i| tri.merge('id' => "t#{i}", 'name' => '貼圖件', 'position' => [i * 10, 50, 0], 'uvs' => [[0, 0], [1, 0], [0, i]]) }
    recipe, = Limit.fit(raw(grain + plain))
    clean = Recipe.validate(recipe)
    assert_operator clean['parts'].length, :<=, 96
    assert_equal 90, clean['parts'].count { |p| p['finish'] }
    joined = clean['parts'].reject { |p| p['finish'] }
    assert_equal 10, joined.sum { |p| p['faces'].length }
    joined.each { |p| assert_equal p['vertices'].length, p['uvs'].length }
    assert_equal (0..9).to_a, joined.flat_map { |p| p['uvs'].each_slice(3).map { |t| t[2][1].to_i } }.sort
  end

  def test_replies_that_joining_cannot_rescue_are_still_refused
    over = [box('slat', '格柵', [8, 20, 860], [0, 0, 430], WOOD, 'linear_count' => 480, 'step' => [16, 0, 0]),
            box('peg', '木釘', [5, 5, 5], [0, 90, 3], WOOD, 'linear_count' => 21, 'step' => [16, 0, 0])]
    assert_raises(Recipe::ValidationError) { decode(over) }
    colours = 97.times.map { |i| box("c#{i}", "色#{i}", [5, 5, 5], [i * 9, 0, 3], [i, 0, 0]) }
    assert_match(/仍有 97 件/, assert_raises(Recipe::ValidationError) { decode(colours) }.message)
    dense = 120.times.map { |i| { 'id' => "b#{i}", 'name' => '球', 'kind' => 'ellipsoid', 'size' => [9, 9, 9], 'segments' => 48, 'position' => [i * 9, 0, 0] } }
    assert_match(/60,000 個頂點/, assert_raises(Recipe::ValidationError) { decode(dense) }.message)
    twins = 97.times.map { |i| box('same', "件#{i}", [5, 5, 5], [i * 9, 0, 3]) }
    assert_raises(Recipe::ValidationError) { decode(twins) }
  end

  def test_the_largest_accepted_reply_is_joined_quickly
    parts = 500.times.map { |i| box("p#{i}", "件#{i}號", [3 + i * 0.1, 5, 5], [(i * 37) % 900, (i * 91) % 700, 3 + i], i.odd? ? WOOD : STEEL) }
    start = Process.clock_gettime(Process::CLOCK_MONOTONIC)
    recipe, note = decode(parts)
    assert_operator Process.clock_gettime(Process::CLOCK_MONOTONIC) - start, :<, 10
    assert_equal 96, recipe['parts'].length
    assert_operator note.length, :<, 1500
    assert_equal surface(original(parts)), surface(recipe)
  end
end
