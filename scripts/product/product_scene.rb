# frozen_string_literal: true
# Fixture extension loaded only by isolated_review.rb in a new blank test session.
module CanvasIsolatedReview
  def product_scene(fs)
    @config=JSON.parse(File.read(file('product.json'),encoding:'UTF-8'))
    @controller=nil
    @poang=@config['product']=='POAENG'
    model_name=@poang ? 'POAENG' : 'EKENASET'
    @paths=["#{model_name}-Studio.skp","#{model_name}.skp"].map{|n|file(n)}
    raise 'existing outputs' if @paths.any?{|p|File.exist?(p)}
    @m.start_operation('Studio',true)
    @studio=@m.entities.add_group
    @studio.name='Studio'
    def plane(points,rgb,label)
      face=@studio.entities.add_face(points.map{|v|v.map(&:mm)})
      mat=@m.materials.add(label)
      mat.color=rgb
      face.material=face.back_material=mat
    end
    plane([[-6000,-5500,0],[6000,-5500,0],[6000,1070,0],[-6000,1070,0]],[206,196,182],'Floor')
    plane([[-6000,1070,0],[6000,1070,0],[6000,1070,4000],[-6000,1070,4000]],[233,226,215],'Plaster')
    plane([[-6000,1068,0],[6000,1068,0],[6000,1068,62],[-6000,1068,62]],[210,202,190],'Trim')
    camera
    @m.commit_operation
    fs.show_panel
    @controller=fs.instance_variable_get(:@controller)
    @preview=@controller.instance_variable_get(:@preview)
    @dialog=@controller.instance_variable_get(:@dialog)
    @dialog.add_action_callback('product_progress') do |_,event,data|
      note(event,data)
      later do
        raise 'panel failed' if event=='error'
        if event=='placed'
          verify_dims(@poang ? 400 : 420)
          edit_height
        elsif event=='sized'
          verify_dims(@poang ? 420 : 440)
          @controller.dispatch('accept',identity)
          @controller.close
          @controller=nil
          finish_product
        end
      end
    end
    later(5) do
      @dialog.execute_script(<<~JS)
        (async()=>{
          window.el=id=>document.getElementById(id);
          window.untilReady=async test=>{for(let i=0;i<450;i++){if(test())return;await new Promise(r=>setTimeout(r,100))}throw Error('timeout '+el('textStatus').textContent+' '+el('toast').textContent)};
          await untilReady(()=>window.StudioCanvas && el('send') && el('profileControls'));
          StudioCanvas.clear();StudioCanvas.add({recipe:#{File.read(file('../before.json'),encoding:'UTF-8')}});
          el('send').click();await untilReady(()=>StudioCanvas.hasHostCandidateMatch());
          sketchup.product_progress('placed',StudioCanvas.viewport.getDimensions());
        })().catch(e=>sketchup.product_progress('error',e.message));
      JS
    end
  end

  def camera
    az,el,radius,target,span=@poang ? [0.48235,0.16879,5319,470,1280] : [0.525,0.171,4800,340,1080]
    eye=[radius*Math.sin(az)*Math.cos(el),-radius*Math.cos(az)*Math.cos(el),target+radius*Math.sin(el)]
    cam=Sketchup::Camera.new(eye.map(&:mm),[0,0,target.mm],[0,0,1],true)
    cam.aspect_ratio=1.0
    cam.fov=2*Math.atan(span*0.5/radius)*180/Math::PI
    @m.active_view.camera=cam
  end

  def edit_height
    @dialog.execute_script(<<~JS)
      (async()=>{
        el('structureOpen').click();
        el('dimensionRequest').value=#{JSON.generate(@config.fetch('text'))};
        el('dimensionRequest').dispatchEvent(new Event('input'));
        el('runDimension').click();
        await untilReady(()=>!el('measuredChanges').hidden||el('textStatus').classList.contains('warn'));
        if(el('structureApply').disabled)throw Error(el('textStatus').textContent);
        const rows=Array.from(el('measuredChanges').tBodies[0].rows,r=>Array.from(r.cells,c=>c.textContent));
        el('structureApply').click();
        await untilReady(()=>!el('send').disabled&&!StudioCanvas.hasHostCandidateMatch());
        el('send').click();
        await untilReady(()=>el('modal').open);
        if(el('dialogBody').querySelector('h3').textContent!=='替換 SketchUp 候選')throw Error('unexpected modal');
        el('yes').click();
        await untilReady(()=>StudioCanvas.hasHostCandidateMatch());
        sketchup.product_progress('sized',rows);
      })().catch(e=>sketchup.product_progress('error',e.message));
    JS
  end

  def subject
    guard
    groups=@m.entities.grep(Sketchup::Group).select{|g|g.get_attribute(DICT,'role')}
    raise 'no unique chair' unless groups.size==1
    groups.first
  end
  def children
    subject.entities.grep(Sketchup::Group).to_h{|g| [g.get_attribute(DICT,'part_id'),g]}
  end
  def verify_dims(h)
    g=subject
    parts=children
    raise 'part count' unless parts.size==@config.fetch('count',15)
    dims=[g.bounds.width,g.bounds.height,g.bounds.depth,g.bounds.min.z]
    ids=@poang ? %w[part_02 part_03 part_04] : %w[part_02 part_05 part_04]
    ids.each do |id|
      box=Geom::BoundingBox.new
      8.times{|i|box.add(g.transformation*parts.fetch(id).bounds.corner(i))}
      dims.concat([box.width,box.height]) if id=='part_02'
      dims<<box.max.z
    end
    dims=dims.map{|v|(v.to_f*25.4).round(4)}
    note('actual mm',dims)
    expected=@poang ? [680,820,1000,0,560,500,h,*@config.fetch('arms')] : [650,740,750,0,550,520,h,620,620]
    raise 'incorrect extents' unless dims.zip(expected).all?{|a,b|(a-b).abs<0.001}
  end
  def read_slots
    slots={}
    children.each do |id,part|
      faces=part.entities.grep(Sketchup::Face)
      mat=faces.first.material
      raise 'surface slot mismatch' unless mat && faces.all?{|f| f.material==mat && f.back_material==mat}
      slots[id]=[mat.name,mat.texture ? mat.texture.filename.split(/[\\\/]/).last : nil,faces.length]
    end
    slots
  end

  def finish_product
    @m.start_operation('Local finishes',true)
    groups=children
    before=read_slots
    raise 'not independent' unless before.values.map(&:first).uniq.length==(@poang ? 4 : 3)
    if @poang
      caps=groups.select{|_,g|g.name.start_with?('Hardware ')}
      raise 'missing hardware' unless caps.size==6
      metal=caps.values.first.entities.grep(Sketchup::Face).first.material
      metal.name='FF · satin metal'
      metal.color=[151,149,145]
      current=read_slots
      changed=current.keys.select{|id|current[id]!=before[id]}
      raise 'hardware spread' unless changed.sort==caps.keys.sort
      note('hardware',changed)
      before=current
    end
    finishes=@poang ? [['Wood','birch',@config.fetch('wood')],['Upholstery','charcoal',@config.fetch('cloth')]] :
                      [['Wood','walnut',12],['Upholstery','linen',2]]
    finishes.each do |name,texture,count|
      selected=groups.select{|_,g|g.name.start_with?(name+' ')}
      raise 'wrong selection' unless selected.size==count
      mat=selected.values.first.entities.grep(Sketchup::Face).first.material
      mat.name="FF · #{texture}"
      mat.texture=file("../#{texture}.png")
      mat.texture.size=name=='Wood' ? [780.mm,205.mm] : [226.mm,226.mm]
      selected.each{|id,g|project_material(g,id,mat)}
      current=read_slots
      changed=current.keys.select{|id|current[id]!=before[id]}
      raise 'material spread' unless changed.sort==selected.keys.sort
      note(texture,changed)
      before=current
    end
    camera
    @m.commit_operation
    verify_dims(@poang ? 420 : 440)
    note('slots',read_slots)
    raise 'save scene' unless guard.save_copy(@paths[0])
    raise 'unexpected scene' unless guard.entities.size==2 && @studio.valid?
    @m.start_operation('Isolate chair',true)
    @studio.erase!
    @m.commit_operation
    raise 'save chair' unless guard.save(@paths[1])
    @path=@paths[1]
    note('saved')
    later(1){switch(file('other.skp')){switch(@paths[0]){recheck_product(0)}}}
  rescue StandardError
    @m.abort_operation if @m.modified?
    raise
  end

  def project_material(group,id,mat)
    cloth=group.name.start_with?('Upholstery ')
    transform=subject.transformation*group.transformation
    chart=grain_chart(id) unless cloth
    group.entities.grep(Sketchup::Face).each do |face|
      axis=face.normal.to_a.map(&:abs).each_with_index.max_by(&:first).last
      u=axis==0 ? 1 : 0
      v=3-u-axis
      positions=face.vertices.map{|vertex| (transform*vertex.position).to_a.map{|d|d.to_f*25.4}}
      keys=positions.map{|p| p.map{|v|(v*10000).round}}
      triangle=chart.delete(keys.sort) if chart
      raise "wood face mismatch #{id}" if chart && !triangle
      mapping=face.vertices.each_with_index.flat_map do |vertex,i|
        point=vertex.position
        xy=triangle ? triangle.fetch(keys[i]) : [positions[i][u]/226,positions[i][v]/226]
        [point,Geom::Point3d.new(xy[0],xy[1],1)]
      end
      raise 'front UV mapping' unless face.position_material(mat,mapping,true)
      raise 'back UV mapping' unless face.position_material(mat,mapping,false)
    end
    raise 'unused triangles' if chart && !chart.empty?
  end

  def grain_chart(id)
    @grain ||= JSON.parse(File.read(file('../final-grain.json')))
    @reference ||= JSON.parse(File.read(file('../final.json'),encoding:'UTF-8'))['parts'].to_h{|p|[p['id'],p]}
    p=@reference.fetch(id)
    points=p.fetch('vertices').map{|a|a.zip(p['position']).map{|v,t|((v+t)*10000).round}}
    chart={}
    p.fetch('faces').zip(@grain.fetch(id)).each do |face,uv|
      vertices=face.map{|j|points.fetch(j)}
      chart[vertices.sort]=vertices.zip(uv).to_h
    end
    note('wood triangles',[id,chart.size])
    chart
  end
  def recheck_product(i)
    verify_dims(@poang ? 420 : 440)
    raise 'wrong root count' unless guard.entities.size==2-i
    slots=read_slots
    raise 'materials missing' unless slots.values.map(&:first).uniq.size==(@poang ? 4 : 3) &&
      slots.values.count{|v|v[1]}==(@poang ? @config['wood']+@config['cloth'] : 14)
    note('reopened',[@paths[i],slots.values.sum(&:last)])
    if i==0
      switch(@paths[1]){recheck_product(1)}
    else
      raise 'unexpected edits' if guard.modified?
      note('done')
      Sketchup.quit
    end
  end
end
