# frozen_string_literal: true

# This file deliberately has no dependency on SketchUp. It validates the only
# model-writing language accepted by the extension and supplies bounded meshes.
module Autosad
  module FurnitureStudio
    module Recipe
      class ValidationError < ArgumentError; end

      VERSION = 1
      MAX_PARTS = 96
      MAX_DIMENSION_MM = 20_000.0
      MAX_POSITION_MM = 100_000.0
      MIN_DIMENSION_MM = 0.1
      MAX_MESH_VERTICES = 12_000
      MAX_MESH_FACES = 24_000
      MAX_CLOUD_MESH_VERTICES = 30_000
      MAX_CLOUD_MESH_FACES = 60_000
      MAX_TOTAL_VERTICES = 60_000
      MAX_TOTAL_TRIANGLES = 100_000
      DEFAULT_SEGMENTS = 24
      KINDS = %w[box rounded_box cylinder ellipsoid mesh].freeze
      COMMON_KEYS = %w[id name kind position rotation color opacity].freeze
      PBR_TEXTURE_KEYS = %w[base_color metallic roughness normal ao].freeze
      SHAPE_KEYS = {
        'box' => %w[size],
        'rounded_box' => %w[size radius segments],
        'cylinder' => %w[radius height segments],
        'ellipsoid' => %w[size segments],
        'mesh' => %w[vertices faces uvs material_group pbr_textures finish]
      }.freeze

      module_function

      def validate(value)
        recipe = object(value, 'recipe')
        only_keys(recipe, %w[version unit name parts], 'recipe')
        fail_validation('version must be 1') unless recipe['version'] == VERSION
        fail_validation('unit must be mm') unless recipe['unit'] == 'mm'
        parts = recipe['parts']
        unless parts.is_a?(Array) && parts.length.between?(1, MAX_PARTS)
          fail_validation("parts must contain 1..#{MAX_PARTS} items")
        end

        ids = {}
        vertices = 0
        triangles = 0
        normalized = parts.each_with_index.map do |part, index|
          clean = validate_part(part, index)
          fail_validation("duplicate part id: #{clean['id']}") if ids[clean['id']]
          ids[clean['id']] = true
          estimate = mesh_budget(clean)
          vertices += estimate[0]
          triangles += estimate[1]
          if vertices > MAX_TOTAL_VERTICES || triangles > MAX_TOTAL_TRIANGLES
            fail_validation("recipe exceeds geometry budget (#{MAX_TOTAL_VERTICES} vertices / #{MAX_TOTAL_TRIANGLES} triangles)")
          end
          clean
        end
        {
          'version' => VERSION,
          'unit' => 'mm',
          'name' => label(recipe['name'], 'recipe.name'),
          'parts' => normalized
        }
      end

      def validate_part(value, index)
        path = "parts[#{index}]"
        part = object(value, path)
        kind = part['kind']
        fail_validation("#{path}.kind is unsupported") unless KINDS.include?(kind)
        only_keys(part, COMMON_KEYS + SHAPE_KEYS.fetch(kind), path)
        id = part['id']
        unless id.is_a?(String) && id.match?(/\A[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}\z/)
          fail_validation("#{path}.id must be a stable 1..64 character identifier")
        end
        clean = {
          'id' => id.dup,
          'name' => label(part.fetch('name', id), "#{path}.name"),
          'kind' => kind,
          'position' => vector(part.fetch('position', [0, 0, 0]), "#{path}.position", -MAX_POSITION_MM, MAX_POSITION_MM),
          'rotation' => vector(part.fetch('rotation', [0, 0, 0]), "#{path}.rotation", -3600.0, 3600.0).map { |angle| ((angle + 180.0) % 360.0) - 180.0 },
          'color' => color(part.fetch('color', [190, 156, 112]), "#{path}.color")
        }
        clean['opacity'] = number(part['opacity'], "#{path}.opacity", 0.05, 1.0) if part.key?('opacity')
        case kind
        when 'box', 'rounded_box', 'ellipsoid'
          clean['size'] = vector(part['size'], "#{path}.size", MIN_DIMENSION_MM, MAX_DIMENSION_MM)
          if kind == 'rounded_box'
            clean['radius'] = number(part['radius'], "#{path}.radius", MIN_DIMENSION_MM, clean['size'].min / 2.0)
          end
          clean['segments'] = segments(part.fetch('segments', DEFAULT_SEGMENTS), path) unless kind == 'box'
        when 'cylinder'
          clean['radius'] = number(part['radius'], "#{path}.radius", MIN_DIMENSION_MM, MAX_DIMENSION_MM / 2.0)
          clean['height'] = number(part['height'], "#{path}.height", MIN_DIMENSION_MM, MAX_DIMENSION_MM)
          clean['segments'] = segments(part.fetch('segments', DEFAULT_SEGMENTS), path)
        when 'mesh'
          clean.merge!(validate_mesh(part, path))
        end
        clean
      end

      def validate_mesh(part, path)
        input_vertices = part['vertices']
        input_faces = part['faces']
        cloud_mesh = !part['uvs'].nil? || !part['material_group'].nil?
        max_verts = cloud_mesh ? MAX_CLOUD_MESH_VERTICES : MAX_MESH_VERTICES
        max_faces = cloud_mesh ? MAX_CLOUD_MESH_FACES : MAX_MESH_FACES
        unless input_vertices.is_a?(Array) && input_vertices.length.between?(3, max_verts)
          fail_validation("#{path}.vertices must contain 3..#{max_verts} points")
        end
        unless input_faces.is_a?(Array) && input_faces.length.between?(1, max_faces)
          fail_validation("#{path}.faces must contain 1..#{max_faces} triangles or quads")
        end
        vertices = input_vertices.each_with_index.map do |point, index|
          vector(point, "#{path}.vertices[#{index}]", -MAX_DIMENSION_MM, MAX_DIMENSION_MM)
        end
        mins = 3.times.map { |axis| vertices.map { |point| point[axis] }.min }
        maxs = 3.times.map { |axis| vertices.map { |point| point[axis] }.max }
        if 3.times.any? { |axis| maxs[axis] - mins[axis] > MAX_DIMENSION_MM }
          fail_validation("#{path}.mesh exceeds the maximum local dimension")
        end
        # As with every other primitive, position locates the bounding-box center.
        center = 3.times.map { |axis| (mins[axis] + maxs[axis]) / 2.0 }
        vertices = vertices.map { |point| 3.times.map { |axis| point[axis] - center[axis] } }
        faces = []
        seen = {}
        input_faces.each_with_index do |face, index|
          unless face.is_a?(Array) && [3, 4].include?(face.length)
            fail_validation("#{path}.faces[#{index}] must have 3 or 4 vertex indices")
          end
          unless face.all? { |vertex| vertex.is_a?(Integer) && vertex >= 0 && vertex < vertices.length }
            fail_validation("#{path}.faces[#{index}] contains an invalid zero-based vertex index")
          end
          fail_validation("#{path}.faces[#{index}] repeats a vertex") unless face.uniq.length == face.length
          (1...(face.length - 1)).each do |offset|
            triangle = [face[0], face[offset], face[offset + 1]]
            key = triangle.sort
            fail_validation("#{path}.faces[#{index}] duplicates a face") if seen[key]
            seen[key] = true
            if triangle_area_squared(vertices, triangle) < 1.0e-12
              fail_validation("#{path}.faces[#{index}] contains a zero-area triangle")
            end
            faces << triangle
            if faces.length > max_faces
              fail_validation("#{path}.faces exceeds #{max_faces} triangles after triangulation")
            end
          end
        end
        result = { 'vertices' => vertices, 'faces' => faces }
        if part.key?('material_group') && !part['material_group'].nil?
          group_name = label(part['material_group'], "#{path}.material_group")
          fail_validation("#{path}.material_group must be 1..64 characters") if group_name.length > 64
          result['material_group'] = group_name
        end
        if part.key?('uvs') && !part['uvs'].nil?
          result['uvs'] = validate_uvs(part['uvs'], vertices.length, path)
        end
        if part.key?('pbr_textures') && !part['pbr_textures'].nil?
          result['pbr_textures'] = validate_pbr_textures(part['pbr_textures'], path)
        end
        if part.key?('finish')
          allowed = %w[birch_bent birch_straight walnut_bent walnut_straight blackash_bent blackash_straight linen charcoal darkgrey cord_charcoal cord_natural]
          unless allowed.include?(part['finish']) && result['material_group'] && !result['pbr_textures']&.any? && part.fetch('opacity', 1.0) == 1
            fail_validation("#{path}.finish must use a supported opaque material slot")
          end
          result['finish'] = part['finish']
        end
        result
      end

      def validate_uvs(input_uvs, expected_length, path)
        unless input_uvs.is_a?(Array) && input_uvs.length == expected_length
          fail_validation("#{path}.uvs must match vertices length (#{expected_length})")
        end
        input_uvs.each_with_index.map do |uv, index|
          unless uv.is_a?(Array) && uv.length == 2
            fail_validation("#{path}.uvs[#{index}] must have exactly two numbers")
          end
          [
            number(uv[0], "#{path}.uvs[#{index}][0]", -1000.0, 1000.0),
            number(uv[1], "#{path}.uvs[#{index}][1]", -1000.0, 1000.0)
          ]
        end
      end

      def validate_pbr_textures(value, path)
        textures = object(value, "#{path}.pbr_textures")
        only_keys(textures, PBR_TEXTURE_KEYS, "#{path}.pbr_textures")
        clean = {}
        textures.each do |channel, file_path|
          next if file_path.nil?
          unless file_path.is_a?(String) && file_path.length.between?(1, 1024) &&
                 !file_path.match?(/[\x00-\x1f\x7f]/) &&
                 file_path.match?(/\.(png|jpe?g|webp)\z/i)
            fail_validation("#{path}.pbr_textures.#{channel} must be a valid image path")
          end
          clean[channel] = file_path.dup
        end
        clean
      end

      def mesh_budget(part)
        count = part.fetch('segments', DEFAULT_SEGMENTS)
        case part['kind']
        when 'box' then [8, 12]
        when 'cylinder' then [2 * count + 2, 4 * count]
        when 'ellipsoid'
          rings = [count / 2, 4].max
          [2 + count * (rings - 1), 2 * count * (rings - 1)]
        when 'rounded_box'
          subdivisions = (count / 4.0).ceil
          # Conservative upper bounds; shared patch vertices are deduplicated.
          [6 * (2 * subdivisions + 2)**2, 12 * (2 * subdivisions + 1)**2]
        when 'mesh' then [part['vertices'].length, part['faces'].length]
        end
      end

      # Return [vertices_in_mm, zero_based_triangles] for a validated part.
      # Coordinates are local and unrotated.
      def mesh_for(part)
        case part.fetch('kind')
        when 'box' then box_mesh(part.fetch('size'))
        when 'rounded_box' then rounded_box_mesh(part.fetch('size'), part.fetch('radius'), part.fetch('segments'))
        when 'cylinder' then cylinder_mesh(part.fetch('radius'), part.fetch('height'), part.fetch('segments'))
        when 'ellipsoid' then ellipsoid_mesh(part.fetch('size'), part.fetch('segments'))
        when 'mesh' then [part.fetch('vertices'), part.fetch('faces')]
        else fail_validation('unsupported primitive')
        end
      end

      # SketchUp encloses a rotated subgroup's *box* when measuring its
      # parent. Rotating the actual vertices first keeps the parent bounds
      # tight even for rounded cushions. Leave the editable recipe untouched.
      def oriented_mesh_for(part)
        vertices, triangles = mesh_for(part)
        angles = part.fetch('rotation')
        return [vertices, triangles] if angles.all?(&:zero?)

        rx, ry, rz = angles.map { |a| a * Math::PI / 180.0 }
        cx, cy, cz = [rx, ry, rz].map { |a| Math.cos(a) }
        sx, sy, sz = [rx, ry, rz].map { |a| Math.sin(a) }
        oriented = vertices.map do |x, y, z|
          y, z = y * cx - z * sx, y * sx + z * cx
          x, z = x * cy + z * sy, -x * sy + z * cy
          [x * cz - y * sz, x * sz + y * cz, z]
        end
        [oriented, triangles]
      end

      def box_mesh(size)
        x, y, z = size.map { |length| length / 2.0 }
        vertices = [[-x, -y, -z], [x, -y, -z], [x, y, -z], [-x, y, -z],
                    [-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z]]
        faces = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7],
                 [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5],
                 [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]]
        [vertices, faces]
      end

      def cylinder_mesh(radius, height, count)
        vertices = []
        [-height / 2.0, height / 2.0].each do |z|
          count.times do |index|
            angle = 2.0 * Math::PI * index / count
            vertices << [radius * Math.cos(angle), radius * Math.sin(angle), z]
          end
        end
        bottom = vertices.length
        vertices << [0.0, 0.0, -height / 2.0]
        top = vertices.length
        vertices << [0.0, 0.0, height / 2.0]
        faces = []
        count.times do |index|
          following = (index + 1) % count
          faces << [index, following, count + following]
          faces << [index, count + following, count + index]
          faces << [bottom, following, index]
          faces << [top, count + index, count + following]
        end
        [vertices, faces]
      end

      def ellipsoid_mesh(size, count)
        radii = size.map { |length| length / 2.0 }
        latitude_count = [count / 2, 4].max
        vertices = [[0.0, 0.0, radii[2]]]
        (1...latitude_count).each do |latitude|
          polar = Math::PI * latitude / latitude_count
          count.times do |longitude|
            azimuth = 2.0 * Math::PI * longitude / count
            vertices << [radii[0] * Math.sin(polar) * Math.cos(azimuth),
                         radii[1] * Math.sin(polar) * Math.sin(azimuth),
                         radii[2] * Math.cos(polar)]
          end
        end
        bottom = vertices.length
        vertices << [0.0, 0.0, -radii[2]]
        faces = []
        count.times do |index|
          following = (index + 1) % count
          faces << [0, 1 + index, 1 + following]
          (0...(latitude_count - 2)).each do |ring|
            a = 1 + ring * count + index
            b = 1 + ring * count + following
            c = a + count
            d = b + count
            faces << [a, c, d]
            faces << [a, d, b]
          end
          last = 1 + (latitude_count - 2) * count
          faces << [bottom, last + following, last + index]
        end
        [vertices, faces]
      end

      def rounded_box_mesh(size, radius, segments)
        halves = size.map { |length| length / 2.0 }
        core = halves.map { |half| half - radius }
        divisions = (segments / 4.0).ceil
        samples = halves.map do |half|
          negative = (0..divisions).map { |index| -half + radius * index / divisions }
          positive = (0..divisions).map { |index| half - radius + radius * index / divisions }
          (negative + positive).uniq
        end
        vertices = []
        vertex_lookup = {}
        faces = []
        [[0, 1, 2], [1, 2, 0], [2, 0, 1]].each do |axis, u_axis, v_axis|
          [-1, 1].each do |sign|
            grid = samples[u_axis].map do |u|
              samples[v_axis].map do |v|
                point = [0.0, 0.0, 0.0]
                point[axis] = halves[axis] * sign
                point[u_axis] = u
                point[v_axis] = v
                nearest = 3.times.map { |i| [[point[i], -core[i]].max, core[i]].min }
                delta = 3.times.map { |i| point[i] - nearest[i] }
                length = Math.sqrt(delta.inject(0.0) { |sum, value| sum + value * value })
                rounded = 3.times.map { |i| nearest[i] + delta[i] * radius / length }
                key = rounded.map { |value| value.round(9) }
                vertex_lookup.fetch(key) do
                  vertex_lookup[key] = vertices.length
                  vertices << rounded
                  vertices.length - 1
                end
              end
            end
            (0...(grid.length - 1)).each do |i|
              (0...(grid[i].length - 1)).each do |j|
                a, b, c, d = grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]
                if sign.positive?
                  faces << [a, b, c] << [a, c, d]
                else
                  faces << [a, c, b] << [a, d, c]
                end
              end
            end
          end
        end
        [vertices, faces]
      end

      def demo
        wood = [179, 139, 95]
        parts = [{ 'id' => 'top', 'name' => 'Rounded tabletop', 'kind' => 'rounded_box',
                   'size' => [620, 460, 34], 'radius' => 12, 'segments' => 16,
                   'position' => [0, 0, 533], 'color' => wood }]
        [[-245, -165], [245, -165], [245, 165], [-245, 165]].each_with_index do |(x, y), index|
          parts << { 'id' => "leg_#{index + 1}", 'name' => "Leg #{index + 1}", 'kind' => 'cylinder',
                     'radius' => 23, 'height' => 516, 'segments' => 24,
                     'position' => [x, y, 258], 'color' => wood }
        end
        parts << { 'id' => 'lower_shelf', 'name' => 'Rounded lower shelf', 'kind' => 'rounded_box',
                   'size' => [535, 375, 22], 'radius' => 8, 'segments' => 16,
                   'position' => [0, 0, 155], 'color' => [169, 129, 86] }
        validate('version' => VERSION, 'unit' => 'mm', 'name' => 'Rounded side table', 'parts' => parts)
      end

      def object(value, path)
        fail_validation("#{path} must be an object") unless value.is_a?(Hash)
        normalized = {}
        value.each do |key, item|
          unless key.is_a?(String) || key.is_a?(Symbol)
            fail_validation("#{path} keys must be strings")
          end
          string_key = key.to_s
          fail_validation("#{path} contains duplicate key #{string_key}") if normalized.key?(string_key)
          normalized[string_key] = item
        end
        normalized
      end

      def only_keys(value, allowed, path)
        unknown = value.keys - allowed
        fail_validation("#{path} contains unsupported keys: #{unknown.join(', ')}") unless unknown.empty?
      end

      def label(value, path)
        unless value.is_a?(String) && value.length.between?(1, 120) && !value.match?(/[\x00-\x1f\x7f]/)
          fail_validation("#{path} must be a 1..120 character label without control characters")
        end
        value.dup
      end

      def number(value, path, minimum, maximum)
        unless (value.is_a?(Integer) || value.is_a?(Float)) && value.to_f.finite? && value >= minimum && value <= maximum
          fail_validation("#{path} must be a finite number between #{minimum} and #{maximum}")
        end
        value.to_f
      end

      def vector(value, path, minimum, maximum)
        fail_validation("#{path} must have exactly three numbers") unless value.is_a?(Array) && value.length == 3
        value.each_with_index.map { |item, index| number(item, "#{path}[#{index}]", minimum, maximum) }
      end

      def color(value, path)
        vector(value, path, 0, 255).map do |channel|
          fail_validation("#{path} channels must be integers") unless channel == channel.to_i
          channel.to_i
        end
      end

      def segments(value, path)
        unless value.is_a?(Integer) && value.between?(8, 64)
          fail_validation("#{path}.segments must be an integer from 8 to 64")
        end
        # Retain all cardinal directions in circular meshes so their bounding
        # boxes stay centered and match the requested physical dimensions.
        ((value + 3) / 4) * 4
      end

      def triangle_area_squared(vertices, face)
        a, b, c = face.map { |index| vertices[index] }
        u = 3.times.map { |axis| b[axis] - a[axis] }
        v = 3.times.map { |axis| c[axis] - a[axis] }
        cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
        cross.inject(0.0) { |sum, value| sum + value * value } / 4.0
      end

      def fail_validation(message)
        raise ValidationError, message
      end
    end
  end
end
