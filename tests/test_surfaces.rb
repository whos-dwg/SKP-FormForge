# frozen_string_literal: true

require 'minitest/autorun'
require_relative '../extension/autosad_furniture_studio/surfaces'

class SurfaceTest < Minitest::Test
  Recipe = Autosad::FurnitureStudio::Recipe
  Surfaces = Autosad::FurnitureStudio::Surfaces

  def source
    { 'id' => 'tapered-leg', 'kind' => 'loft', 'name' => '偏心錐形桌腳',
      'position' => [140, -52, 65], 'rotation' => [0, 0, 25], 'color' => [134, 91, 62], 'opacity' => 0.7,
      'sections' => [[-42, 12, -30, 90, 60], [25, -8, -9, 130, 44],
                     [56, 28, 29, 78, 108], [18, 32, 45, 15, 122]] }
  end

  def loft(part = source)
    Surfaces.loft(part, 'parts[0]')
  end

  def section_from(ring)
    east, north, west, south = (0...4).map { |i| ring[i * (ring.length / 4)] }
    [(east[0] + west[0]) / 2, (north[1] + south[1]) / 2, east[2], east[0] - west[0], north[1] - south[1]]
  end

  def test_defaults_expand_to_a_centered_closed_mesh_with_outward_faces
    input = source
    original = source
    mesh = loft(input)
    assert_equal original, input
    assert_equal (Recipe::COMMON_KEYS + %w[vertices faces]).sort, mesh.keys.sort
    assert_equal 'mesh', mesh['kind']
    rows = (input['sections'].length - 1) * 4 + 1
    assert_equal rows * 24 + 2, mesh['vertices'].size
    assert_equal rows * 48, mesh['faces'].size

    clean = Recipe.validate_part(mesh, 0)
    %w[id name position rotation color opacity].each { |key| assert_equal original[key], clean[key] }
    vertices, faces = Recipe.mesh_for(clean)
    vertices.transpose.each { |axis| assert_in_delta 0, axis.max + axis.min, 1e-9 }

    edges = Hash.new { |hash, edge| hash[edge] = [] }
    volume = faces.sum do |face|
      face.zip(face.rotate).each { |a, b| edges[[a, b].sort] << (a <=> b) }
      a, b, c = vertices.values_at(*face)
      a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) +
        a[2] * (b[0] * c[1] - b[1] * c[0])
    end
    assert edges.values.all? { |directions| directions.sort == [-1, 1] }
    assert_equal 2, vertices.size - edges.size + faces.size
    assert_operator volume, :>, 0
  end

  def test_retains_control_sections_and_keeps_sampled_parameters_within_neighboring_values
    steps = 6
    mesh = loft(source.merge('segments' => 10, 'steps' => steps, 'power' => 0.25))
    vertices = mesh['vertices'][0...-2]
    rows = vertices.each_slice(12).map { |ring| section_from(ring) }
    assert_equal 19, rows.length
    source['sections'].each_cons(2).with_index do |(lower, upper), index|
      assert_equal lower, rows[index * steps]
      (1...steps).each do |step|
        row = rows[index * steps + step]
        assert_in_delta lower[2] + (upper[2] - lower[2]) * step.fdiv(steps), row[2], 1e-10
        row.each_with_index do |value, axis|
          assert value.between?(*[lower[axis], upper[axis]].minmax), "sample #{row.inspect} exceeds axis #{axis}"
        end
      end
    end
    assert_equal source['sections'].last, rows.last
    assert_equal [source['sections'].first.take(3), source['sections'].last.take(3)], mesh['vertices'].last(2)
  end

  def test_superellipse_changes_corner_rounding_and_keeps_dimensions
    sections = [[0, 0, 0, 200, 100], [0, 0, 60, 200, 100]]
    part = source.merge('sections' => sections, 'segments' => 16, 'steps' => 1)
    ellipse, squircle = [1.0, 0.25].map { |power| loft(part.merge('power' => power))['vertices'] }
    [ellipse, squircle].each do |vertices|
      assert_equal 34, vertices.size
      assert_equal sections.first, section_from(vertices.first(16))
    end
    assert_in_delta 100 * Math.cos(Math::PI / 4), ellipse[2][0], 1e-10
    assert_in_delta 100 * Math.cos(Math::PI / 4)**0.25, squircle[2][0], 1e-10
    assert_in_delta 50 * Math.sin(Math::PI / 4)**0.25, squircle[2][1], 1e-10
  end

  def test_uneven_control_spacing_preserves_linear_tapers_and_smooths_changes_of_slope
    sections = [-20, -17, 5, 45].map { |z| [2 * z + 12, z, z, 100 - z, 125 + z / 2.0] }
    rows = loft(source.merge('sections' => sections, 'segments' => 8))['vertices'][0...-2].each_slice(8)
    rows.each do |ring|
      x, y, z, width, depth = section_from(ring)
      assert_in_delta 2 * z + 12, x, 1e-10
      assert_in_delta z, y, 1e-10
      assert_in_delta 100 - z, width, 1e-10
      assert_in_delta 125 + z / 2, depth, 1e-10
    end

    uneven = [[0, 0, 0, 100, 100], [10, 0, 10, 100, 100], [50, 0, 30, 100, 100]]
    mesh = loft(source.merge('sections' => uneven, 'segments' => 8, 'steps' => 16))
    low, knot, high = mesh['vertices'][0...-2].each_slice(8).drop(15).first(3).map { |ring| section_from(ring) }
    left = (knot[0] - low[0]) / (knot[2] - low[2])
    right = (high[0] - knot[0]) / (high[2] - knot[2])
    assert_in_delta 9.0 / 7, left, 0.1
    assert_in_delta 9.0 / 7, right, 0.1
  end

  def test_validation_rejects_invalid_sections_and_settings
    bad_parts = [
      { 'kind' => 'mesh' }, { 'unknown' => true }, { 'sections' => nil }, { 'sections' => [[0, 0, 0, 6, 7]] },
      { 'sections' => Array.new(65) { |i| [0, 0, i, 6, 7] } },
      { 'sections' => [[0, 0, 0, 6], [0, 0, 6, 6, 7]] },
      { 'sections' => [[0, 0, 0, 6, 7], [2, 4, 0, 6, 7]] },
      { 'sections' => [[0, 0, 0, 6, 7], [2, 4, -1, 6, 7]] },
      { 'sections' => [[0, 0, 0, 6, 7], [2, 4, 1, 0, 7]] },
      { 'sections' => [[0, 0, 0, 6, 7], [2, Float::NAN, 5, 7, 9]] },
      { 'power' => Float::INFINITY }, { 'power' => 0.249 }, { 'power' => 1.01 },
      { 'segments' => 7 }, { 'segments' => 65 }, { 'steps' => 1.5 }, { 'steps' => 0 }, { 'steps' => 17 }
    ]
    bad_parts.each do |overrides|
      error = assert_raises(Recipe::ValidationError) { loft(source.merge(overrides)) }
      assert_includes error.message, 'parts[0]'
    end
    almost_equal = [[0, 0, 10_000, 6, 7], [0, 0, 10_000.0.next_float, 6, 7]]
    error = assert_raises(Recipe::ValidationError) { loft(source.merge('sections' => almost_equal)) }
    assert_includes error.message, 'too close'
  end

  def test_budget_is_checked_before_geometry_is_generated
    # Rounding 63 to 64 makes 193 rings exceed both mesh limits.
    too_dense = source.merge('sections' => Array.new(13), 'segments' => 63, 'steps' => 16)
    error = assert_raises(Recipe::ValidationError) { loft(too_dense) }
    assert_includes error.message, 'geometry budget'

    bounded = source.merge('sections' => Array.new(12) { |i| [i, 0, 10 * i, 20, 30] }, 'segments' => 64, 'steps' => 16)
    mesh = loft(bounded)
    assert_equal 177 * 64 + 2, mesh['vertices'].length
    assert_equal 177 * 128, mesh['faces'].length
  end
end
