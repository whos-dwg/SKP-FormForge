# frozen_string_literal: true

require 'json'
require 'minitest/autorun'
require_relative '../extension/autosad_furniture_studio/cloud_3d/glb_parser'
require_relative '../extension/autosad_furniture_studio/cloud_3d/mesh_processor'

class MeshProcessorTest < Minitest::Test
  GlbParser = Autosad::FurnitureStudio::Cloud3D::GlbParser
  MeshProcessor = Autosad::FurnitureStudio::Cloud3D::MeshProcessor

  # Helper: axis-aligned box in global coordinates [x0..x1, y0..y1, z0..z1]
  def box_part(x0, x1, y0, y1, z0, z1, name: 'Part', color: [180, 140, 100], opacity: 1.0,
               material_index: nil, material_name: nil, pbr_textures: {}, uvs: nil)
    vertices = [
      [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
      [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]
    ]
    faces = [
      [0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7],
      [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5],
      [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]
    ]
    {
      name: name,
      material_index: material_index,
      material_name: material_name,
      color: color,
      opacity: opacity,
      pbr_textures: pbr_textures,
      vertices: vertices,
      uvs: uvs,
      faces: faces
    }
  end

  def global_bounds(recipe)
    xs = []
    ys = []
    zs = []
    recipe['parts'].each do |part|
      px, py, pz = part['position']
      part['vertices'].each do |vx, vy, vz|
        xs << (vx + px)
        ys << (vy + py)
        zs << (vz + pz)
      end
    end
    {
      min_x: xs.min, max_x: xs.max,
      min_y: ys.min, max_y: ys.max,
      min_z: zs.min, max_z: zs.max
    }
  end

  def test_degenerate_and_duplicate_triangle_removal_and_vertex_compaction
    part = {
      name: 'DirtyMesh',
      color: [160, 120, 80],
      opacity: 1.0,
      pbr_textures: {},
      vertices: [
        [0.0, 0.0, 0.0],   # 0 - used
        [1.0, 0.0, 0.0],   # 1 - used
        [0.0, 1.0, 0.0],   # 2 - used
        [99.0, 99.0, 99.0], # 3 - unused orphan vertex!
        [2.0, 0.0, 0.0],   # 4 - collinear with 0 and 1
        [0.0, 0.0, 1.0]    # 5 - used
      ],
      uvs: [
        [0.0, 0.0], [1.0, 0.0], [0.0, 1.0],
        [0.5, 0.5], [0.2, 0.2], [1.0, 1.0]
      ],
      faces: [
        [0, 1, 2],         # valid
        [2, 1, 0],         # duplicate unordered triple -> drop
        [0, 1, 4],         # collinear / zero-area -> drop
        [0, 0, 1],         # repeated vertex -> drop
        [0, 1, 99],        # invalid index -> drop
        [0, 1, 5]          # valid
      ]
    }
    empty_part = { name: 'Empty', vertices: [[0, 0, 0], [1, 0, 0], [2, 0, 0]], faces: [[0, 1, 2]] }

    result = MeshProcessor.process({ parts: [part, empty_part] }, dimensions: { height: 500 })
    assert_equal 1, result[:recipe]['parts'].length

    clean = result[:recipe]['parts'][0]
    assert_equal 2, clean['faces'].length
    assert_equal 4, clean['vertices'].length # vertices 3 & 4 compacted out!
    assert_equal 4, clean['uvs'].length
    assert_equal false, result[:stats][:had_fallback_uv]
    # Verify UVs were compacted in exact sync with vertices 0, 1, 2, 5
    assert_equal [[0.0, 0.0], [1.0, 0.0], [0.0, 1.0], [1.0, 1.0]], clean['uvs']
  end

  def test_one_axis_uniform_scaling_vs_three_axis_scaling_and_aspect_warning
    # Raw box: W=2.0, D=1.0, H=1.0 (offset far from origin)
    raw = { parts: [box_part(10.0, 12.0, 20.0, 21.0, -5.0, -4.0, name: 'Table')] }

    # 1-axis uniform scaling: height = 790 -> W=1580, D=790, H=790, no warning
    res_1 = MeshProcessor.process(raw, dimensions: { height: 790 })
    assert_in_delta 1580.0, res_1[:stats][:dimensions_mm][:width], 0.01
    assert_in_delta 790.0, res_1[:stats][:dimensions_mm][:depth], 0.01
    assert_in_delta 790.0, res_1[:stats][:dimensions_mm][:height], 0.01
    assert_nil res_1[:stats][:aspect_ratio_warning]
    scales = res_1[:stats][:scale_factors]
    assert_equal 1, scales.uniq.size
    assert_in_delta 1580.0, res_1[:stats][:original_extents].first * scales.first, 0.01

    # 2-axis scaling: width = 1000 (sx=500), height = 800 (sz=800) -> sy = sqrt(500*800) = 632.4555
    res_2 = MeshProcessor.process(raw, dimensions: { width: 1000, height: 800 })
    assert_in_delta 1000.0, res_2[:stats][:dimensions_mm][:width], 0.01
    assert_in_delta Math.sqrt(500.0 * 800.0), res_2[:stats][:dimensions_mm][:depth], 0.1
    assert_in_delta 800.0, res_2[:stats][:dimensions_mm][:height], 0.01
    assert res_2[:stats][:aspect_ratio_warning], 'Expected aspect warning for 1.6x stretch'

    # 3-axis exact scaling with distortion > 1.15 -> exact dimensions + warning
    res_3 = MeshProcessor.process(raw, dimensions: { width: 720, depth: 750, height: 790 })
    assert_in_delta 720.0, res_3[:stats][:dimensions_mm][:width], 0.01
    assert_in_delta 750.0, res_3[:stats][:dimensions_mm][:depth], 0.01
    assert_in_delta 790.0, res_3[:stats][:dimensions_mm][:height], 0.01
    assert res_3[:stats][:aspect_ratio_warning], 'Expected aspect_ratio_warning when max/min > 1.15'

    # No dimensions provided -> max extent = 800 mm uniform
    res_0 = MeshProcessor.process(raw)
    assert_in_delta 800.0, res_0[:stats][:dimensions_mm][:width], 0.01
    assert_in_delta 400.0, res_0[:stats][:dimensions_mm][:depth], 0.01
    assert_in_delta 400.0, res_0[:stats][:dimensions_mm][:height], 0.01
    assert_nil res_0[:stats][:aspect_ratio_warning]
  end

  def test_exact_z_grounding_xy_centering_and_local_recentering
    # Two parts at arbitrary coordinates: legs at Z=[-3..-1], top at Z=[-1..0]
    leg = box_part(10.0, 10.5, 5.0, 5.5, -3.0, -1.0, name: 'Leg')
    top = box_part(10.0, 14.0, 5.0, 7.0, -1.0, 0.0, name: 'Top')

    result = MeshProcessor.process({ parts: [leg, top] }, dimensions: { height: 750 })
    recipe = result[:recipe]

    assert_equal 1, recipe['version']
    assert_equal 'mm', recipe['unit']
    assert_in_delta 0.0, result[:stats][:bottom_mm], 1e-6

    bounds = global_bounds(recipe)
    assert_in_delta 0.0, bounds[:min_z], 1e-6
    assert_in_delta 750.0, bounds[:max_z], 1e-4
    assert_in_delta 0.0, (bounds[:min_x] + bounds[:max_x]) / 2.0, 1e-6
    assert_in_delta 0.0, (bounds[:min_y] + bounds[:max_y]) / 2.0, 1e-6

    # Each part's local vertices must be centered at [0, 0, 0]
    recipe['parts'].each do |part|
      3.times do |axis|
        coords = part['vertices'].map { |v| v[axis] }
        center = (coords.min + coords.max) / 2.0
        assert_in_delta 0.0, center, 1e-6, "part #{part['id']} axis #{axis} not locally centered"
      end
      assert_equal [0.0, 0.0, 0.0], part['rotation']
    end
  end

  def test_fallback_box_projection_uv_generation
    # Single flat horizontal quad on Z=0 (dominant normal = Z -> XY / 500.0)
    raw = {
      parts: [{
        name: 'TopPanel',
        color: [200, 180, 150],
        vertices: [
          [0.0, 0.0, 0.0],
          [1.0, 0.0, 0.0],
          [1.0, 0.5, 0.0],
          [0.0, 0.5, 0.0]
        ],
        faces: [[0, 1, 2], [0, 2, 3]],
        uvs: nil
      }]
    }

    result = MeshProcessor.process(raw, dimensions: { width: 1000 })
    assert_equal true, result[:stats][:had_fallback_uv]

    part = result[:recipe]['parts'][0]
    assert_equal part['vertices'].length, part['uvs'].length
    part['uvs'].each do |u, v|
      assert u.finite? && v.finite?
    end

    # Width is 1000mm (-500..+500) -> U spans -1.0..+1.0 (delta = 2.0 tiles of 500mm)
    us = part['uvs'].map(&:first)
    vs = part['uvs'].map(&:last)
    assert_in_delta 2.0, us.max - us.min, 1e-6
    assert_in_delta 1.0, vs.max - vs.min, 1e-6
  end

  def test_material_clustering_keeps_independent_parts_with_shared_slots
    # 4 legs with slightly varying brown RGB (within threshold 32) + 1 green cushion
    parts = [
      box_part(0.0, 0.05, 0.0, 0.05, 0.0, 0.4, name: 'Leg FL', color: [140, 95, 60], material_name: 'material_0'),
      box_part(0.5, 0.55, 0.0, 0.05, 0.0, 0.4, name: 'Leg FR', color: [145, 98, 64], material_name: 'material_1'),
      box_part(0.0, 0.05, 0.5, 0.55, 0.0, 0.4, name: 'Leg BL', color: [136, 92, 58], material_name: 'default'),
      box_part(0.5, 0.55, 0.5, 0.55, 0.0, 0.4, name: 'Leg BR', color: [142, 96, 62], material_name: nil),
      box_part(0.0, 0.55, 0.0, 0.55, 0.4, 0.5, name: 'Cushion', color: [62, 138, 86], material_name: 'material_2')
    ]

    result = MeshProcessor.process({ parts: parts }, dimensions: { height: 790 })
    recipe_parts = result[:recipe]['parts']

    # All 5 parts remain independent!
    assert_equal 5, recipe_parts.length
    assert_equal 5, result[:stats][:part_count]
    assert_equal %w[part_01 part_02 part_03 part_04 part_05], recipe_parts.map { |p| p['id'] }

    # Only 2 shared material groups
    assert_equal 2, result[:stats][:material_group_count]
    assert_equal 2, result[:material_groups].length

    # 4 legs share '材質 01', cushion has '材質 02'
    4.times do |i|
      assert_equal '材質 01', recipe_parts[i]['material_group']
    end
    assert_equal '材質 02', recipe_parts[4]['material_group']

    assert_equal '材質 01', result[:material_groups][0][:name]
    assert_equal 4, result[:material_groups][0][:part_count]
    assert_equal %w[part_01 part_02 part_03 part_04], result[:material_groups][0][:part_ids]

    assert_equal '材質 02', result[:material_groups][1][:name]
    assert_equal 1, result[:material_groups][1][:part_count]
    assert_equal %w[part_05], result[:material_groups][1][:part_ids]
  end

  def test_include_pbr_textures_false_vs_true
    parts = [
      box_part(0.0, 0.5, 0.0, 0.5, 0.0, 0.5,
               name: 'WoodPart',
               color: [255, 255, 255],
               material_index: 0,
               material_name: '胡桃木',
               pbr_textures: { 'base_color' => '/tmp/wood.png', 'roughness' => '/tmp/wood_mr.png' }),
      box_part(0.6, 1.1, 0.0, 0.5, 0.0, 0.5,
               name: 'FabricPart',
               color: [255, 255, 255],
               material_index: 1,
               material_name: '亞麻布',
               pbr_textures: { 'base_color' => '/tmp/fabric.png' })
    ]

    # When include_pbr_textures is false: omit 'pbr_textures' completely; similar white RGB merges into 1 slot
    res_no_tex = MeshProcessor.process({ parts: parts }, include_pbr_textures: false)
    res_no_tex[:recipe]['parts'].each do |p|
      refute p.key?('pbr_textures'), 'pbr_textures must be omitted when include_pbr_textures is false'
    end
    assert_equal 1, res_no_tex[:stats][:material_group_count]
    assert_includes res_no_tex[:recipe]['parts'][0]['material_group'], '材質 01'
    assert_includes res_no_tex[:recipe]['parts'][0]['material_group'], '胡桃木'

    # When include_pbr_textures is true: distinct texture files stay in separate material slots & attach pbr_textures
    res_with_tex = MeshProcessor.process({ parts: parts }, include_pbr_textures: true)
    assert_equal 2, res_with_tex[:stats][:material_group_count]
    assert_equal '/tmp/wood.png', res_with_tex[:recipe]['parts'][0]['pbr_textures']['base_color']
    assert_equal '/tmp/fabric.png', res_with_tex[:recipe]['parts'][1]['pbr_textures']['base_color']
    assert_equal true, res_with_tex[:material_groups][0][:has_textures]
  end

  def test_excess_parts_over_96_are_merged_by_material_group
    parts = 105.times.map do |i|
      color = i.even? ? [160, 120, 80] : [80, 120, 160]
      box_part(i * 0.1, i * 0.1 + 0.05, 0.0, 0.05, 0.0, 0.05, name: "Piece #{i + 1}", color: color)
    end

    result = MeshProcessor.process({ parts: parts }, dimensions: { height: 500 })
    assert_equal 96, result[:recipe]['parts'].length
    assert_equal 96, result[:stats][:part_count]
    assert_equal 2, result[:stats][:material_group_count]
    # Total triangle count preserved (105 boxes * 12 triangles = 1260)
    assert_equal 105 * 12, result[:stats][:total_triangles]
  end

  def test_end_to_end_glb_parser_into_mesh_processor
    # Build a simple valid GLB cube with Y-up coordinates
    positions = [
      -0.5, 0.0, -0.5,  0.5, 0.0, -0.5,  0.5, 0.0, 0.5,  -0.5, 0.0, 0.5,
      -0.5, 1.0, -0.5,  0.5, 1.0, -0.5,  0.5, 1.0, 0.5,  -0.5, 1.0, 0.5
    ].pack('e*')
    indices = [
      0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6,
      0, 4, 5, 0, 5, 1, 1, 5, 6, 1, 6, 2,
      2, 6, 7, 2, 7, 3, 3, 7, 4, 3, 4, 0
    ].pack('S<*')
    bin = positions + indices

    gltf = {
      'asset' => { 'version' => '2.0' },
      'scenes' => [{ 'nodes' => [0] }],
      'nodes' => [{ 'name' => 'Stool', 'mesh' => 0 }],
      'meshes' => [{ 'primitives' => [{ 'attributes' => { 'POSITION' => 0 }, 'indices' => 1, 'material' => 0 }] }],
      'materials' => [{ 'name' => 'Birch', 'pbrMetallicRoughness' => { 'baseColorFactor' => [0.85, 0.72, 0.55, 1.0] } }],
      'accessors' => [
        { 'bufferView' => 0, 'componentType' => 5126, 'count' => 8, 'type' => 'VEC3' },
        { 'bufferView' => 1, 'componentType' => 5123, 'count' => 36, 'type' => 'SCALAR' }
      ],
      'bufferViews' => [
        { 'buffer' => 0, 'byteOffset' => 0, 'byteLength' => positions.bytesize },
        { 'buffer' => 0, 'byteOffset' => positions.bytesize, 'byteLength' => indices.bytesize }
      ],
      'buffers' => [{ 'byteLength' => bin.bytesize }]
    }

    json_bytes = JSON.generate(gltf).b
    json_bytes += ' '.b * ((4 - json_bytes.bytesize % 4) % 4)
    bin_bytes = bin + "\x00".b * ((4 - bin.bytesize % 4) % 4)
    json_chunk = [json_bytes.bytesize, GlbParser::CHUNK_TYPE_JSON].pack('V2') + json_bytes
    bin_chunk = [bin_bytes.bytesize, GlbParser::CHUNK_TYPE_BIN].pack('V2') + bin_bytes
    glb = "glTF".b + [2, 12 + json_chunk.bytesize + bin_chunk.bytesize].pack('V2') + json_chunk + bin_chunk

    parsed = GlbParser.parse(glb)
    result = MeshProcessor.process(parsed, name: '圓凳', dimensions: { height: 450 })

    assert_equal '圓凳', result[:recipe]['name']
    assert_in_delta 450.0, result[:stats][:dimensions_mm][:width], 0.01
    assert_in_delta 450.0, result[:stats][:dimensions_mm][:depth], 0.01
    assert_in_delta 450.0, result[:stats][:dimensions_mm][:height], 0.01
    assert_in_delta 0.0, result[:stats][:bottom_mm], 1e-6
    assert_equal true, result[:stats][:had_fallback_uv]
    assert_equal '材質 01 · Birch', result[:recipe]['parts'][0]['material_group']
  end

  def test_opacity_separation_and_empty_input_rejection
    glass = box_part(0.0, 1.0, 0.0, 0.6, 0.7, 0.72, name: 'GlassTop', color: [200, 210, 220], opacity: 0.35)
    solid = box_part(0.0, 1.0, 0.0, 0.6, 0.0, 0.05, name: 'MetalBase', color: [200, 210, 220], opacity: 1.0)

    result = MeshProcessor.process({ parts: [glass, solid] }, dimensions: { width: 1000 })
    assert_equal 2, result[:stats][:material_group_count]
    assert_in_delta 0.35, result[:recipe]['parts'][0]['opacity'], 1e-4
    refute result[:recipe]['parts'][1].key?('opacity')

    assert_raises(ArgumentError) { MeshProcessor.process({ parts: [] }) }
  end
end
