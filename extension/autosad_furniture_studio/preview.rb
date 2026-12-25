# frozen_string_literal: true

require 'json'
require 'securerandom'
require_relative 'recipe'
require_relative 'workspace_store'

module Autosad
  module FurnitureStudio
    # SketchUp adapter. All public methods must be called on SketchUp's UI thread.
    # A candidate is real, editable geometry in its own top-level group. Each
    # update is a short undoable operation; no operation spans an AI request.
    class Preview
      class PreviewError < StandardError; end

      DICTIONARY = 'autosad_furniture_studio'.freeze
      MILLIMETERS_PER_INCH = 25.4
      # Building local geometry at an enlarged scale helps SketchUp form small
      # bevel faces. The inverse scale is part of each part's transformation;
      # the resulting model dimensions remain the requested physical sizes.
      BUILD_SCALE = 100.0
      # One braided cord tile in mm, matching ui/rope_uv.js.
      CORD_TILE = 8

      def initialize(model)
        @model = model
        @ui_thread = Thread.current
        @owner_token = SecureRandom.uuid
        @preview_pid = nil
        @candidate_pids = {}
        @state = 'idle'
        @last_name = nil
        @materials = {}
      end

      def stage(value, root_transform: nil, charts: nil)
        guard!
        recipe = Recipe.validate(value)
        root_transform = WorkspaceStore.validate_transform(root_transform) if root_transform
        candidate = nil
        encoded = JSON.generate(recipe)
        raise PreviewError, '候選建模資料超過讀取上限。' if encoded.bytesize > WorkspaceStore::MAX_BYTES
        operation('Furniture Studio: update preview') do
          # Build and validate before removing the previous owned candidate.
          # Any failure aborts the entire operation and leaves the old one intact.
          previous = owned_candidates
          # The first part in this version determines each shared swatch.
          @slot_materials = {}
          candidate = @model.entities.add_group
          candidate.name = "Preview · #{recipe['name']}"
          candidate.set_attribute(DICTIONARY, 'owner_token', @owner_token)
          candidate.set_attribute(DICTIONARY, 'role', 'preview')
          candidate.set_attribute(DICTIONARY, 'generation_id', SecureRandom.uuid)
          candidate.set_attribute(DICTIONARY, 'recipe_version', Recipe::VERSION)
          candidate.set_attribute(DICTIONARY, 'recipe_json', encoded)
          candidate.set_attribute(DICTIONARY, 'furniture_name', recipe['name'])
          recipe['parts'].each do |part|
            if part['finish']
              build_part(candidate, part, charts.is_a?(Hash) && charts[part['id']])
            else
              build_part(candidate, part)
            end
          end
          if root_transform
            native_transform = root_transform.dup
            [12, 13, 14].each { |axis| native_transform[axis] /= MILLIMETERS_PER_INCH }
            candidate.transformation = Geom::Transformation.new(native_transform)
          end
          validate_bounds!(candidate)
          canvas_root_transform(candidate)
          unless candidate.get_attribute(DICTIONARY, 'recipe_json') == encoded
            raise PreviewError, '候選建模資料未完整寫入。'
          end
          previous.each { |group| group.erase! if group.valid? }
        end
        # Only this exact, normalized byte string has already passed all mesh
        # checks. Still read the attribute each time to respect Undo and edits.
        @verified_json = encoded.dup.freeze
        @preview_pid = candidate.persistent_id
        @candidate_pids[@preview_pid] = true
        @last_name = recipe['name']
        @state = 'preview'
        @model.active_view.invalidate
        info
      end

      # Nonuniform whole-candidate resizing preserves the horizontal center and
      # the base height. It is not a semantic edit to leg/cushion dimensions.
      def resize(width_mm, depth_mm, height_mm)
        guard!
        group = require_candidate!
        requested = [width_mm, depth_mm, height_mm].each_with_index.map do |value, axis|
          next if value.nil?
          Recipe.number(value, %w[width depth height][axis], Recipe::MIN_DIMENSION_MM, Recipe::MAX_DIMENSION_MM)
        end
        bounds = group.bounds
        # SketchUp calls the Y extent "height" and the Z extent "depth".
        # Our furniture/UI contract is width=X, depth=Y, height=Z.
        current = [bounds.width, bounds.height, bounds.depth].map { |value| value.to_f * MILLIMETERS_PER_INCH }
        if current.any? { |value| value <= 1.0e-8 }
          raise PreviewError, '預覽沒有可縮放的立體尺寸，請重新生成。'
        end
        factors = 3.times.map { |axis| requested[axis] ? requested[axis] / current[axis] : 1.0 }
        anchor = Geom::Point3d.new(bounds.center.x, bounds.center.y, bounds.min.z)
        operation('Furniture Studio: resize preview') do
          group.transformation = Geom::Transformation.scaling(anchor, *factors) * group.transformation
          validate_bounds!(group)
          canvas_root_transform(group)
        end
        @model.active_view.invalidate
        info
      end

      def accept
        guard!
        group = require_candidate!
        result = describe(group).merge('state' => 'accepted', 'can_accept' => false)
        operation('Furniture Studio: accept furniture') do
          group.name = group.get_attribute(DICTIONARY, 'furniture_name', 'Furniture')
          group.set_attribute(DICTIONARY, 'role', 'accepted')
        end
        @verified_json = nil
        @last_name = group.name
        @accepted_pid = group.persistent_id
        @preview_pid = nil
        @state = 'accepted'
        @materials.clear
        @slot_materials.clear
        # Never reclaim accepted geometry, including an older group resurrected
        # by SketchUp Undo after the user has accepted or discarded a candidate.
        @owner_token = SecureRandom.uuid
        @candidate_pids.clear
        result
      end

      def cancel
        guard!
        return info unless @preview_pid

        operation('Furniture Studio: discard preview') do
          # Undo may have restored an earlier candidate. Only this preview
          # session's marked top-level groups can be removed here.
          owned_candidates.each { |group| group.erase! if group.valid? }
        end
        @preview_pid = nil
        @state = 'cancelled'
        @materials.clear
        @slot_materials.clear
        @verified_json = nil
        @owner_token = SecureRandom.uuid
        @candidate_pids.clear
        @model.active_view.invalidate
        info
      end

      def info
        guard!(require_root: false)
        group = current_candidate
        if group
          describe(group).merge('state' => 'preview', 'can_accept' => root_context?)
        elsif @preview_pid
          empty_info('invalidated').merge('message' => '預覽已被刪除或復原；請重新生成或捨棄候選。')
        elsif @state == 'accepted'
          accepted = @model.find_entity_by_persistent_id(@accepted_pid)
          return empty_info('accepted') if accepted.is_a?(Sketchup::Group) && accepted.valid? &&
                                           accepted.get_attribute(DICTIONARY, 'role') == 'accepted'

          empty_info('invalidated').merge('message' => '已接受的家具已被刪除或復原。')
        else
          empty_info(@state)
        end
      rescue PreviewError => error
        empty_info('unavailable').merge('message' => error.message)
      end

      # Useful to callers after Undo or a resumed UI. The stored recipe describes
      # local parts before a whole-candidate resize; info reports measured size.
      def current_recipe
        guard!(require_root: false)
        group = current_candidate
        group ? authored_recipe(group) : nil
      end

      # Capture exactly the user's current camera. It does not switch scenes,
      # styles, V-Ray settings, environments, or camera positions.
      def capture(path)
        guard!(require_root: false)
        unless path.is_a?(String) && !path.empty? && path.length <= 4096 && !path.include?("\0")
          raise PreviewError, '截圖檔案路徑無效。'
        end
        target = File.expand_path(path)
        unless %w[.png .jpg .jpeg].include?(File.extname(target).downcase) && File.directory?(File.dirname(target))
          raise PreviewError, '截圖需要既有資料夾中的 PNG 或 JPEG 路徑。'
        end
        view = @model.active_view
        viewport_width = [view.vpwidth.to_f, 1.0].max
        viewport_height = [view.vpheight.to_f, 1.0].max
        scale = [1.0, 1600.0 / [viewport_width, viewport_height].max].min
        width = [(viewport_width * scale).round, 1].max
        height = [(viewport_height * scale).round, 1].max
        view.refresh
        success = view.write_image(filename: target, width: width, height: height,
                                   antialias: true, transparent: false, compression: 0.9)
        raise PreviewError, 'SketchUp 未能輸出目前視角。' unless success && File.file?(target)
        target
      end

      # Camera adjustment is explicit, separate from generation and screenshots.
      def fit_preview
        guard!(require_root: false)
        @model.active_view.zoom(require_candidate!)
        info
      end

      private

      def guard!(require_root: true)
        unless Thread.current.equal?(@ui_thread) && Thread.current.equal?(Thread.main)
          raise PreviewError, 'SketchUp 模型操作只能在主執行緒執行。'
        end
        unless @model && @model.valid? && Sketchup.active_model.equal?(@model)
          raise PreviewError, '目前 SketchUp 文件已改變，請在原文件開啟面板。'
        end
        if require_root && !root_context?
          raise PreviewError, '請先退出群組／元件編輯，再生成或調整家具。'
        end
      end

      def root_context?
        path = @model.active_path
        path.nil? || path.empty?
      end

      def marked_candidate?(entity)
        entity.is_a?(Sketchup::Group) && entity.valid? && entity.parent.equal?(@model) &&
          @candidate_pids[entity.persistent_id] &&
          entity.get_attribute(DICTIONARY, 'owner_token') == @owner_token &&
          entity.get_attribute(DICTIONARY, 'role') == 'preview'
      end

      def current_candidate
        return nil unless @preview_pid
        entity = @model.find_entity_by_persistent_id(@preview_pid)
        return entity if marked_candidate?(entity)

        # Undo of a replacement restores the prior group under its former PID.
        # Require an unambiguous member of this session's original PID set.
        # A copied preview has a new PID and is never claimed by this scan.
        restored = owned_candidates
        return nil unless restored.one?

        @preview_pid = restored.first.persistent_id
        restored.first
      end

      def require_candidate!
        current_candidate || raise(PreviewError, '沒有有效候選模型；預覽可能已被復原或刪除，請重新生成。')
      end

      def owned_candidates
        @model.entities.grep(Sketchup::Group).select { |group| marked_candidate?(group) }
      end

      def operation(name)
        opened = false
        raise PreviewError, '無法開始 SketchUp 復原操作。' unless @model.start_operation(name, true)
        opened = true
        result = yield
        raise PreviewError, 'SketchUp 無法完成這次變更。' unless @model.commit_operation
        opened = false
        result
      rescue StandardError
        @model.abort_operation if opened
        raise
      end

      def build_part(root, part, chart = nil)
        group = root.entities.add_group
        group.name = part['name']
        group.set_attribute(DICTIONARY, 'part_id', part['id'])
        group.set_attribute(DICTIONARY, 'part_kind', part['kind'])
        group.set_attribute(DICTIONARY, 'material_group', part['material_group']) if part['material_group']
        group.set_attribute(DICTIONARY, 'persistent_id', group.persistent_id.to_s)
        vertices, triangles = Recipe.oriented_mesh_for(part)
        uvs = part['uvs']
        mesh = Geom::PolygonMesh.new(vertices.length, triangles.length)
        index_map = vertices.each_with_index.map do |point, idx|
          mesh_index = mesh.add_point(point.map { |coordinate| coordinate * BUILD_SCALE / MILLIMETERS_PER_INCH })
          if uvs && uvs[idx] && mesh.respond_to?(:set_uv)
            uv_point = Geom::Point3d.new(uvs[idx][0].to_f, uvs[idx][1].to_f, 0.0)
            mesh.set_uv(mesh_index, uv_point, true)
            mesh.set_uv(mesh_index, uv_point, false)
          end
          mesh_index
        end
        triangles.each do |triangle|
          indices = triangle.map { |index| index_map.fetch(index) }
          if indices.uniq.length != 3 || mesh.add_polygon(indices).to_i <= 0
            raise PreviewError, "零件 #{part['name']} 的面在 SketchUp 容差內塌陷。"
          end
        end
        material = material_for(part)
        unless group.entities.fill_from_mesh(mesh, true, 0, material, material)
          raise PreviewError, "SketchUp 無法建立零件 #{part['name']}。"
        end
        actual_faces = group.entities.grep(Sketchup::Face)
        tolerant_mesh = part['kind'] == 'mesh' && (part['uvs'] || part['material_group'])
        min_faces = tolerant_mesh ? [1, (triangles.length * 0.98).floor].max : triangles.length
        if actual_faces.length < min_faces || (!tolerant_mesh && actual_faces.length != triangles.length)
          raise PreviewError, "零件 #{part['name']} 有遺失的面（#{actual_faces.length}/#{triangles.length}），候選未套用。"
        end
        if part['finish']
          apply_finish_uv(actual_faces,vertices,triangles,material,chart)
        end
        soften_edges(group)
        group.transformation = part_transformation(part)
        group
      end

      def part_transformation(part)
        translation = Geom::Transformation.translation(part['position'].map { |value| value / MILLIMETERS_PER_INCH })
        scale = Geom::Transformation.scaling(1.0 / BUILD_SCALE)
        translation * scale
      end

      def soften_edges(group)
        group.entities.grep(Sketchup::Edge).each do |edge|
          faces = edge.faces
          next unless faces.length == 2
          alignment = faces[0].normal.dot(faces[1].normal)
          next unless alignment > 0.5
          edge.soft = true
          edge.smooth = true
          edge.hidden = true if alignment > 0.99999
        end
      end

      # Match native polygons by local points. SketchUp may reorder both
      # faces and corners when welding vertices of the incoming PolygonMesh.
      def apply_finish_uv(faces,vertices,triangles,material,chart)
        unless chart.is_a?(Array) && chart.length==triangles.length && faces.length==chart.length
          raise PreviewError, '順紋投影缺少面資料，請重新試算。'
        end
        points=vertices.map{|v|v.map{|x|(x*10000).round}}
        lookup={}
        triangles.zip(chart).each do |indices,uv|
          unless uv.is_a?(Array) && uv.length==3 && uv.all?{|p|p.is_a?(Array) && p.length==2 && p.all?{|n|n.is_a?(Numeric) && n.abs<=1000}}
            raise PreviewError, '順紋座標格式錯誤。'
          end
          keys=indices.map{|i|points[i]}
          lookup[keys.sort]=keys.zip(uv).to_h
        end
        faces.each do |face|
          positions=face.vertices.map(&:position)
          keys=positions.map{|pt|pt.to_a.map{|x|(x.to_f*MILLIMETERS_PER_INCH/BUILD_SCALE*10000).round}}
          uv=lookup.delete(keys.sort)
          raise PreviewError, '面與順紋資料無法配對。' unless uv
          mapping=positions.each_with_index.flat_map{|pt,i|[pt,Geom::Point3d.new(*uv.fetch(keys[i]),1)]}
          unless face.position_material(material,mapping,true) && face.position_material(material,mapping,false)
            raise PreviewError, '無法套用木紋或布紋。'
          end
        end
      end

      def material_for(part)
        group_name = part['material_group']
        if part['finish']
          braided=part['finish'].start_with?('cord_')
          kind=braided ? part['finish'] : part['finish'].split('_').first
          key=[:finish,group_name,kind]
          return @slot_materials[key] ||= begin
            material=@model.materials.add("FF · #{group_name}")
            material.texture=File.join(__dir__,'ui','finishes',kind+'.png')
            material.texture.size=if braided then [CORD_TILE.mm,CORD_TILE.mm]
                                   elsif %w[birch walnut blackash].include?(kind) then [780.mm,205.mm]
                                   else [226.mm,226.mm]
                                   end
            material
          end
        end
        textures = part['pbr_textures']
        return color_material(part['color'], part.fetch('opacity', 1.0)) if group_name.nil? && (textures.nil? || textures.empty?)

        rgb = part['color']
        opacity = part.fetch('opacity', 1.0)
        key = ['group', group_name || part['id'], textures&.sort].inspect
        cached = @slot_materials[key]
        return cached if cached && cached.valid?

        label = group_name ? "Autosad · #{group_name}" : "Autosad · #{part['name']}"
        if textures.nil? || textures.empty?
          return @slot_materials[key] = color_material(rgb, opacity, label)
        end

        material = @model.materials.add(label)
        material.color = Sketchup::Color.new(*rgb) if defined?(Sketchup::Color)
        material.alpha = opacity if opacity < 1.0
        apply_pbr_textures(material, textures) if textures.is_a?(Hash) && !textures.empty?
        @slot_materials[key] = material
        material
      end

      def apply_pbr_textures(material, textures)
        if defined?(Sketchup::Material::WORKFLOW_PBR_METALLIC_ROUGHNESS) && material.respond_to?(:workflow=)
          material.workflow = Sketchup::Material::WORKFLOW_PBR_METALLIC_ROUGHNESS
        end
        assign_texture(material, :texture=, textures['base_color'])
        if valid_texture_file?(textures['metallic']) && material.respond_to?(:metallic_texture=)
          material.metalness_enabled = true if material.respond_to?(:metalness_enabled=)
          material.metallic_texture = textures['metallic']
        end
        if valid_texture_file?(textures['roughness']) && material.respond_to?(:roughness_texture=)
          material.roughness_enabled = true if material.respond_to?(:roughness_enabled=)
          material.roughness_texture = textures['roughness']
        end
        if valid_texture_file?(textures['normal']) && material.respond_to?(:normal_texture=)
          material.normal_enabled = true if material.respond_to?(:normal_enabled=)
          material.normal_texture = textures['normal']
        end
        if valid_texture_file?(textures['ao']) && material.respond_to?(:ao_texture=)
          material.ao_enabled = true if material.respond_to?(:ao_enabled=)
          material.ao_texture = textures['ao']
        end
      end

      def assign_texture(material, setter, path)
        return unless valid_texture_file?(path) && material.respond_to?(setter)
        material.public_send(setter, path)
      end

      def valid_texture_file?(path)
        path.is_a?(String) && !path.empty? && File.file?(path)
      end

      def color_material(rgb, opacity = 1.0, label = nil)
        key = [label, rgb, opacity]
        cached, alpha, workflow = @materials[key]
        if cached && cached.valid? && !cached.texture &&
           cached.color.to_a.first(3) == rgb && cached.alpha == alpha &&
           (!cached.respond_to?(:workflow) || cached.workflow == workflow)
          return cached
        end
        material = @model.materials.add(label || "Furniture Studio #{@owner_token[0, 8]} RGB #{[*rgb, opacity].join('_')}")
        material.color = Sketchup::Color.new(*rgb)
        material.alpha = opacity if opacity < 1.0
        # Compare against the host's stored alpha, which may be quantized.
        @materials[key] = [material, material.alpha, (material.workflow if material.respond_to?(:workflow))]
        material
      end

      def validate_bounds!(group)
        bounds = group.bounds
        values = [bounds.width, bounds.depth, bounds.height].map { |value| value.to_f }
        unless bounds.valid? && values.all? { |value| value.finite? && value >= 0.0 } && values.any?(&:positive?)
          raise PreviewError, '生成的家具包圍盒無效，候選未套用。'
        end
      end

      def describe(group)
        bounds = group.bounds
        dimensions = [bounds.width, bounds.height, bounds.depth].map { |length| (length.to_f * MILLIMETERS_PER_INCH).round(3) }
        {
          'name' => group.get_attribute(DICTIONARY, 'furniture_name', group.name),
          'root_pid' => group.persistent_id.to_s,
          'part_count' => group.entities.grep(Sketchup::Group).length,
          'recipe' => authored_recipe(group),
          'root_transform' => canvas_root_transform(group),
          'geometry_source' => 'recipe',
          'bottom_mm' => (bounds.min.z.to_f * MILLIMETERS_PER_INCH).round(3),
          'recipe_note' => '畫布依建模資料顯示；手動修改請以 SketchUp 模型為準。',
          'dimensions_mm' => { 'width' => dimensions[0], 'depth' => dimensions[1], 'height' => dimensions[2] }
        }
      end

      def authored_recipe(group)
        json = group.get_attribute(DICTIONARY, 'recipe_json', '')
        unless json.is_a?(String) && json.bytesize <= WorkspaceStore::MAX_BYTES
          raise PreviewError, '候選建模資料損壞，請重新建立。'
        end
        # A fresh parse keeps caller mutations separate from the native model.
        decoded = JSON.parse(json)
        json == @verified_json ? decoded : Recipe.validate(decoded)
      rescue JSON::ParserError, Recipe::ValidationError => error
        raise PreviewError, "候選建模資料損壞：#{error.message}"
      end

      # Native transformations are column-major with translation in inches.
      # Canvas meshes use millimetres, so only the translation entries change.
      def canvas_root_transform(group)
        matrix = group.transformation.to_a.map(&:to_f)
        [12, 13, 14].each { |axis| matrix[axis] *= MILLIMETERS_PER_INCH }
        WorkspaceStore.validate_transform(matrix)
      rescue WorkspaceStore::WorkspaceError => error
        raise PreviewError, error.message
      end

      def empty_info(state)
        { 'state' => state, 'name' => @last_name, 'root_pid' => nil,
          'part_count' => 0, 'dimensions_mm' => {}, 'can_accept' => false,
          'recipe' => nil, 'root_transform' => nil }
      end
    end
  end
end
