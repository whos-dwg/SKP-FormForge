# frozen_string_literal: true

require 'base64'
require 'fileutils'
require 'json'

module Autosad
  module FurnitureStudio
    module Cloud3D
      # Pure-Ruby glTF 2.0 Binary (.glb) parser with no SketchUp or native C dependencies.
      # Extracts scene-graph-transformed geometry in SketchUp Z-up coordinates and optional
      # embedded PBR textures.
      module GlbParser
        class ParseError < StandardError; end

        GLB_MAGIC = "glTF".b.freeze
        GLB_VERSION = 2
        CHUNK_TYPE_JSON = 0x4E4F534A
        CHUNK_TYPE_BIN = 0x004E4942
        TRIANGLES_MODE = 4
        DEFAULT_BASE_COLOR_FACTOR = [0.78, 0.78, 0.78, 1.0].freeze

        COMPONENT_INFO = {
          5120 => { size: 1, format: 'c', signed: true, norm: 127.0 }.freeze,
          5121 => { size: 1, format: 'C', signed: false, norm: 255.0 }.freeze,
          5122 => { size: 2, format: 's<', signed: true, norm: 32_767.0 }.freeze,
          5123 => { size: 2, format: 'S<', signed: false, norm: 65_535.0 }.freeze,
          5125 => { size: 4, format: 'L<', signed: false, norm: nil }.freeze,
          5126 => { size: 4, format: 'e', signed: true, norm: nil }.freeze
        }.freeze

        TYPE_COUNTS = {
          'SCALAR' => 1,
          'VEC2' => 2,
          'VEC3' => 3,
          'VEC4' => 4,
          'MAT2' => 4,
          'MAT3' => 9,
          'MAT4' => 16
        }.freeze

        IDENTITY_MATRIX = [
          1.0, 0.0, 0.0, 0.0,
          0.0, 1.0, 0.0, 0.0,
          0.0, 0.0, 1.0, 0.0,
          0.0, 0.0, 0.0, 1.0
        ].freeze

        module_function

        def parse_file(path, texture_dir: nil, front_axis: :pos_z)
          unless path.is_a?(String) && !path.empty?
            raise ParseError, 'GLB file path must be a non-empty string'
          end

          binary = File.binread(path)
          parse(binary, texture_dir: texture_dir, front_axis: front_axis)
        rescue SystemCallError, IOError => e
          raise ParseError, "Failed to read GLB file: #{e.message}"
        end

        def parse(binary_string, texture_dir: nil, front_axis: :pos_z)
          raise ParseError, 'GLB input must be a String' unless binary_string.is_a?(String)

          binary = binary_string.b
          raise ParseError, 'GLB buffer too short for 12-byte header' if binary.bytesize < 12

          magic = binary.byteslice(0, 4)
          raise ParseError, "Invalid GLB magic header: #{magic.inspect}" unless magic == GLB_MAGIC

          version, total_length = binary.byteslice(4, 8).unpack('V2')
          raise ParseError, "Unsupported GLB version: #{version}" unless version == GLB_VERSION
          if total_length < 12 || total_length > binary.bytesize
            raise ParseError, "Invalid or truncated GLB length: header=#{total_length}, actual=#{binary.bytesize}"
          end

          gltf, bin_buffer = parse_chunks(binary, total_length)
          buffers = resolve_buffers(gltf, bin_buffer)
          texture_cache = {}
          parts = []

          nodes = gltf['nodes'].is_a?(Array) ? gltf['nodes'] : []
          root_indices = resolve_root_nodes(gltf, nodes)

          root_indices.each do |node_idx|
            traverse_node(
              node_idx,
              IDENTITY_MATRIX,
              gltf,
              buffers,
              texture_dir,
              texture_cache,
              parts,
              {},
              front_axis
            )
          end

          materials = gltf['materials'].is_a?(Array) ? gltf['materials'] : []
          {
            parts: parts,
            gltf_meta: {
              generator: gltf.dig('asset', 'generator'),
              version: gltf.dig('asset', 'version') || '2.0',
              total_nodes: nodes.length,
              material_count: materials.length
            }
          }
        end

        def parse_chunks(binary, total_length)
          offset = 12
          gltf = nil
          bin_buffer = nil
          chunk_index = 0

          while offset < total_length
            if offset + 8 > total_length
              raise ParseError, "Truncated GLB chunk header at offset #{offset}"
            end

            chunk_length, chunk_type = binary.byteslice(offset, 8).unpack('V2')
            offset += 8
            if offset + chunk_length > total_length
              raise ParseError, "Truncated GLB chunk payload at offset #{offset}"
            end

            chunk_data = binary.byteslice(offset, chunk_length)
            offset += chunk_length

            if chunk_type == CHUNK_TYPE_JSON && gltf.nil?
              json_str = chunk_data.dup.force_encoding(Encoding::UTF_8).sub(/\x00+\z/, '')
              begin
                gltf = JSON.parse(json_str)
              rescue JSON::ParserError => e
                raise ParseError, "Invalid GLB JSON chunk: #{e.message}"
              end
              raise ParseError, 'GLB JSON root must be an object' unless gltf.is_a?(Hash)
            elsif chunk_type == CHUNK_TYPE_BIN && bin_buffer.nil?
              bin_buffer = chunk_data
            elsif chunk_index.zero? && gltf.nil?
              raise ParseError, 'First GLB chunk must be JSON'
            end

            chunk_index += 1
          end

          raise ParseError, 'GLB missing JSON chunk' if gltf.nil?

          [gltf, bin_buffer]
        end

        def resolve_buffers(gltf, bin_buffer)
          raw_buffers = gltf['buffers']
          return [bin_buffer || ''.b] unless raw_buffers.is_a?(Array) && !raw_buffers.empty?

          raw_buffers.each_with_index.map do |buf_def, index|
            uri = buf_def.is_a?(Hash) ? buf_def['uri'] : nil
            if uri.nil?
              if index.zero?
                bin_buffer || ''.b
              else
                raise ParseError, "Buffer #{index} has no URI and is not the GLB BIN chunk"
              end
            elsif uri.is_a?(String) && uri.start_with?('data:')
              decode_data_uri(uri)[0]
            else
              raise ParseError, "External buffer URIs are not supported in GLB: #{uri}"
            end
          end
        end

        def resolve_root_nodes(gltf, nodes)
          return [] if nodes.empty?

          scenes = gltf['scenes']
          if scenes.is_a?(Array) && !scenes.empty?
            scene_index = gltf['scene'].is_a?(Integer) ? gltf['scene'] : 0
            scene = scenes[scene_index] || scenes[0]
            return Array(scene['nodes']).select { |i| i.is_a?(Integer) && i >= 0 && i < nodes.length } if scene.is_a?(Hash)
          end

          child_set = {}
          nodes.each do |node|
            next unless node.is_a?(Hash) && node['children'].is_a?(Array)

            node['children'].each { |child_idx| child_set[child_idx] = true }
          end
          (0...nodes.length).reject { |i| child_set[i] }
        end

        def traverse_node(node_idx, parent_matrix, gltf, buffers, texture_dir, texture_cache, parts, ancestors, front_axis = :pos_z)
          nodes = gltf['nodes']
          return unless nodes.is_a?(Array) && node_idx.is_a?(Integer) && node_idx >= 0 && node_idx < nodes.length
          return if ancestors[node_idx]

          node = nodes[node_idx]
          return unless node.is_a?(Hash)

          local_m = node_local_matrix(node)
          world_m = mat4_mul(parent_matrix, local_m)

          if node['mesh'].is_a?(Integer)
            extract_mesh_primitives(
              node,
              node_idx,
              node['mesh'],
              world_m,
              gltf,
              buffers,
              texture_dir,
              texture_cache,
              parts,
              front_axis
            )
          end

          children = node['children']
          if children.is_a?(Array) && !children.empty?
            next_ancestors = ancestors.merge(node_idx => true)
            children.each do |child_idx|
              traverse_node(child_idx, world_m, gltf, buffers, texture_dir, texture_cache, parts, next_ancestors, front_axis)
            end
          end
        end

        def node_local_matrix(node)
          if node['matrix'].is_a?(Array) && node['matrix'].length == 16
            return node['matrix'].map(&:to_f)
          end

          t = node['translation']
          tx, ty, tz = t.is_a?(Array) && t.length == 3 ? t.map(&:to_f) : [0.0, 0.0, 0.0]

          r = node['rotation']
          qx, qy, qz, qw = r.is_a?(Array) && r.length == 4 ? r.map(&:to_f) : [0.0, 0.0, 0.0, 1.0]
          q_len = Math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw)
          if q_len > 1.0e-12
            qx /= q_len
            qy /= q_len
            qz /= q_len
            qw /= q_len
          else
            qx = 0.0
            qy = 0.0
            qz = 0.0
            qw = 1.0
          end

          s = node['scale']
          sx, sy, sz = s.is_a?(Array) && s.length == 3 ? s.map(&:to_f) : [1.0, 1.0, 1.0]

          # Column-major M = T * R * S
          xx = qx * qx
          yy = qy * qy
          zz = qz * qz
          xy = qx * qy
          xz = qx * qz
          yz = qy * qz
          wx = qw * qx
          wy = qw * qy
          wz = qw * qz

          [
            (1.0 - 2.0 * (yy + zz)) * sx,
            (2.0 * (xy + wz)) * sx,
            (2.0 * (xz - wy)) * sx,
            0.0,

            (2.0 * (xy - wz)) * sy,
            (1.0 - 2.0 * (xx + zz)) * sy,
            (2.0 * (yz + wx)) * sy,
            0.0,

            (2.0 * (xz + wy)) * sz,
            (2.0 * (yz - wx)) * sz,
            (1.0 - 2.0 * (xx + yy)) * sz,
            0.0,

            tx,
            ty,
            tz,
            1.0
          ]
        end

        def mat4_mul(a, b)
          out = Array.new(16, 0.0)
          4.times do |col|
            b0 = b[col * 4]
            b1 = b[col * 4 + 1]
            b2 = b[col * 4 + 2]
            b3 = b[col * 4 + 3]
            4.times do |row|
              out[col * 4 + row] =
                a[row] * b0 +
                a[4 + row] * b1 +
                a[8 + row] * b2 +
                a[12 + row] * b3
            end
          end
          out
        end

        def mat4_det3(m)
          a = m[0]; d = m[1]; g = m[2]
          b = m[4]; e = m[5]; h = m[6]
          c = m[8]; f = m[9]; i = m[10]
          a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
        end

        def mat4_transform_point(m, x, y, z)
          [
            m[0] * x + m[4] * y + m[8] * z + m[12],
            m[1] * x + m[5] * y + m[9] * z + m[13],
            m[2] * x + m[6] * y + m[10] * z + m[14]
          ]
        end

        def extract_mesh_primitives(node, node_idx, mesh_idx, world_m, gltf, buffers, texture_dir, texture_cache, parts, front_axis = :pos_z)
          meshes = gltf['meshes']
          return unless meshes.is_a?(Array) && mesh_idx >= 0 && mesh_idx < meshes.length

          mesh = meshes[mesh_idx]
          return unless mesh.is_a?(Hash) && mesh['primitives'].is_a?(Array)

          base_name = non_empty_string(node['name']) || non_empty_string(mesh['name']) || "Node_#{node_idx + 1}"
          mirrored = mat4_det3(world_m) < 0.0
          prim_count = mesh['primitives'].length

          mesh['primitives'].each_with_index do |primitive, prim_idx|
            next unless primitive.is_a?(Hash)

            mode = primitive.key?('mode') ? primitive['mode'] : TRIANGLES_MODE
            next unless mode == TRIANGLES_MODE

            attributes = primitive['attributes']
            next unless attributes.is_a?(Hash) && attributes['POSITION'].is_a?(Integer)

            raw_positions = decode_accessor(gltf, buffers, attributes['POSITION'])
            next if raw_positions.empty?

            # Apply node world transform and convert glTF (Y-up RH) -> SketchUp (Z-up RH, Front = -Y)
            vertices = raw_positions.map do |pos|
              wx, wy, wz = mat4_transform_point(world_m, pos[0].to_f, pos[1].to_f, pos[2].to_f)
              case front_axis.to_sym
              when :pos_x then [-wz, -wx, wy]
              when :neg_x then [wz, wx, wy]
              when :neg_z then [-wx, wz, wy]
              else [wx, -wz, wy]
              end
            end

            uvs = nil
            if attributes['TEXCOORD_0'].is_a?(Integer)
              raw_uvs = decode_accessor(gltf, buffers, attributes['TEXCOORD_0'])
              if raw_uvs.length == vertices.length
                # Flip UV V from glTF top-left origin to SketchUp bottom-left origin
                uvs = raw_uvs.map { |uv| [uv[0].to_f, 1.0 - uv[1].to_f] }
              end
            end

            indices = if primitive['indices'].is_a?(Integer)
                        decode_accessor(gltf, buffers, primitive['indices']).map(&:to_i)
                      else
                        (0...vertices.length).to_a
                      end

            faces = []
            tri_limit = (indices.length / 3) * 3
            idx = 0
            while idx < tri_limit
              a = indices[idx]
              b = indices[idx + 1]
              c = indices[idx + 2]
              faces << (mirrored ? [a, c, b] : [a, b, c])
              idx += 3
            end
            next if faces.empty?

            mat_info = extract_material(gltf, buffers, primitive['material'], texture_dir, texture_cache)
            part_name = prim_count > 1 ? "#{base_name}_#{prim_idx + 1}" : base_name

            parts << {
              name: part_name,
              material_index: mat_info[:material_index],
              material_name: mat_info[:material_name],
              color: mat_info[:color],
              opacity: mat_info[:opacity],
              pbr_textures: mat_info[:pbr_textures],
              vertices: vertices,
              uvs: uvs,
              faces: faces
            }
          end
        end

        def decode_accessor(gltf, buffers, accessor_idx)
          accessors = gltf['accessors']
          unless accessors.is_a?(Array) && accessor_idx.is_a?(Integer) && accessor_idx >= 0 && accessor_idx < accessors.length
            raise ParseError, "Invalid accessor index: #{accessor_idx}"
          end

          accessor = accessors[accessor_idx]
          raise ParseError, "Accessor #{accessor_idx} must be an object" unless accessor.is_a?(Hash)

          count = accessor['count']
          raise ParseError, "Invalid accessor count for accessor #{accessor_idx}" unless count.is_a?(Integer) && count >= 0
          return [] if count.zero?

          comp_type = accessor['componentType']
          comp_info = COMPONENT_INFO[comp_type]
          raise ParseError, "Unsupported accessor componentType: #{comp_type}" unless comp_info

          type_name = accessor['type']
          num_components = TYPE_COUNTS[type_name]
          raise ParseError, "Unsupported accessor type: #{type_name}" unless num_components

          normalized = accessor['normalized'] == true
          values = if accessor['bufferView'].is_a?(Integer)
                     read_buffer_view_elements(
                       gltf,
                       buffers,
                       accessor['bufferView'],
                       accessor['byteOffset'] || 0,
                       count,
                       comp_info,
                       num_components,
                       normalized
                     )
                   else
                     zero = comp_type == 5126 || normalized ? 0.0 : 0
                     if num_components == 1
                       Array.new(count, zero)
                     else
                       Array.new(count) { Array.new(num_components, zero) }
                     end
                   end

          apply_sparse_accessor(gltf, buffers, accessor['sparse'], values, comp_info, num_components, normalized)
          values
        end

        def read_buffer_view_elements(gltf, buffers, bv_idx, accessor_byte_offset, count, comp_info, num_components, normalized)
          buffer_views = gltf['bufferViews']
          unless buffer_views.is_a?(Array) && bv_idx >= 0 && bv_idx < buffer_views.length
            raise ParseError, "Invalid bufferView index: #{bv_idx}"
          end

          bv = buffer_views[bv_idx]
          raise ParseError, "bufferView #{bv_idx} must be an object" unless bv.is_a?(Hash)

          buf_idx = bv['buffer']
          unless buf_idx.is_a?(Integer) && buf_idx >= 0 && buf_idx < buffers.length
            raise ParseError, "Invalid buffer index #{buf_idx} in bufferView #{bv_idx}"
          end

          buffer = buffers[buf_idx]
          bv_offset = bv['byteOffset'] || 0
          base_offset = bv_offset + accessor_byte_offset
          elem_size = comp_info[:size] * num_components
          stride = bv['byteStride'] || elem_size

          if stride < elem_size
            raise ParseError, "bufferView #{bv_idx} byteStride (#{stride}) smaller than element size (#{elem_size})"
          end

          required_end = base_offset + (count - 1) * stride + elem_size
          if base_offset.negative? || required_end > buffer.bytesize
            raise ParseError, "Accessor read out of buffer bounds: end=#{required_end}, buffer=#{buffer.bytesize}"
          end

          fmt = comp_info[:format]
          norm = normalized ? comp_info[:norm] : nil
          signed = comp_info[:signed]

          if stride == elem_size
            total_scalars = count * num_components
            raw = buffer.byteslice(base_offset, count * elem_size).unpack("#{fmt}#{total_scalars}")
            raw = normalize_scalars(raw, norm, signed) if norm
            return raw if num_components == 1

            result = Array.new(count)
            idx = 0
            count.times do |i|
              result[i] = raw[idx, num_components]
              idx += num_components
            end
            result
          else
            elem_fmt = "#{fmt}#{num_components}"
            result = Array.new(count)
            pos = base_offset
            count.times do |i|
              elem = buffer.byteslice(pos, elem_size).unpack(elem_fmt)
              elem = normalize_scalars(elem, norm, signed) if norm
              result[i] = num_components == 1 ? elem[0] : elem
              pos += stride
            end
            result
          end
        end

        def apply_sparse_accessor(gltf, buffers, sparse, values, comp_info, num_components, normalized)
          return unless sparse.is_a?(Hash)

          sparse_count = sparse['count']
          return unless sparse_count.is_a?(Integer) && sparse_count.positive?

          indices_def = sparse['indices']
          values_def = sparse['values']
          return unless indices_def.is_a?(Hash) && values_def.is_a?(Hash)

          idx_comp_info = COMPONENT_INFO[indices_def['componentType']]
          raise ParseError, "Unsupported sparse index componentType: #{indices_def['componentType']}" unless idx_comp_info

          sparse_indices = read_buffer_view_elements(
            gltf,
            buffers,
            indices_def['bufferView'],
            indices_def['byteOffset'] || 0,
            sparse_count,
            idx_comp_info,
            1,
            false
          )
          sparse_values = read_buffer_view_elements(
            gltf,
            buffers,
            values_def['bufferView'],
            values_def['byteOffset'] || 0,
            sparse_count,
            comp_info,
            num_components,
            normalized
          )

          sparse_indices.each_with_index do |target_idx, i|
            values[target_idx] = sparse_values[i] if target_idx >= 0 && target_idx < values.length
          end
        end

        def normalize_scalars(raw, norm_divisor, signed)
          if signed
            raw.map do |v|
              scaled = v / norm_divisor
              scaled < -1.0 ? -1.0 : scaled
            end
          else
            raw.map { |v| v / norm_divisor }
          end
        end

        def extract_material(gltf, buffers, mat_idx, texture_dir, texture_cache)
          materials = gltf['materials']
          mat = if mat_idx.is_a?(Integer) && materials.is_a?(Array) && mat_idx >= 0 && mat_idx < materials.length
                  materials[mat_idx]
                end

          unless mat.is_a?(Hash)
            return {
              material_index: nil,
              material_name: nil,
              color: factor_to_rgb(DEFAULT_BASE_COLOR_FACTOR),
              opacity: 1.0,
              pbr_textures: {}
            }
          end

          pbr = mat['pbrMetallicRoughness'].is_a?(Hash) ? mat['pbrMetallicRoughness'] : {}
          factor = if pbr['baseColorFactor'].is_a?(Array) && pbr['baseColorFactor'].length >= 3
                     pbr['baseColorFactor']
                   else
                     DEFAULT_BASE_COLOR_FACTOR
                   end

          color = factor_to_rgb(factor)
          raw_alpha = factor.length >= 4 ? factor[3].to_f : 1.0
          opacity = raw_alpha.finite? ? raw_alpha.clamp(0.0, 1.0) : 1.0

          pbr_textures = {}
          if texture_dir.is_a?(String) && !texture_dir.empty?
            base_path = extract_texture_slot(gltf, buffers, pbr.dig('baseColorTexture', 'index'), texture_dir, texture_cache)
            pbr_textures['base_color'] = base_path if base_path

            mr_path = extract_texture_slot(gltf, buffers, pbr.dig('metallicRoughnessTexture', 'index'), texture_dir, texture_cache)
            if mr_path
              pbr_textures['metallic'] = mr_path
              pbr_textures['roughness'] = mr_path
            end

            normal_path = extract_texture_slot(gltf, buffers, mat.dig('normalTexture', 'index'), texture_dir, texture_cache)
            pbr_textures['normal'] = normal_path if normal_path
          end

          {
            material_index: mat_idx,
            material_name: non_empty_string(mat['name']),
            color: color,
            opacity: opacity,
            pbr_textures: pbr_textures
          }
        end

        def extract_texture_slot(gltf, buffers, texture_idx, texture_dir, texture_cache)
          return nil unless texture_idx.is_a?(Integer)

          textures = gltf['textures']
          return nil unless textures.is_a?(Array) && texture_idx >= 0 && texture_idx < textures.length

          tex = textures[texture_idx]
          return nil unless tex.is_a?(Hash)

          img_idx = tex['source']
          return nil unless img_idx.is_a?(Integer)
          return texture_cache[img_idx] if texture_cache.key?(img_idx)

          images = gltf['images']
          return nil unless images.is_a?(Array) && img_idx >= 0 && img_idx < images.length

          img = images[img_idx]
          return nil unless img.is_a?(Hash)

          bytes = nil
          mime = img['mimeType']

          if img['bufferView'].is_a?(Integer)
            buffer_views = gltf['bufferViews']
            return nil unless buffer_views.is_a?(Array) && img['bufferView'] >= 0 && img['bufferView'] < buffer_views.length

            bv = buffer_views[img['bufferView']]
            return nil unless bv.is_a?(Hash)

            buf_idx = bv['buffer']
            return nil unless buf_idx.is_a?(Integer) && buf_idx >= 0 && buf_idx < buffers.length

            buffer = buffers[buf_idx]
            bv_offset = bv['byteOffset'] || 0
            bv_length = bv['byteLength']
            return nil unless bv_length.is_a?(Integer) && bv_length.positive? && bv_offset >= 0 && bv_offset + bv_length <= buffer.bytesize

            bytes = buffer.byteslice(bv_offset, bv_length)
          elsif img['uri'].is_a?(String) && img['uri'].start_with?('data:')
            bytes, data_mime = decode_data_uri(img['uri'])
            mime ||= data_mime
          end

          return nil if bytes.nil? || bytes.empty?

          ext = detect_image_extension(mime, bytes)
          FileUtils.mkdir_p(texture_dir)
          file_path = File.join(texture_dir, format('texture_%03d%s', img_idx, ext))
          File.binwrite(file_path, bytes)
          texture_cache[img_idx] = file_path
          file_path
        end

        def decode_data_uri(uri)
          match = uri.match(/\Adata:([^;,]*)(;base64)?,(.*)\z/m)
          raise ParseError, 'Malformed data URI in GLB' unless match

          mime = match[1].empty? ? nil : match[1]
          is_base64 = !match[2].nil?
          payload = match[3]
          bytes = is_base64 ? Base64.decode64(payload).b : payload.b
          [bytes, mime]
        end

        def detect_image_extension(mime, bytes)
          case mime.to_s.downcase
          when 'image/png' then '.png'
          when 'image/jpeg', 'image/jpg' then '.jpg'
          when 'image/webp' then '.webp'
          else
            if bytes.start_with?("\x89PNG\r\n\x1A\n".b)
              '.png'
            elsif bytes.start_with?("\xFF\xD8\xFF".b)
              '.jpg'
            elsif bytes.bytesize >= 12 && bytes.byteslice(0, 4) == 'RIFF'.b && bytes.byteslice(8, 4) == 'WEBP'.b
              '.webp'
            else
              '.bin'
            end
          end
        end

        def factor_to_rgb(factor)
          3.times.map do |i|
            val = factor[i].to_f
            val = 0.78 unless val.finite?
            (val.clamp(0.0, 1.0) * 255.0).round.clamp(0, 255)
          end
        end

        def non_empty_string(value)
          return nil unless value.is_a?(String)

          stripped = value.strip
          stripped.empty? ? nil : stripped
        end
      end
    end
  end
end
