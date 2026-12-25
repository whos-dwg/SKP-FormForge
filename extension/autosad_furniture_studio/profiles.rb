# frozen_string_literal: true

require_relative 'recipe'
require_relative 'surfaces'

module Autosad
  module FurnitureStudio
    # Compact AI input only. Saved workspaces and the preview continue to
    # consume ordinary version 1 recipes, with one group per repeated part.
    module Profiles
      module_function

      # limit: decoded AI replies may exceed the part cap here and are joined afterwards.
      def expand(raw, limit: Recipe::MAX_PARTS)
        return raw unless raw.is_a?(Hash) && raw['parts'].is_a?(Array)
        parts = raw['parts']
        return raw unless parts.any? { |p| p.is_a?(Hash) && (%w[lathe rail loft].include?(p['kind']) || p.key?('radial_count') || p.key?('linear_count')) }

        check(parts.length.between?(1, limit), '零件數超出範圍')
        result = []
        vertices = triangles = 0
        parts.each_with_index do |source, i|
          path = "parts[#{i}]"
          part = Recipe.object(source, path)
          step = nil
          if part.key?('linear_count')
            check(!part.key?('radial_count'), "#{path} 不可同時使用直線排列與環列")
            count = integer(part.delete('linear_count'), 2, limit, path)
            step = Recipe.vector(part.delete('step'), "#{path}.step", -20_000, 20_000)
            check(step.any? { |v| v.abs >= 0.1 }, "#{path} 重複件不可完全重合")
          else
            count = integer(part.fetch('radial_count', 1), 1, limit, path)
            part.delete('radial_count')
          end
          check(result.length + count <= limit, "#{path} 排列後超過零件上限")
          shape = case part['kind']
                  when 'lathe' then lathe(part, path)
                  when 'rail' then rail(part, path)
                  when 'loft' then Surfaces.loft(part, path)
                  end
          clean = Recipe.validate_part(shape || part, i)
          vs, fs = Recipe.mesh_budget(clean)
          vertices += vs * count
          triangles += fs * count
          check(vertices <= Recipe::MAX_TOTAL_VERTICES && triangles <= Recipe::MAX_TOTAL_TRIANGLES,
                "#{path} 排列後超過幾何上限，請降低分段或重複數")
          result << clean
          (1...count).each do |k|
            degrees = step ? 0 : 360.0 * k / count
            angle = degrees * Math::PI / 180
            c = Math.cos(angle)
            s = Math.sin(angle)
            x, y, z = clean['position']
            rx, ry, rz = clean['rotation']
            pos = step ? clean['position'].zip(step).map { |v, d| v + d * k } : [x * c - y * s, x * s + y * c, z]
            result << clean.merge('id' => "#{clean['id']}_#{k + 1}", 'name' => "#{clean['name']} #{k + 1}",
                                  'position' => pos,
                                  'rotation' => [rx, ry, rz + degrees])
          end
        end
        raw.merge('parts' => result)
      end

      def check(ok, message)
        raise Recipe::ValidationError, message unless ok
      end

      def integer(value, lo, hi, path)
        check(value.is_a?(Integer) && value.between?(lo, hi), "#{path} 需要 #{lo} 至 #{hi} 的整數")
        value
      end

      def pairs(value, path, positive)
        check(value.is_a?(Array) && value.size.between?(2, 64), "#{path} 需要 2 至 64 個剖面點")
        value.map do |p|
          check(p.is_a?(Array) && p.length == 2, "#{path} 每點需有兩個座標")
          [Recipe.number(p[0], path, positive ? 0.1 : -20_000, 20_000), Recipe.number(p[1], path, -20_000, 20_000)]
        end
      end

      def lathe(part, path)
        Recipe.only_keys(part, Recipe::COMMON_KEYS + %w[profile segments flutes amplitude bore inner_profile pocket], path)
        points = pairs(part['profile'], path, true)
        check(points.last[1] > points.first[1], "#{path} 剖面高度須由下至上")
        points.each_cons(2) do |a, b|
          check(b[1] >= a[1] && a != b, "#{path} 剖面不可重複或向下折返")
        end
        points.each_cons(3) do |a, b, c|
          check(a[1] != c[1] || (b[0] - a[0]) * (c[0] - b[0]) > 0, "#{path} 水平剖面不可重疊")
        end
        # End rings close toward the axis (or the bore). A coplanar lip
        # may only extend away from that cap, never double back over it.
        [points.first(2), points.last(2).reverse].each do |a, b|
          check(a[1] != b[1] || a[0] < b[0], "#{path} 水平剖面與端面重疊")
        end
        count = integer(part.fetch('segments', 96), 8, 512, path)
        flutes = integer(part.fetch('flutes', 0), 0, 96, path)
        depth = Recipe.number(part.fetch('amplitude', 0), path, 0, 5000)
        bore = Recipe.number(part.fetch('bore', 0), path, 0, 9999)
        check((flutes.zero? && depth.zero?) || (flutes >= 2 && depth.positive?), "#{path} 褶數與振幅須成對指定")
        check(points.all? { |r, _| r - depth > bore && r + depth <= 10_000 }, "#{path} 剖面半徑超出範圍或穿過內孔")
        # Sample complete waves, including the crests and troughs.
        stride = flutes.zero? ? 4 : 2 * flutes
        count = [((count + stride - 1) / stride) * stride, flutes * 6].max
        outer_count = points.size
        outer_start = 0
        pocket = part['pocket']
        if part.key?('pocket')
          check(%w[top bottom].include?(pocket) && part.key?('inner_profile'), "#{path} 盲孔須指定開口端和內剖面")
        end
        if part.key?('inner_profile')
          check(!part.key?('bore'), "#{path} 內剖面和直孔僅可指定一項")
          inner = pairs(part['inner_profile'], path, true)
          lower = inner.first[1] - points.first[1]
          upper = points.last[1] - inner.last[1]
          check((pocket == 'top' ? lower.positive? : lower.zero?) &&
                (pocket == 'bottom' ? upper.positive? : upper.zero?) &&
                inner.each_cons(2).all? { |a, b| a[1] < b[1] }, "#{path} 內剖面開口高度不符或非嚴格遞增")
          # Between consecutive breakpoints of either profile the wall
          # thickness is linear. Check both sets, including any outer steps.
          points.each do |r, z|
            next unless z.between?(inner.first[1], inner.last[1])
            check(r - depth > radius_at(inner, z), "#{path} 外剖面穿過內壁")
          end
          inner.each do |r, z|
            check(r < radius_at(points, z) - depth, "#{path} 內壁穿過外剖面")
          end
          if pocket == 'bottom'
            outer_start = inner.size
            points = inner.reverse + points
          else
            points += inner.reverse
          end
        elsif bore.positive?
          points += [[bore, points.last[1]], [bore, points.first[1]]]
        end
        closed = !pocket && points.size > outer_count
        budget(points.size, count, closed, path)
        rings = points.each_with_index.map do |(r, z), j|
          Array.new(count) do |i|
            a = i * 2.0 * Math::PI / count
            radius = (j - outer_start).between?(0, outer_count - 1) ? r + depth * Math.cos(flutes * a) : r
            [radius * Math.cos(a), radius * Math.sin(a), z]
          end
        end
        stitch(part, rings, closed)
      end

      def radius_at(points, z)
        a, b = points.each_cons(2).find { |p, q| p[1] < q[1] && z.between?(p[1], q[1]) }
        a[0] + (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1])
      end

      # A planar sweep with tangent-aligned sections. Local +Y remains the
      # width direction, so a bent strip never twists as the path turns.
      def rail(part, path)
        Recipe.only_keys(part, Recipe::COMMON_KEYS + %w[path radius width thickness segments], path)
        points = pairs(part['path'], path, false)
        if part.key?('radius')
          check(!part.key?('width') && !part.key?('thickness'), "#{path} 請選圓管或矩形截面其中一種")
          r = Recipe.number(part['radius'], path, 0.1, 10_000)
          n = Recipe.segments(part.fetch('segments', 16), path)
          section = Array.new(n) { |i| a = i * 2.0 * Math::PI / n; [r * Math.cos(a), r * Math.sin(a)] }
        else
          check(!part.key?('segments'), "#{path} 矩形截面不需要分段")
          x = Recipe.number(part['thickness'], path, 0.1, 20_000) / 2
          y = Recipe.number(part['width'], path, 0.1, 20_000) / 2
          section = [[x, y], [-x, y], [-x, -y], [x, -y]]
        end
        budget(points.size, section.size, false, path)
        tangents = points.each_cons(2).map do |a, b|
          unit(b[0] - a[0], b[1] - a[1], path)
        end
        points.each_cons(2).with_index do |(a, b), i|
          points.drop(i + 2).each_cons(2) do |c, d|
            check(!intersect?(a, b, c, d), "#{path} 路徑不可自交")
          end
        end
        rings = points.each_with_index.map do |(x, z), i|
          a = tangents[[i - 1, 0].max]
          b = tangents[i] || a
          dx, dz = unit(a[0] + b[0], a[1] + b[1], path)
          section.map { |u, v| [x + dz * u, v, z - dx * u] }
        end
        rings.each_cons(2).with_index do |(a, b), i|
          dx, dz = tangents[i]
          check(a.zip(b).all? { |u, v| (v[0] - u[0]) * dx + (v[2] - u[2]) * dz > 0 },
                "#{path} 彎曲半徑過小，截面相交")
        end
        stitch(part, rings, false)
      end

      def intersect?(a, b, c, d)
        # The extent check also handles collinear, disjoint segments.
        2.times do |i|
          lo, hi = [a[i], b[i]].minmax
          return false if [c[i], d[i]].min > hi || [c[i], d[i]].max < lo
        end
        side = lambda { |p, q, r| (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]) }
        side.call(a, b, c) * side.call(a, b, d) <= 0 && side.call(c, d, a) * side.call(c, d, b) <= 0
      end

      def unit(x, z, path)
        d = Math.hypot(x, z)
        check(d > 1.0e-6, "#{path} 路徑不可重複或反向折返")
        [x / d, z / d]
      end

      def budget(rows, n, closed, path)
        check(rows * n + (closed ? 0 : 2) <= Recipe::MAX_MESH_VERTICES && 2 * rows * n <= Recipe::MAX_MESH_FACES,
              "#{path} 剖面網格過密，請減少分段或剖面點")
      end

      def stitch(part, rings, closed)
        n = rings.first.size
        vertices = rings.flatten(1)
        faces = []
        (closed ? rings.size : rings.size - 1).times do |j|
          start = j * n
          stop = (j + 1) % rings.size * n
          n.times do |i|
            k = (i + 1) % n
            faces << [start + i, start + k, stop + k] << [start + i, stop + k, stop + i]
          end
        end
        unless closed
          bottom = vertices.size
          last = bottom - n
          [rings.first, rings.last].each { |ring| vertices << ring.transpose.map { |v| v.sum / n.to_f } }
          n.times do |i|
            k = (i + 1) % n
            faces << [bottom, k, i] << [bottom + 1, last + i, last + k]
          end
        end
        part.slice(*Recipe::COMMON_KEYS).merge('kind' => 'mesh', 'vertices' => vertices, 'faces' => faces)
      end
    end
  end
end
