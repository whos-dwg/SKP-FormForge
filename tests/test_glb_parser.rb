# frozen_string_literal: true

require 'base64'
require 'json'
require 'minitest/autorun'
require 'tmpdir'
require_relative '../extension/autosad_furniture_studio/cloud_3d/glb_parser'

class GlbParserTest < Minitest::Test
  GlbParser = Autosad::FurnitureStudio::Cloud3D::GlbParser

  # Minimal valid 1x1 transparent PNG bytes
  TINY_PNG = Base64.decode64(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  ).b.freeze

  def build_glb(gltf_hash, bin_bytes = nil)
    json_bytes = JSON.generate(gltf_hash).b
    json_pad = (4 - (json_bytes.bytesize % 4)) % 4
    json_chunk_data = json_bytes + (' '.b * json_pad)
    json_chunk = [json_chunk_data.bytesize, GlbParser::CHUNK_TYPE_JSON].pack('V2') + json_chunk_data

    bin_chunk = ''.b
    if bin_bytes
      raw_bin = bin_bytes.b
      bin_pad = (4 - (raw_bin.bytesize % 4)) % 4
      bin_chunk_data = raw_bin + ("\x00".b * bin_pad)
      bin_chunk = [bin_chunk_data.bytesize, GlbParser::CHUNK_TYPE_BIN].pack('V2') + bin_chunk_data
    end

    total_length = 12 + json_chunk.bytesize + bin_chunk.bytesize
    header = "glTF".b + [2, total_length].pack('V2')
    header + json_chunk + bin_chunk
  end

  def pad4(bytes)
    pad = (4 - (bytes.bytesize % 4)) % 4
    bytes + ("\x00".b * pad)
  end

  def assert_vec3_delta(expected, actual, delta = 1.0e-5)
    assert_equal 3, actual.length
    3.times do |i|
      assert_in_delta expected[i], actual[i], delta, "axis #{i}: expected #{expected.inspect}, got #{actual.inspect}"
    end
  end

  def test_y_up_to_z_up_conversion_and_uv_v_flip
    # glTF coordinates: [1, 2, 3], [4, 5, 6], [7, 8, 9]
    # Expected SketchUp Z-up [x, -z, y]: [1, -3, 2], [4, -6, 5], [7, -9, 8]
    positions = [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0].pack('e*')
    uvs = [0.0, 0.0, 0.5, 0.25, 1.0, 1.0].pack('e*')
    indices = [0, 1, 2].pack('S<*')

    pos_offset = 0
    uv_offset = positions.bytesize
    idx_offset = uv_offset + uvs.bytesize
    bin = positions + uvs + indices

    gltf = {
      'asset' => { 'version' => '2.0', 'generator' => 'TestBuilder' },
      'scene' => 0,
      'scenes' => [{ 'nodes' => [0] }],
      'nodes' => [{ 'name' => 'TriNode', 'mesh' => 0 }],
      'meshes' => [{
        'name' => 'TriMesh',
        'primitives' => [{
          'attributes' => { 'POSITION' => 0, 'TEXCOORD_0' => 1 },
          'indices' => 2
        }]
      }],
      'accessors' => [
        { 'bufferView' => 0, 'componentType' => 5126, 'count' => 3, 'type' => 'VEC3' },
        { 'bufferView' => 1, 'componentType' => 5126, 'count' => 3, 'type' => 'VEC2' },
        { 'bufferView' => 2, 'componentType' => 5123, 'count' => 3, 'type' => 'SCALAR' }
      ],
      'bufferViews' => [
        { 'buffer' => 0, 'byteOffset' => pos_offset, 'byteLength' => positions.bytesize },
        { 'buffer' => 0, 'byteOffset' => uv_offset, 'byteLength' => uvs.bytesize },
        { 'buffer' => 0, 'byteOffset' => idx_offset, 'byteLength' => indices.bytesize }
      ],
      'buffers' => [{ 'byteLength' => bin.bytesize }]
    }

    parsed = GlbParser.parse(build_glb(gltf, bin))
    assert_equal 'TestBuilder', parsed[:gltf_meta][:generator]
    assert_equal '2.0', parsed[:gltf_meta][:version]
    assert_equal 1, parsed[:gltf_meta][:total_nodes]
    assert_equal 1, parsed[:parts].length

    part = parsed[:parts][0]
    assert_equal 'TriNode', part[:name]
    assert_equal [[0, 1, 2]], part[:faces]
    assert_vec3_delta [1.0, -3.0, 2.0], part[:vertices][0]
    assert_vec3_delta [4.0, -6.0, 5.0], part[:vertices][1]
    assert_vec3_delta [7.0, -9.0, 8.0], part[:vertices][2]

    # UV V flipped: 1.0 - v
    assert_in_delta 0.0, part[:uvs][0][0], 1e-6
    assert_in_delta 1.0, part[:uvs][0][1], 1e-6
    assert_in_delta 0.5, part[:uvs][1][0], 1e-6
    assert_in_delta 0.75, part[:uvs][1][1], 1e-6
    assert_in_delta 1.0, part[:uvs][2][0], 1e-6
    assert_in_delta 0.0, part[:uvs][2][1], 1e-6
  end

  def test_trs_parent_child_and_matrix_transforms
    # Single triangle in local glTF space: (1,0,0), (0,1,0), (0,0,0)
    positions = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0].pack('e*')

    # Parent TRS: rotate +90 deg around glTF Y axis (qx=0, qy=sin(45), qz=0, qw=cos(45)), translate (10, 0, 0)
    # Rotating +90 deg around Y maps +X -> -Z, +Y -> +Y, +Z -> +X.
    # Child TRS: scale [2, 3, 1], translate [0, 1, 0]
    # For local (1,0,0): child -> (2, 1, 0); parent R -> (0, 1, -2); parent T -> (10, 1, -2)
    # SketchUp [x, -z, y] -> (10, 2, 1)
    s45 = Math.sin(Math::PI / 4.0)
    c45 = Math.cos(Math::PI / 4.0)

    # Node 2 uses explicit column-major matrix: scale (2,2,2) + translate (5, 6, 7)
    # Local (1,0,0) -> glTF (7, 6, 7) -> SketchUp (7, -7, 6)
    explicit_matrix = [
      2.0, 0.0, 0.0, 0.0,
      0.0, 2.0, 0.0, 0.0,
      0.0, 0.0, 2.0, 0.0,
      5.0, 6.0, 7.0, 1.0
    ]

    gltf = {
      'asset' => { 'version' => '2.0' },
      'scenes' => [{ 'nodes' => [0, 2] }],
      'nodes' => [
        { 'name' => 'Parent', 'translation' => [10.0, 0.0, 0.0], 'rotation' => [0.0, s45, 0.0, c45], 'children' => [1] },
        { 'name' => 'Child', 'scale' => [2.0, 3.0, 1.0], 'translation' => [0.0, 1.0, 0.0], 'mesh' => 0 },
        { 'name' => 'MatrixNode', 'matrix' => explicit_matrix, 'mesh' => 0 }
      ],
      'meshes' => [{
        'primitives' => [{ 'attributes' => { 'POSITION' => 0 } }]
      }],
      'accessors' => [
        { 'bufferView' => 0, 'componentType' => 5126, 'count' => 3, 'type' => 'VEC3' }
      ],
      'bufferViews' => [
        { 'buffer' => 0, 'byteOffset' => 0, 'byteLength' => positions.bytesize }
      ],
      'buffers' => [{ 'byteLength' => positions.bytesize }]
    }

    parsed = GlbParser.parse(build_glb(gltf, positions))
    assert_equal 2, parsed[:parts].length

    child_part = parsed[:parts][0]
    assert_equal 'Child', child_part[:name]
    # Local (1,0,0) -> SketchUp (10, 2, 1)
    assert_vec3_delta [10.0, 2.0, 1.0], child_part[:vertices][0]
    # Local (0,1,0) -> child (0,4,0) -> parent (10,4,0) -> SketchUp (10, 0, 4)
    assert_vec3_delta [10.0, 0.0, 4.0], child_part[:vertices][1]
    # Local (0,0,0) -> child (0,1,0) -> parent (10,1,0) -> SketchUp (10, 0, 1)
    assert_vec3_delta [10.0, 0.0, 1.0], child_part[:vertices][2]

    matrix_part = parsed[:parts][1]
    assert_equal 'MatrixNode', matrix_part[:name]
    assert_vec3_delta [7.0, -7.0, 6.0], matrix_part[:vertices][0]
    assert_vec3_delta [5.0, -7.0, 8.0], matrix_part[:vertices][1]
    assert_vec3_delta [5.0, -7.0, 6.0], matrix_part[:vertices][2]
  end

  def test_negative_scale_mirrored_node_flips_winding
    positions = [0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0].pack('e*')
    indices = [0, 1, 2].pack('S<*')
    bin = pad4(positions) + indices

    gltf = {
      'asset' => { 'version' => '2.0' },
      'scenes' => [{ 'nodes' => [0, 1] }],
      'nodes' => [
        { 'name' => 'NormalNode', 'scale' => [1.0, 1.0, 1.0], 'mesh' => 0 },
        { 'name' => 'MirroredNode', 'scale' => [-1.0, 1.0, 1.0], 'mesh' => 0 }
      ],
      'meshes' => [{
        'primitives' => [{ 'attributes' => { 'POSITION' => 0 }, 'indices' => 1 }]
      }],
      'accessors' => [
        { 'bufferView' => 0, 'componentType' => 5126, 'count' => 3, 'type' => 'VEC3' },
        { 'bufferView' => 1, 'componentType' => 5123, 'count' => 3, 'type' => 'SCALAR' }
      ],
      'bufferViews' => [
        { 'buffer' => 0, 'byteOffset' => 0, 'byteLength' => positions.bytesize },
        { 'buffer' => 0, 'byteOffset' => pad4(positions).bytesize, 'byteLength' => indices.bytesize }
      ],
      'buffers' => [{ 'byteLength' => bin.bytesize }]
    }

    parsed = GlbParser.parse(build_glb(gltf, bin))
    assert_equal [[0, 1, 2]], parsed[:parts][0][:faces]
    assert_equal [[0, 2, 1]], parsed[:parts][1][:faces]
    assert_vec3_delta [-1.0, 0.0, 0.0], parsed[:parts][1][:vertices][1]
  end

  def test_interleaved_buffer_view_with_byte_stride_and_normalized_uv
    # Each vertex: 3 floats POSITION (12 bytes) + 2 unsigned shorts normalized UV (4 bytes) + 4 bytes padding = 20 bytes stride
    v0 = [1.0, 2.0, 3.0].pack('e3') + [0, 65_535].pack('S<2') + [0].pack('V')
    v1 = [4.0, 5.0, 6.0].pack('e3') + [32_768, 0].pack('S<2') + [0].pack('V')
    v2 = [7.0, 8.0, 9.0].pack('e3') + [65_535, 32_768].pack('S<2') + [0].pack('V')
    bin = v0 + v1 + v2

    gltf = {
      'asset' => { 'version' => '2.0' },
      'nodes' => [{ 'name' => 'Interleaved', 'mesh' => 0 }],
      'meshes' => [{
        'primitives' => [{ 'attributes' => { 'POSITION' => 0, 'TEXCOORD_0' => 1 } }]
      }],
      'accessors' => [
        { 'bufferView' => 0, 'byteOffset' => 0, 'componentType' => 5126, 'count' => 3, 'type' => 'VEC3' },
        { 'bufferView' => 0, 'byteOffset' => 12, 'componentType' => 5123, 'normalized' => true, 'count' => 3, 'type' => 'VEC2' }
      ],
      'bufferViews' => [
        { 'buffer' => 0, 'byteOffset' => 0, 'byteLength' => bin.bytesize, 'byteStride' => 20 }
      ],
      'buffers' => [{ 'byteLength' => bin.bytesize }]
    }

    parsed = GlbParser.parse(build_glb(gltf, bin))
    assert_equal 1, parsed[:parts].length
    part = parsed[:parts][0]
    assert_vec3_delta [1.0, -3.0, 2.0], part[:vertices][0]
    assert_vec3_delta [4.0, -6.0, 5.0], part[:vertices][1]
    assert_vec3_delta [7.0, -9.0, 8.0], part[:vertices][2]

    # Normalized UVs with V flip (1.0 - v)
    assert_in_delta 0.0, part[:uvs][0][0], 1e-4
    assert_in_delta 0.0, part[:uvs][0][1], 1e-4
    assert_in_delta 0.5, part[:uvs][1][0], 1e-3
    assert_in_delta 1.0, part[:uvs][1][1], 1e-4
    assert_in_delta 1.0, part[:uvs][2][0], 1e-4
    assert_in_delta 0.5, part[:uvs][2][1], 1e-3
  end

  def test_multi_primitive_skips_non_triangles_and_extracts_embedded_png
    positions = [0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0].pack('e*')
    pos_padded = pad4(positions)
    img_offset = pos_padded.bytesize
    bin = pos_padded + TINY_PNG

    data_uri = "data:image/png;base64,#{Base64.strict_encode64(TINY_PNG)}"

    gltf = {
      'asset' => { 'version' => '2.0' },
      'scenes' => [{ 'nodes' => [0] }],
      'nodes' => [{ 'name' => 'ChairSeat', 'mesh' => 0 }],
      'meshes' => [{
        'primitives' => [
          { 'attributes' => { 'POSITION' => 0 }, 'mode' => 1 }, # LINES - should be skipped
          { 'attributes' => { 'POSITION' => 0 }, 'material' => 0 }, # TRIANGLES (default mode 4)
          { 'attributes' => { 'POSITION' => 0 }, 'mode' => 4, 'material' => 1 }
        ]
      }],
      'materials' => [
        {
          'name' => 'OakWood',
          'pbrMetallicRoughness' => {
            'baseColorFactor' => [0.5, 0.3, 0.2, 1.0],
            'baseColorTexture' => { 'index' => 0 },
            'metallicRoughnessTexture' => { 'index' => 1 }
          },
          'normalTexture' => { 'index' => 0 }
        },
        {
          'name' => 'Glass',
          'pbrMetallicRoughness' => {
            'baseColorFactor' => [0.8, 0.9, 1.0, 0.4]
          }
        }
      ],
      'textures' => [
        { 'source' => 0 },
        { 'source' => 1 }
      ],
      'images' => [
        { 'bufferView' => 1, 'mimeType' => 'image/png' },
        { 'uri' => data_uri }
      ],
      'accessors' => [
        { 'bufferView' => 0, 'componentType' => 5126, 'count' => 3, 'type' => 'VEC3' }
      ],
      'bufferViews' => [
        { 'buffer' => 0, 'byteOffset' => 0, 'byteLength' => positions.bytesize },
        { 'buffer' => 0, 'byteOffset' => img_offset, 'byteLength' => TINY_PNG.bytesize }
      ],
      'buffers' => [{ 'byteLength' => bin.bytesize }]
    }

    glb = build_glb(gltf, bin)

    Dir.mktmpdir do |dir|
      glb_path = File.join(dir, 'chair.glb')
      File.binwrite(glb_path, glb)
      tex_dir = File.join(dir, 'textures')

      parsed = GlbParser.parse_file(glb_path, texture_dir: tex_dir)
      assert_equal 2, parsed[:gltf_meta][:material_count]
      assert_equal 2, parsed[:parts].length

      p1 = parsed[:parts][0]
      assert_equal 'ChairSeat_2', p1[:name]
      assert_equal 0, p1[:material_index]
      assert_equal 'OakWood', p1[:material_name]
      assert_equal [128, 77, 51], p1[:color]
      assert_in_delta 1.0, p1[:opacity], 1e-6

      assert p1[:pbr_textures]['base_color']
      assert p1[:pbr_textures]['metallic']
      assert p1[:pbr_textures]['roughness']
      assert p1[:pbr_textures]['normal']
      assert File.exist?(p1[:pbr_textures]['base_color'])
      assert_equal TINY_PNG, File.binread(p1[:pbr_textures]['base_color'])
      assert File.exist?(p1[:pbr_textures]['roughness'])
      assert_equal TINY_PNG, File.binread(p1[:pbr_textures]['roughness'])
      assert_equal p1[:pbr_textures]['base_color'], p1[:pbr_textures]['normal']

      p2 = parsed[:parts][1]
      assert_equal 'ChairSeat_3', p2[:name]
      assert_equal 1, p2[:material_index]
      assert_equal 'Glass', p2[:material_name]
      assert_equal [204, 230, 255], p2[:color]
      assert_in_delta 0.4, p2[:opacity], 1e-6
      assert_empty p2[:pbr_textures]
    end
  end

  def test_invalid_buffers_raise_parse_error
    assert_raises(GlbParser::ParseError) { GlbParser.parse('short') }
    assert_raises(GlbParser::ParseError) { GlbParser.parse("NOPE\x02\x00\x00\x00\x0C\x00\x00\x00".b) }
    assert_raises(GlbParser::ParseError) { GlbParser.parse("glTF\x01\x00\x00\x00\x0C\x00\x00\x00".b) }

    # Header claims length 100 but buffer is only 12 bytes
    assert_raises(GlbParser::ParseError) { GlbParser.parse("glTF".b + [2, 100].pack('V2')) }

    # Truncated chunk payload
    bad_chunk = "glTF".b + [2, 24].pack('V2') + [20, GlbParser::CHUNK_TYPE_JSON].pack('V2') + 'abcd'.b
    assert_raises(GlbParser::ParseError) { GlbParser.parse(bad_chunk) }

    # Invalid JSON chunk
    bad_json = '{not valid json'
    bad_json_padded = bad_json + (' ' * ((4 - bad_json.bytesize % 4) % 4))
    bad_json_glb = "glTF".b + [2, 12 + 8 + bad_json_padded.bytesize].pack('V2') +
                   [bad_json_padded.bytesize, GlbParser::CHUNK_TYPE_JSON].pack('V2') + bad_json_padded.b
    assert_raises(GlbParser::ParseError) { GlbParser.parse(bad_json_glb) }

    # Missing file
    assert_raises(GlbParser::ParseError) { GlbParser.parse_file('nonexistent_does_not_exist_12345.glb') }
  end

  def test_unsigned_byte_and_unsigned_int_indices_and_signed_normalized_attributes
    # Positions as normalized signed SHORT (5122), indices as UNSIGNED_BYTE (5121) and UNSIGNED_INT (5125)
    pos_shorts = [0, 0, 0, 32_767, 0, 0, 0, 32_767, 0].pack('s<*')
    pos_padded = pad4(pos_shorts)
    u8_indices = [0, 1, 2].pack('C*')
    u8_padded = pad4(u8_indices)
    u32_indices = [0, 2, 1].pack('L<*')
    bin = pos_padded + u8_padded + u32_indices

    gltf = {
      'asset' => { 'version' => '2.0' },
      'nodes' => [
        { 'name' => 'U8Mesh', 'mesh' => 0 },
        { 'name' => 'U32Mesh', 'mesh' => 1 }
      ],
      'meshes' => [
        { 'primitives' => [{ 'attributes' => { 'POSITION' => 0 }, 'indices' => 1 }] },
        { 'primitives' => [{ 'attributes' => { 'POSITION' => 0 }, 'indices' => 2 }] }
      ],
      'accessors' => [
        { 'bufferView' => 0, 'componentType' => 5122, 'normalized' => true, 'count' => 3, 'type' => 'VEC3' },
        { 'bufferView' => 1, 'componentType' => 5121, 'count' => 3, 'type' => 'SCALAR' },
        { 'bufferView' => 2, 'componentType' => 5125, 'count' => 3, 'type' => 'SCALAR' }
      ],
      'bufferViews' => [
        { 'buffer' => 0, 'byteOffset' => 0, 'byteLength' => pos_shorts.bytesize },
        { 'buffer' => 0, 'byteOffset' => pos_padded.bytesize, 'byteLength' => u8_indices.bytesize },
        { 'buffer' => 0, 'byteOffset' => pos_padded.bytesize + u8_padded.bytesize, 'byteLength' => u32_indices.bytesize }
      ],
      'buffers' => [{ 'byteLength' => bin.bytesize }]
    }

    parsed = GlbParser.parse(build_glb(gltf, bin))
    assert_equal 2, parsed[:parts].length
    assert_vec3_delta [1.0, 0.0, 0.0], parsed[:parts][0][:vertices][1]
    assert_vec3_delta [0.0, 0.0, 1.0], parsed[:parts][0][:vertices][2]
    assert_equal [[0, 1, 2]], parsed[:parts][0][:faces]
    assert_equal [[0, 2, 1]], parsed[:parts][1][:faces]
  end
end
