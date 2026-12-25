# frozen_string_literal: true

module Autosad
  module FurnitureStudio
    module Cloud3D
      # Post-processes raw glTF/GLB meshes into clean, grounded, render-ready SketchUp
      # Recipe v1 furniture models with UV projection and shared material-slot clustering.
      module MeshProcessor
        MAX_PARTS = 96
        MAX_MESH_VERTICES = 30_000
        MAX_MESH_FACES = 60_000
        MAX_TOTAL_VERTICES = 60_000
        MAX_TOTAL_TRIANGLES = 100_000

        DEFAULT_EXTENT_MM = 800.0
        UV_TILE_MM = 500.0
        ASPECT_RATIO_WARNING_THRESHOLD = 1.15
        PRE_SCALE_MIN_AREA_SQ = 1.0e-16
        MM_MIN_AREA_SQ = 1.0e-10
        DEFAULT_COLOR = [199, 199, 199].freeze
        SLOT_PALETTE = [
          [176, 146, 114].freeze, # Warm oak
          [124, 146, 130].freeze, # Sage upholstery
          [144, 152, 164].freeze, # Cool slate
          [194, 178, 152].freeze, # Warm linen
          [128, 122, 118].freeze, # Charcoal metal
          [172, 134, 118].freeze, # Terracotta
          [138, 156, 170].freeze, # Steel blue
          [166, 162, 132].freeze  # Olive sand
        ].freeze
        ALLOWED_PBR_KEYS = %w[base_color metallic roughness normal].freeze

        GENERIC_MATERIAL_NAME = /\A(material|mat|default|unnamed|mesh|object|scene|pbr|principled|lambert|phong|standard|shader|surface|node|group|part)[_\s\-\.#]*\d*\z/i

        module_function

        def process(parsed, name: '雲端 3D 家具', dimensions: {}, include_pbr_textures: false, color_threshold: 32.0)
          raw_parts = extract_raw_parts(parsed)

          # Step 1: Clean each part mesh (degenerate/duplicate face removal + vertex compaction)
          cleaned = []
          raw_parts.each do |raw|
            part = clean_raw_part(raw, PRE_SCALE_MIN_AREA_SQ)
            cleaned << part if part
          end
          raise ArgumentError, 'No valid mesh geometry found after cleaning' if cleaned.empty?

          # Step 2: Scale & Ground to mm (XY centered at 0, global min_z == 0)
          aabb = compute_global_aabb(cleaned)
          sx, sy, sz, aspect_ratio_warning = compute_scale_factors(aabb, dimensions)
          cx_global = (aabb[:min_x] + aabb[:max_x]) / 2.0
          cy_global = (aabb[:min_y] + aabb[:max_y]) / 2.0
          min_z_global = aabb[:min_z]

          scaled_parts = []
          cleaned.each do |part|
            scaled_vertices = part[:vertices].map do |x, y, z|
              [
                (x - cx_global) * sx,
                (y - cy_global) * sy,
                (z - min_z_global) * sz
              ]
            end
            rescaled = part.merge(vertices: scaled_vertices)
            recleaned = filter_and_compact_part(rescaled, MM_MIN_AREA_SQ)
            scaled_parts << recleaned if recleaned
          end
          raise ArgumentError, 'No valid mesh geometry remained after scaling to mm' if scaled_parts.empty?

          # Re-ground and re-center in case degenerate triangles at the boundary were pruned
          final_aabb = compute_global_aabb(scaled_parts)
          dx = (final_aabb[:min_x] + final_aabb[:max_x]) / 2.0
          dy = (final_aabb[:min_y] + final_aabb[:max_y]) / 2.0
          dz = final_aabb[:min_z]
          if dx.abs > 1.0e-9 || dy.abs > 1.0e-9 || dz.abs > 1.0e-9
            scaled_parts.each do |part|
              part[:vertices] = part[:vertices].map { |x, y, z| [x - dx, y - dy, z - dz] }
            end
            final_aabb = compute_global_aabb(scaled_parts)
          end

          # Step 3: Fallback Box-Projection UVs (500 mm tile)
          had_fallback_uv = false
          scaled_parts.each do |part|
            if part[:uvs].nil? || part[:uvs].length != part[:vertices].length
              part[:uvs] = generate_box_projection_uvs(part[:vertices], part[:faces])
              had_fallback_uv = true
            end
          end

          # Step 4: Material Slot Clustering (keep every part independent, share material_group)
          clusters = cluster_materials(
            scaled_parts,
            include_pbr_textures: include_pbr_textures,
            color_threshold: color_threshold.to_f
          )

          # Step 6a: Part count budget enforcement (merge smallest excess parts by material_group)
          if scaled_parts.length > MAX_PARTS
            scaled_parts = merge_excess_parts(scaled_parts, MAX_PARTS)
          end

          # Assign final clean IDs and names
          recipe_parts = []
          total_vertices = 0
          total_triangles = 0
          group_members = {}

          # Step 5: Recenter each part locally (matching Recipe contract)
          scaled_parts.each_with_index do |part, index|
            part_id = format('part_%02d', index + 1)
            part_name = sanitize_label(part[:name], format('零件 %02d', index + 1), max_len: 120)

            p_aabb = compute_part_aabb(part[:vertices])
            cx = (p_aabb[:min_x] + p_aabb[:max_x]) / 2.0
            cy = (p_aabb[:min_y] + p_aabb[:max_y]) / 2.0
            cz = (p_aabb[:min_z] + p_aabb[:max_z]) / 2.0
            local_vertices = part[:vertices].map { |x, y, z| [x - cx, y - cy, z - cz] }

            recipe_part = {
              'id' => part_id,
              'name' => part_name,
              'kind' => 'mesh',
              'position' => [normalize_zero(cx), normalize_zero(cy), normalize_zero(cz)],
              'rotation' => [0.0, 0.0, 0.0],
              'color' => part[:color].dup,
              'material_group' => part[:material_group],
              'vertices' => local_vertices,
              'faces' => part[:faces],
              'uvs' => part[:uvs]
            }

            if part[:opacity] < 0.999
              recipe_part['opacity'] = part[:opacity].clamp(0.05, 1.0).round(4)
            end

            if include_pbr_textures && !part[:pbr_textures].empty?
              recipe_part['pbr_textures'] = part[:pbr_textures].dup
            end

            recipe_parts << recipe_part
            total_vertices += local_vertices.length
            total_triangles += part[:faces].length

            group_members[part[:material_group]] ||= []
            group_members[part[:material_group]] << recipe_part
          end

          # Step 6b: Build material_groups summary & stats
          material_groups = build_material_group_summary(clusters, group_members, include_pbr_textures)

          recipe = {
            'version' => 1,
            'unit' => 'mm',
            'name' => sanitize_label(name, '雲端 3D 家具', max_len: 120),
            'parts' => recipe_parts
          }

          bottom_mm = normalize_zero(final_aabb[:min_z]).round(4)
          stats = {
            part_count: recipe_parts.length,
            material_group_count: material_groups.length,
            total_vertices: total_vertices,
            total_triangles: total_triangles,
            dimensions_mm: {
              width: (final_aabb[:max_x] - final_aabb[:min_x]).round(2),
              depth: (final_aabb[:max_y] - final_aabb[:min_y]).round(2),
              height: (final_aabb[:max_z] - final_aabb[:min_z]).round(2)
            },
            bottom_mm: bottom_mm,
            original_extents: %i[x y z].map { |axis| aabb[:"max_#{axis}"] - aabb[:"min_#{axis}"] },
            scale_factors: [sx, sy, sz],
            aspect_ratio_warning: aspect_ratio_warning,
            had_fallback_uv: had_fallback_uv
          }

          {
            recipe: recipe,
            stats: stats,
            material_groups: material_groups
          }
        end

        def cluster_materials(parts, include_pbr_textures: false, color_threshold: 32.0)
          if untextured_uniform_parts?(parts)
            return cluster_by_structural_symmetry(parts)
          end

          clusters = []

          parts.each do |part|
            best_cluster = nil
            best_priority = 99
            best_dist = Float::INFINITY

            clusters.each do |cluster|
              # Rule 1: Exact same non-nil material_index AND same pbr_textures
              if !part[:material_index].nil? &&
                 cluster[:material_keys].include?([part[:material_index], part[:pbr_textures]])
                best_cluster = cluster
                best_priority = 0
                best_dist = 0.0
                break
              end

              next if best_priority.zero?

              # Rule 2: Perceptual RGB distance & opacity tolerance, respecting distinct textures
              if include_pbr_textures && part[:pbr_textures] != cluster[:raw_pbr_textures]
                next
              end

              next if (part[:opacity] - cluster[:rep_opacity]).abs > 0.1

              dist = rgb_distance(part[:color], cluster[:rep_color])
              if dist <= color_threshold && dist < best_dist
                best_cluster = cluster
                best_priority = 1
                best_dist = dist
              end
            end

            if best_cluster
              best_cluster[:parts] << part
              unless part[:material_index].nil?
                best_cluster[:material_keys] << [part[:material_index], part[:pbr_textures]]
              end
              best_cluster[:material_names] << part[:material_name] if part[:material_name]
              update_cluster_representative(best_cluster)
            else
              clusters << {
                parts: [part],
                material_keys: part[:material_index].nil? ? [] : [[part[:material_index], part[:pbr_textures]]],
                material_names: part[:material_name] ? [part[:material_name]] : [],
                raw_pbr_textures: part[:pbr_textures].dup,
                rep_color: part[:color].map(&:to_f),
                rep_opacity: part[:opacity].to_f
              }
            end
          end

          clusters.each_with_index do |cluster, index|
            base_label = format('材質 %02d', index + 1)
            meaningful_name = cluster[:material_names].find { |m| meaningful_material_name?(m) }
            label = if meaningful_name
                      clean_name = sanitize_label(meaningful_name, '', max_len: 50)
                      clean_name.empty? ? base_label : sanitize_label("#{base_label} · #{clean_name}", base_label, max_len: 64)
                    else
                      base_label
                    end
            cluster[:label] = label
            cluster[:parts].each { |part| part[:material_group] = label }
          end

          clusters
        end

        def untextured_uniform_parts?(parts)
          parts.length > 1 && parts.all? do |p|
            p[:material_index].nil? &&
              (p[:pbr_textures].nil? || p[:pbr_textures].empty?) &&
              p[:color] == DEFAULT_COLOR
          end
        end

        def cluster_by_structural_symmetry(parts)
          global = compute_global_aabb(parts)
          gw = [global[:max_x] - global[:min_x], 1.0].max
          gd = [global[:max_y] - global[:min_y], 1.0].max
          gh = [global[:max_z] - global[:min_z], 1.0].max

          metrics = parts.map do |part|
            b = compute_part_aabb(part[:vertices])
            {
              part: part,
              cx: (b[:min_x] + b[:max_x]) / 2.0,
              cy: (b[:min_y] + b[:max_y]) / 2.0,
              cz: (b[:min_z] + b[:max_z]) / 2.0,
              sx: [b[:max_x] - b[:min_x], 1.0].max,
              sy: [b[:max_y] - b[:min_y], 1.0].max,
              sz: [b[:max_z] - b[:min_z], 1.0].max
            }
          end

          clusters = []
          metrics.each do |m|
            matched = clusters.find do |c|
              c[:metrics].any? do |other|
                x_mirrored = (m[:cx] + other[:cx]).abs <= gw * 0.14 &&
                             (m[:cx].abs > gw * 0.06 || other[:cx].abs > gw * 0.06)
                y_close = (m[:cy] - other[:cy]).abs <= gd * 0.16
                z_close = (m[:cz] - other[:cz]).abs <= gh * 0.16
                span_match = ([m[:sx], other[:sx]].max / [m[:sx], other[:sx]].min <= 1.35) &&
                             ([m[:sy], other[:sy]].max / [m[:sy], other[:sy]].min <= 1.35) &&
                             ([m[:sz], other[:sz]].max / [m[:sz], other[:sz]].min <= 1.35)
                x_mirrored && y_close && z_close && span_match
              end
            end

            if matched
              matched[:parts] << m[:part]
              matched[:metrics] << m
            else
              clusters << {
                parts: [m[:part]],
                metrics: [m],
                material_keys: [],
                material_names: [],
                raw_pbr_textures: {},
                rep_opacity: m[:part][:opacity].to_f
              }
            end
          end

          clusters.each_with_index do |cluster, index|
            label = format('材質 %02d', index + 1)
            swatch = SLOT_PALETTE[index % SLOT_PALETTE.length].dup
            cluster[:label] = label
            cluster[:rep_color] = swatch.map(&:to_f)
            cluster[:parts].each do |part|
              part[:material_group] = label
              part[:color] = swatch.dup
            end
          end

          clusters
        end

        def extract_raw_parts(parsed)
          if parsed.is_a?(Hash)
            parts = parsed[:parts] || parsed['parts']
            return parts if parts.is_a?(Array)
          elsif parsed.is_a?(Array)
            return parsed
          end
          []
        end

        def clean_raw_part(raw, min_area_sq)
          return nil unless raw.is_a?(Hash)

          raw_vertices = fetch_key(raw, :vertices)
          raw_faces = fetch_key(raw, :faces)
          return nil unless raw_vertices.is_a?(Array) && raw_vertices.length >= 3
          return nil unless raw_faces.is_a?(Array) && !raw_faces.empty?

          vertices = raw_vertices.map do |pt|
            if pt.is_a?(Array) && pt.length >= 3
              x = pt[0].to_f
              y = pt[1].to_f
              z = pt[2].to_f
              (x.finite? && y.finite? && z.finite?) ? [x, y, z] : nil
            end
          end

          raw_uvs = fetch_key(raw, :uvs)
          uvs = if raw_uvs.is_a?(Array) && raw_uvs.length == vertices.length
                  valid = raw_uvs.all? do |uv|
                    uv.is_a?(Array) && uv.length >= 2 && uv[0].to_f.finite? && uv[1].to_f.finite?
                  end
                  valid ? raw_uvs.map { |uv| [uv[0].to_f, uv[1].to_f] } : nil
                end

          # Expand any quads to triangles and normalize face list
          triangles = []
          raw_faces.each do |face|
            next unless face.is_a?(Array)

            if face.length == 3
              triangles << face
            elsif face.length == 4
              triangles << [face[0], face[1], face[2]]
              triangles << [face[0], face[2], face[3]]
            end
          end

          part = {
            name: fetch_key(raw, :name),
            material_index: fetch_key(raw, :material_index),
            material_name: fetch_key(raw, :material_name),
            color: normalize_color(fetch_key(raw, :color)),
            opacity: normalize_opacity(fetch_key(raw, :opacity)),
            pbr_textures: normalize_pbr_textures(fetch_key(raw, :pbr_textures)),
            vertices: vertices,
            uvs: uvs,
            faces: triangles
          }

          filter_and_compact_part(part, min_area_sq)
        end

        def filter_and_compact_part(part, min_area_sq)
          vertices = part[:vertices]
          uvs = part[:uvs]
          vertex_count = vertices.length
          seen = {}
          valid_faces = []

          part[:faces].each do |face|
            next unless face.is_a?(Array) && face.length == 3

            a, b, c = face
            next unless a.is_a?(Integer) && b.is_a?(Integer) && c.is_a?(Integer)
            next unless a >= 0 && a < vertex_count && b >= 0 && b < vertex_count && c >= 0 && c < vertex_count
            next if a == b || b == c || a == c

            va = vertices[a]
            vb = vertices[b]
            vc = vertices[c]
            next if va.nil? || vb.nil? || vc.nil?

            key = [a, b, c].sort
            next if seen[key]
            next if triangle_area_squared(va, vb, vc) < min_area_sq

            seen[key] = true
            valid_faces << [a, b, c]
          end

          return nil if valid_faces.empty?

          # Compact unused vertices (remapping vertices, uvs, and faces together)
          remap = {}
          new_vertices = []
          new_uvs = uvs ? [] : nil
          new_faces = Array.new(valid_faces.length)

          valid_faces.each_with_index do |(a, b, c), f_idx|
            na = remap[a]
            if na.nil?
              na = new_vertices.length
              remap[a] = na
              new_vertices << vertices[a]
              new_uvs << uvs[a] if new_uvs
            end

            nb = remap[b]
            if nb.nil?
              nb = new_vertices.length
              remap[b] = nb
              new_vertices << vertices[b]
              new_uvs << uvs[b] if new_uvs
            end

            nc = remap[c]
            if nc.nil?
              nc = new_vertices.length
              remap[c] = nc
              new_vertices << vertices[c]
              new_uvs << uvs[c] if new_uvs
            end

            new_faces[f_idx] = [na, nb, nc]
          end

          return nil if new_vertices.length < 3

          part.merge(vertices: new_vertices, uvs: new_uvs, faces: new_faces)
        end

        def compute_global_aabb(parts)
          min_x = Float::INFINITY
          min_y = Float::INFINITY
          min_z = Float::INFINITY
          max_x = -Float::INFINITY
          max_y = -Float::INFINITY
          max_z = -Float::INFINITY

          parts.each do |part|
            part[:vertices].each do |x, y, z|
              min_x = x if x < min_x
              min_y = y if y < min_y
              min_z = z if z < min_z
              max_x = x if x > max_x
              max_y = y if y > max_y
              max_z = z if z > max_z
            end
          end

          { min_x: min_x, max_x: max_x, min_y: min_y, max_y: max_y, min_z: min_z, max_z: max_z }
        end

        def compute_part_aabb(vertices)
          min_x = Float::INFINITY
          min_y = Float::INFINITY
          min_z = Float::INFINITY
          max_x = -Float::INFINITY
          max_y = -Float::INFINITY
          max_z = -Float::INFINITY

          vertices.each do |x, y, z|
            min_x = x if x < min_x
            min_y = y if y < min_y
            min_z = z if z < min_z
            max_x = x if x > max_x
            max_y = y if y > max_y
            max_z = z if z > max_z
          end

          { min_x: min_x, max_x: max_x, min_y: min_y, max_y: max_y, min_z: min_z, max_z: max_z }
        end

        def compute_scale_factors(aabb, dimensions)
          dims = dimensions.is_a?(Hash) ? dimensions : {}
          curr = {
            width: aabb[:max_x] - aabb[:min_x],
            depth: aabb[:max_y] - aabb[:min_y],
            height: aabb[:max_z] - aabb[:min_z]
          }

          targets = {}
          %i[width depth height].each do |axis|
            val = parse_positive_dimension(dims[axis] || dims[axis.to_s])
            targets[axis] = val if val && curr[axis] > 1.0e-9
          end

          case targets.length
          when 0
            max_extent = [curr[:width], curr[:depth], curr[:height]].max
            raise ArgumentError, 'Mesh has zero spatial extent' unless max_extent > 1.0e-9

            s = DEFAULT_EXTENT_MM / max_extent
            sx = sy = sz = s
          when 1
            axis, target = targets.first
            s = target / curr[axis]
            sx = sy = sz = s
          when 2
            axis_scales = {}
            targets.each { |axis, target| axis_scales[axis] = target / curr[axis] }
            s1, s2 = axis_scales.values
            geo_mean = Math.sqrt(s1 * s2)
            sx = axis_scales.fetch(:width, geo_mean)
            sy = axis_scales.fetch(:depth, geo_mean)
            sz = axis_scales.fetch(:height, geo_mean)
          else
            sx = targets[:width] / curr[:width]
            sy = targets[:depth] / curr[:depth]
            sz = targets[:height] / curr[:height]
          end

          factors = [sx, sy, sz]
          ratio = factors.max / factors.min
          warning = if ratio > ASPECT_RATIO_WARNING_THRESHOLD
                      format('非等比縮放比例達 %.2fx（超過 %.2fx），可能造成幾何比例變形', ratio, ASPECT_RATIO_WARNING_THRESHOLD)
                    end

          [sx, sy, sz, warning]
        end

        def generate_box_projection_uvs(vertices, faces)
          normals = Array.new(vertices.length) { [0.0, 0.0, 0.0] }

          faces.each do |a, b, c|
            va = vertices[a]
            vb = vertices[b]
            vc = vertices[c]
            ux = vb[0] - va[0]
            uy = vb[1] - va[1]
            uz = vb[2] - va[2]
            vx = vc[0] - va[0]
            vy = vc[1] - va[1]
            vz = vc[2] - va[2]
            nx = uy * vz - uz * vy
            ny = uz * vx - ux * vz
            nz = ux * vy - uy * vx

            na = normals[a]
            na[0] += nx; na[1] += ny; na[2] += nz
            nb = normals[b]
            nb[0] += nx; nb[1] += ny; nb[2] += nz
            nc = normals[c]
            nc[0] += nx; nc[1] += ny; nc[2] += nz
          end

          vertices.each_with_index.map do |(x, y, z), i|
            nx, ny, nz = normals[i]
            ax = nx.abs
            ay = ny.abs
            az = nz.abs

            u, v = if az >= ax && az >= ay
                     [x / UV_TILE_MM, y / UV_TILE_MM]
                   elsif ay >= ax
                     [x / UV_TILE_MM, z / UV_TILE_MM]
                   else
                     [y / UV_TILE_MM, z / UV_TILE_MM]
                   end

            [u.finite? ? u : 0.0, v.finite? ? v : 0.0]
          end
        end

        def merge_excess_parts(parts, max_parts)
          working = parts.dup

          while working.length > max_parts
            pair = find_smallest_merge_pair(working, same_group: true) ||
                   find_smallest_merge_pair(working, same_group: false)
            break unless pair

            idx_a, idx_b = pair
            part_a = working[idx_a]
            part_b = working[idx_b]

            # Keep larger part's metadata
            keep_idx, drop_idx = if part_a[:faces].length >= part_b[:faces].length
                                   [idx_a, idx_b]
                                 else
                                   [idx_b, idx_a]
                                 end

            target = working[keep_idx]
            other = working[drop_idx]
            v_offset = target[:vertices].length

            merged = target.merge(
              vertices: target[:vertices] + other[:vertices],
              uvs: target[:uvs] + other[:uvs],
              faces: target[:faces] + other[:faces].map { |a, b, c| [a + v_offset, b + v_offset, c + v_offset] }
            )

            working[keep_idx] = merged
            working.delete_at(drop_idx)
          end

          working
        end

        def find_smallest_merge_pair(parts, same_group:)
          best_pair = nil
          best_cost = Float::INFINITY

          if same_group
            by_group = {}
            parts.each_with_index do |part, idx|
              by_group[part[:material_group]] ||= []
              by_group[part[:material_group]] << idx
            end

            by_group.each_value do |indices|
              next if indices.length < 2

              sorted = indices.sort_by { |i| [parts[i][:faces].length, parts[i][:vertices].length] }
              # Check cheapest valid pair in this group
              sorted.each_with_index do |i1, pos|
                ((pos + 1)...sorted.length).each do |pos2|
                  i2 = sorted[pos2]
                  v_sum = parts[i1][:vertices].length + parts[i2][:vertices].length
                  f_sum = parts[i1][:faces].length + parts[i2][:faces].length
                  next if v_sum > MAX_MESH_VERTICES || f_sum > MAX_MESH_FACES

                  if f_sum < best_cost
                    best_cost = f_sum
                    best_pair = [i1, i2]
                  end
                  break
                end
              end
            end
          else
            sorted = (0...parts.length).sort_by { |i| [parts[i][:faces].length, parts[i][:vertices].length] }
            sorted.each_with_index do |i1, pos|
              ((pos + 1)...sorted.length).each do |pos2|
                i2 = sorted[pos2]
                v_sum = parts[i1][:vertices].length + parts[i2][:vertices].length
                f_sum = parts[i1][:faces].length + parts[i2][:faces].length
                next if v_sum > MAX_MESH_VERTICES || f_sum > MAX_MESH_FACES

                return [i1, i2]
              end
            end
          end

          best_pair
        end

        def build_material_group_summary(clusters, group_members, include_pbr_textures)
          summaries = []
          clusters.each do |cluster|
            label = cluster[:label]
            members = group_members[label]
            next if members.nil? || members.empty?

            avg_color = 3.times.map do |c|
              (members.sum { |m| m['color'][c] }.to_f / members.length).round.clamp(0, 255)
            end
            avg_opacity = (members.sum { |m| m.fetch('opacity', 1.0) }.to_f / members.length).round(4)
            has_textures = include_pbr_textures && members.any? { |m| m.key?('pbr_textures') && !m['pbr_textures'].empty? }

            summaries << {
              name: label,
              color: avg_color,
              opacity: avg_opacity,
              part_ids: members.map { |m| m['id'] },
              part_count: members.length,
              has_textures: has_textures
            }
          end
          summaries
        end

        def update_cluster_representative(cluster)
          count = cluster[:parts].length.to_f
          cluster[:rep_color] = 3.times.map do |axis|
            cluster[:parts].sum { |p| p[:color][axis] } / count
          end
          cluster[:rep_opacity] = cluster[:parts].sum { |p| p[:opacity] } / count
        end

        def rgb_distance(c1, c2)
          dr = c1[0] - c2[0]
          dg = c1[1] - c2[1]
          db = c1[2] - c2[2]
          Math.sqrt(dr * dr + dg * dg + db * db)
        end

        def triangle_area_squared(a, b, c)
          ux = b[0] - a[0]
          uy = b[1] - a[1]
          uz = b[2] - a[2]
          vx = c[0] - a[0]
          vy = c[1] - a[1]
          vz = c[2] - a[2]
          cx = uy * vz - uz * vy
          cy = uz * vx - ux * vz
          cz = ux * vy - uy * vx
          (cx * cx + cy * cy + cz * cz) / 4.0
        end

        def parse_positive_dimension(value)
          return nil if value.nil?

          num = if value.is_a?(Integer) || value.is_a?(Float)
                  value.to_f
                elsif value.is_a?(String) && !value.strip.empty?
                  Float(value.strip)
                end
          return nil unless num && num.finite? && num.positive?

          num
        rescue ArgumentError
          nil
        end

        def normalize_color(color)
          return DEFAULT_COLOR.dup unless color.is_a?(Array) && color.length >= 3

          3.times.map do |i|
            v = color[i].to_f
            v.finite? ? v.round.clamp(0, 255) : DEFAULT_COLOR[i]
          end
        end

        def normalize_opacity(opacity)
          return 1.0 if opacity.nil?

          v = opacity.to_f
          v.finite? ? v.clamp(0.05, 1.0) : 1.0
        end

        def normalize_pbr_textures(textures)
          return {} unless textures.is_a?(Hash)

          clean = {}
          textures.each do |k, v|
            key = k.to_s
            next unless ALLOWED_PBR_KEYS.include?(key)
            next unless v.is_a?(String) && !v.strip.empty?

            clean[key] = v
          end
          clean
        end

        def meaningful_material_name?(name)
          return false unless name.is_a?(String)

          stripped = name.gsub(/[\x00-\x1f\x7f]/, '').strip
          return false if stripped.empty?

          !stripped.match?(GENERIC_MATERIAL_NAME)
        end

        def sanitize_label(value, fallback, max_len: 120)
          str = value.is_a?(String) ? value.gsub(/[\x00-\x1f\x7f]/, '').strip : ''
          str = fallback if str.empty?
          str.length > max_len ? str[0, max_len].strip : str
        end

        def normalize_zero(value)
          value.abs < 1.0e-12 ? 0.0 : value
        end

        def fetch_key(hash, sym)
          hash.key?(sym) ? hash[sym] : hash[sym.to_s]
        end
      end
    end
  end
end
