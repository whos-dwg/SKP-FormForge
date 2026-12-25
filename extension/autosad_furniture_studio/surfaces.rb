# frozen_string_literal: true

require_relative 'recipe'

module Autosad
  module FurnitureStudio
    module Surfaces
      class << self
        def loft(value, path)
          part = Recipe.object(value, path)
          Recipe.only_keys(part, Recipe::COMMON_KEYS + %w[sections power segments steps], path)
          Recipe.fail_validation("#{path}.kind must be loft") unless part['kind'] == 'loft'

          raw_sections = part['sections']
          unless raw_sections.is_a?(Array) && raw_sections.length.between?(2, 64)
            Recipe.fail_validation("#{path}.sections must contain 2..64 sections")
          end
          count = Recipe.segments(part.fetch('segments', Recipe::DEFAULT_SEGMENTS), path)
          steps = part.fetch('steps', 4)
          unless steps.is_a?(Integer) && steps.between?(1, 16)
            Recipe.fail_validation("#{path}.steps must be an integer from 1 to 16")
          end
          power = Recipe.number(part.fetch('power', 1), "#{path}.power", 0.25, 1.0)
          rows = (raw_sections.length - 1) * steps + 1
          if rows * count + 2 > Recipe::MAX_MESH_VERTICES || 2 * rows * count > Recipe::MAX_MESH_FACES
            Recipe.fail_validation("#{path} exceeds the loft geometry budget; reduce sections, steps or segments")
          end

          sections = raw_sections.each_with_index.map do |section, index|
            section_at(section, "#{path}.sections[#{index}]")
          end
          heights = sections.map { |section| section[2] }
          intervals = heights.each_cons(2).map { |lower, upper| upper - lower }
          unless intervals.all?(&:positive?)
            Recipe.fail_validation("#{path}.sections Z coordinates must strictly increase")
          end
          sampled = interpolate_sections(sections, intervals, steps)
          unless sampled.each_cons(2).all? { |a, b| a[2] < b[2] }
            Recipe.fail_validation("#{path}.sections are too close for the requested steps")
          end

          vertices, faces = mesh(sampled, perimeter(count, power))
          part.slice(*Recipe::COMMON_KEYS).merge('kind' => 'mesh', 'vertices' => vertices, 'faces' => faces)
        end

        private

        def section_at(section, path)
          unless section.is_a?(Array) && section.length == 5
            Recipe.fail_validation("#{path} must be [x, y, z, width, depth]")
          end
          section.each_with_index.map do |value, axis|
            maximum = Recipe::MAX_DIMENSION_MM
            minimum = axis < 3 ? -maximum : Recipe::MIN_DIMENSION_MM
            Recipe.number(value, "#{path}[#{axis}]", minimum, maximum)
          end
        end

        def interpolate_sections(sections, intervals, steps)
          return sections if steps == 1

          columns = sections.transpose
          deltas = columns.map { |column| column.each_cons(2).map { |a, b| b - a } }
          sampled = sections.each_cons(2).with_index.flat_map do |(lower, upper), index|
            slopes = [0, 1, 3, 4].to_h do |axis|
              [axis, [-1, 1].map { |offset| tangent(deltas[axis], intervals, index, offset) }]
            end
            [lower] + (1...steps).map do |step|
              t = step.fdiv(steps)
              lower.each_index.map do |axis|
                left, right = lower[axis], upper[axis]
                delta = deltas[axis][index]
                if axis == 2
                  left + t * delta
                else
                  m0, m1 = slopes.fetch(axis)
                  value = left + t * (m0 + t * (3 * delta - 2 * m0 - m1 + t * (m0 + m1 - 2 * delta)))
                  value.clamp(*[left, right].minmax)
                end
              end
            end
          end
          sampled << sections.last
        end

        # The two adjacent secants determine each interior slope. Scale both
        # by the current interval so the cubic can use normalized t in [0, 1].
        def tangent(deltas, intervals, index, offset)
          delta = deltas[index]
          neighbor = index + offset
          return delta unless neighbor.between?(0, intervals.length - 1)

          adjacent = deltas[neighbor]
          return 0.0 if delta.zero? || adjacent.zero? || delta.positive? != adjacent.positive?

          distance, other_distance = intervals.values_at(index, neighbor)
          current_weight = (distance + 2 * other_distance) / (3 * (distance + other_distance))
          other_weight = 1.0 - current_weight
          a = delta.abs
          b = adjacent.abs * (distance / other_distance)
          # Divide by the larger scaled secant to keep the ratio bounded.
          magnitude = if a <= b
                        a / (current_weight + other_weight * (a / b))
                      else
                        b / (other_weight + current_weight * (b / a))
                      end
          delta.positive? ? magnitude : -magnitude
        end

        def perimeter(count, power)
          quarter = count / 4
          # Reflect the first quadrant so cardinal points stay exact even
          # when a small power would magnify the rounding error at pi/2.
          quadrant = Array.new(quarter) do |i|
            angle = Math::PI * i / (2 * quarter)
            [Math.cos(angle)**power, Math.sin(angle)**power]
          end
          quadrant + quadrant.map { |x, y| [-y, x] } +
            quadrant.map { |x, y| [-x, -y] } + quadrant.map { |x, y| [y, -x] }
        end

        def mesh(sections, perimeter)
          count = perimeter.length
          vertices = sections.flat_map do |x, y, z, width, depth|
            perimeter.map { |u, v| [x + u * width / 2, y + v * depth / 2, z] }
          end
          faces = []
          (sections.length - 1).times do |index|
            lower = index * count
            upper = lower + count
            count.times do |i|
              j = (i + 1) % count
              faces << [lower + i, lower + j, upper + j] << [lower + i, upper + j, upper + i]
            end
          end
          bottom = vertices.size
          last = bottom - count
          vertices << sections.first.take(3) << sections.last.take(3)
          count.times do |i|
            j = (i + 1) % count
            faces << [bottom, j, i] << [bottom + 1, last + i, last + j]
          end
          [vertices, faces]
        end
      end
    end
  end
end
