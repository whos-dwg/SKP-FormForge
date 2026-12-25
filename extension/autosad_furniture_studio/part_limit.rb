# frozen_string_literal: true
require_relative 'recipe'

module Autosad
  module FurnitureStudio
    # An AI reply with too many parts has already cost the user a request. Join
    # its small parts here instead of throwing the whole model away. Only parts
    # that look alike (colour, opacity, material) are joined, never glass to wood.
    module PartLimit
      # Beyond this a reply is not a usable furniture breakdown.
      DRAFT_PARTS = 500
      LISTED = 8

      module_function

      # Returns [recipe, note]. note is nil when nothing had to be joined.
      def fit(recipe)
        return [recipe, nil] unless recipe.is_a?(Hash) && recipe['parts'].is_a?(Array)
        total = recipe['parts'].length
        return [recipe, nil] if total <= Recipe::MAX_PARTS
        fail_with("AI 產生了 #{total} 個零件，超過可在本機合併的 #{DRAFT_PARTS} 件。請減少重複零件後再試。") if total > DRAFT_PARTS

        groups, report = join_repeats(load_groups(recipe['parts']))
        groups = join_neighbours(groups, report)
        if groups.length > Recipe::MAX_PARTS
          fail_with("AI 產生了 #{total} 個零件，合併同色零件後仍有 #{groups.length} 件，超過 #{Recipe::MAX_PARTS} 件上限。請減少零件或顏色後再試。")
        end
        [recipe.merge('parts' => groups.sort_by { |g| g[:order] }.map { |g| part_for(g) }),
         describe(total, groups.length, report)]
      end

      def load_groups(parts)
        ids = {}
        vertices = triangles = 0
        parts.each_with_index.map do |raw, order|
          part = Recipe.validate_part(raw, order)
          Recipe.fail_validation("duplicate part id: #{part['id']}") if ids[part['id']]
          ids[part['id']] = true
          points, faces = Recipe.oriented_mesh_for(part)
          vertices += points.length
          triangles += faces.length
          if vertices > Recipe::MAX_TOTAL_VERTICES || triangles > Recipe::MAX_TOTAL_TRIANGLES
            fail_with('模型超過 60,000 個頂點或 100,000 個三角面的上限，合併零件無法減少面數。請降低細節後再試。')
          end
          points = points.map { |p| 3.times.map { |axis| p[axis] + part['position'][axis] } }
          { order: order, members: [part], points: points, faces: faces, uvs: part['uvs'], look: look(part),
            low: 3.times.map { |axis| points.map { |p| p[axis] }.min },
            high: 3.times.map { |axis| points.map { |p| p[axis] }.max } }
        end
      end

      # Parts with a built-in wood grain keep their own unfolding, so they stay separate.
      def look(part)
        return if part['finish']
        [part['color'], part.fetch('opacity', 1.0), part['material_group'], part['pbr_textures'], part.key?('uvs')]
      end

      # Slats, spindles and screws: join runs of equal length, so every joined
      # piece of one family holds the same number of originals.
      def join_repeats(groups)
        report = []
        excess = groups.length - Recipe::MAX_PARTS
        families = groups.select { |g| g[:look] }.group_by do |g|
          part = g[:members].first
          [g[:look], part['kind'], stem(part['name']), local_size(part)]
        end
        families = families.values.select { |f| f.length > 1 }
        # Small and numerous first: these matter least as single parts.
        families.sort_by { |f| [local_size(f.first[:members].first).inject(1.0) { |v, s| v * [s, 1.0].max } / f.length, f.first[:order]] }.each do |family|
          break if excess <= 0
          target = [family.length - excess, 1].max
          run = [(family.length / target.to_f).ceil,
                 Recipe::MAX_MESH_VERTICES / family.map { |g| g[:points].length }.max,
                 Recipe::MAX_MESH_FACES / family.map { |g| g[:faces].length }.max].min
          next if run < 2
          title = stem(family.first[:members].first['name'])
          joined = family.each_slice(run).with_index.map do |slice, index|
            next slice.first if slice.length == 1
            first = index * run + 1
            name = slice.length == family.length ? "#{title}（#{slice.length} 件）" : "#{title} 第 #{first}–#{first + slice.length - 1} 件"
            join(slice, name)
          end
          excess -= family.length - joined.length
          report << "#{title}：#{family.length} 件合為 #{joined.length} 件"
          groups = groups - family + joined
        end
        [groups, report]
      end

      # Whatever is still too many: repeatedly join the two alike parts that
      # make the smallest combined piece. That picks small, nearby parts.
      def join_neighbours(groups, report)
        return groups if groups.length <= Recipe::MAX_PARTS
        best = {}.compare_by_identity
        groups.each { |g| best[g] = nearest(g, groups) }
        made = []
        while groups.length > Recipe::MAX_PARTS
          a, (b, _cost) = best.to_a.select(&:last).min_by { |g, (_other, cost)| [cost, g[:order]] }
          break unless a
          biggest = [a, b].max_by { |g| span(g[:low], g[:high]) }
          name = biggest[:base] || biggest[:name] || biggest[:members].first['name']
          fresh = join([a, b].sort_by { |g| g[:order] }, "#{name} 等 #{a[:members].length + b[:members].length} 件")
          fresh[:base] = name
          [a, b].each { |g| best.delete(g); made.delete_if { |m| m.equal?(g) } }
          groups = groups.reject { |g| g.equal?(a) || g.equal?(b) } << fresh
          made << fresh
          best[fresh] = nearest(fresh, groups)
          best.each { |g, (other, _)| best[g] = nearest(g, groups) if other.equal?(a) || other.equal?(b) }
          groups.each do |g|
            next if g.equal?(fresh) || !joinable?(g, fresh)
            cost = joined_span(g, fresh)
            best[g] = [fresh, cost] if best[g].nil? || cost < best[g][1]
          end
        end
        made.each do |g|
          names = g[:members].map { |p| p['name'] }
          report << "#{names.first(3).join('、')}#{" 等 #{names.length} 件" if names.length > 3}合為 1 件"
        end
        groups
      end

      def nearest(group, groups)
        groups.select { |g| !g.equal?(group) && joinable?(group, g) }
              .map { |g| [g, joined_span(group, g)] }.min_by { |g, cost| [cost, g[:order]] }
      end

      def joinable?(a, b)
        a[:look] && a[:look] == b[:look] &&
          a[:points].length + b[:points].length <= Recipe::MAX_MESH_VERTICES &&
          a[:faces].length + b[:faces].length <= Recipe::MAX_MESH_FACES
      end

      def joined_span(a, b)
        span(a[:low].zip(b[:low]).map(&:min), a[:high].zip(b[:high]).map(&:max))
      end

      def span(low, high)
        Math.sqrt(3.times.sum { |axis| (high[axis] - low[axis])**2 })
      end

      def join(groups, name)
        points = []
        faces = []
        groups.each do |g|
          offset = points.length
          points.concat(g[:points])
          faces.concat(g[:faces].map { |face| face.map { |i| i + offset } })
        end
        { order: groups.first[:order], name: name, members: groups.flat_map { |g| g[:members] },
          points: points, faces: faces, look: groups.first[:look],
          uvs: groups.first[:uvs] && groups.flat_map { |g| g[:uvs] },
          low: groups.map { |g| g[:low] }.transpose.map(&:min), high: groups.map { |g| g[:high] }.transpose.map(&:max) }
      end

      def part_for(group)
        first = group[:members].first
        return first if group[:members].length == 1
        center = group[:low].zip(group[:high]).map { |lo, hi| (lo + hi) / 2.0 }
        part = first.slice('id', 'color', 'opacity', 'material_group', 'pbr_textures')
        part.merge!('name' => group[:name][0, 120], 'kind' => 'mesh', 'position' => center, 'rotation' => [0, 0, 0],
                    'vertices' => group[:points].map { |p| 3.times.map { |axis| p[axis] - center[axis] } },
                    'faces' => group[:faces])
        part['uvs'] = group[:uvs] if group[:uvs]
        part
      end

      def local_size(part)
        points, = Recipe.mesh_for(part)
        points.transpose.map { |axis| (axis.max - axis.min).round(1) }
      end

      def stem(name)
        short = name.sub(/[\s_\-－]*\d+\z/, '')
        short.empty? ? name : short
      end

      def describe(before, after, report)
        lines = report.first(LISTED).map { |line| "・#{line}" }
        lines << "・另有 #{report.length - LISTED} 組" if report.length > LISTED
        "AI 產生了 #{before} 個零件，超過單件家具 #{Recipe::MAX_PARTS} 件的上限。已在本機合併同色的小零件，形狀和顏色不變，現在共 #{after} 件：\n" \
          "#{lines.join("\n")}\n合在一起的零件會一起編輯，不能再單獨修改。請核對後再接受。"
      end

      def fail_with(message)
        raise Recipe::ValidationError, message
      end
    end
  end
end
