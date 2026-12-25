# frozen_string_literal: true
# Acceptance scene, copied into an isolated fixture as product_scene.rb by run_native.ps1.
# Sends one saved recipe through the extension panel, accepts, saves, reopens and exports views.
module CanvasIsolatedReview
  def product_scene(fs)
    @dest=file('result.skp')
    raise 'existing output' if File.exist?(@dest)
    @recipe=JSON.parse(File.read(file('recipe.json'),encoding:'UTF-8'))
    fs.show_panel
    @controller=fs.instance_variable_get(:@controller)
    @preview=@controller.instance_variable_get(:@preview)
    @dialog=@controller.instance_variable_get(:@dialog)
    @dialog.add_action_callback('send_progress') do |_,event,data|
      note(event,data)
      later do
        raise "panel: #{data}" unless event=='ready'
        check_parts('preview')
        @controller.dispatch('accept',identity)
        @controller.close
        @controller=nil
        check_parts('accepted')
        raise 'save failed' unless guard.save(@dest)
        @path=@dest
        note('saved')
        later(1){switch(file('other.skp')){switch(@dest){
          check_parts('accepted')
          raise 'unexpected edits' if guard.modified?
          views
          note('done')
          Sketchup.quit
        }}}
      end
    end
    later(5) do
      @dialog.execute_script(<<~JS)
        (async()=>{
          const $=id=>document.getElementById(id);
          const until=async (fn,what)=>{for(let n=0;n<600;n++){if(fn())return;await new Promise(r=>setTimeout(r,100))}throw Error('timeout '+what+' '+$('toast').textContent)};
          await until(()=>window.StudioCanvas&&!$('send').disabled||window.StudioCanvas,'panel');
          StudioCanvas.clear();StudioCanvas.add({recipe:#{JSON.generate(@recipe)}});
          await until(()=>!$('send').disabled,'send');
          const s=performance.now();$('send').click();
          await until(()=>StudioCanvas.hasHostCandidateMatch(),'preview');
          sketchup.send_progress('ready',[Math.round(performance.now()-s)]);
        })().catch(e=>sketchup.send_progress('error',e.message));
      JS
    end
  end
  def check_parts(role)
    guard
    g=root
    raise 'role' unless g.get_attribute(DICT,'role')==role
    pieces=g.entities.grep(Sketchup::Group)
    raise 'count' unless pieces.size==@recipe['parts'].size
    slots={}
    loose=Hash.new(0)
    lost={}
    pieces.each do |part|
      spec=@recipe['parts'].find{|p|p['id']==part.get_attribute(DICT,'part_id')}
      faces=part.entities.grep(Sketchup::Face)
      mat=faces.first.material
      raise "material #{part.name}" unless mat && faces.all?{|f|f.material==mat&&f.back_material==mat}
      raise "texture #{part.name}" unless !!mat.texture==!!spec['finish']
      key=[spec['material_group'],spec['finish']]
      raise 'split slot' unless (slots[key] ||= mat)==mat
      lost[part.name]=spec['faces'].size-faces.size if faces.size!=spec['faces'].size
      loose[part.name]=part.entities.grep(Sketchup::Edge).count{|e|!e.soft?} if spec['id'].start_with?('soft')
    end
    dims=[g.bounds.width,g.bounds.height,g.bounds.depth].map{|n|(n.to_f*25.4).round(4)}
    note(role,[dims,(g.bounds.min.z.to_f*25.4).round(5),slots.size,{'visible cushion edges'=>loose,'lost faces'=>lost}])
    raise 'floor' unless (g.bounds.min.z.to_f*25.4).abs<0.01
  end
  def views
    v=guard.active_view
    [[0.55,'front'],[2.6,'rear'],[-0.64,'left']].each do |az,name|
      el=0.17
      cam=Sketchup::Camera.new([4800*Math.sin(az)*Math.cos(el),-4800*Math.cos(az)*Math.cos(el),410+4800*Math.sin(el)].map(&:mm),[0,0,410.mm],[0,0,1],true)
      cam.fov=13.5
      v.camera=cam
      v.write_image(filename:file("#{name}.png"),width:1100,height:1100,antialias:true)
    end
    cam=Sketchup::Camera.new([700,-1500,900].map(&:mm),[200,-200,430].map(&:mm),[0,0,1],true)
    cam.fov=20
    v.camera=cam
    v.write_image(filename:file('near.png'),width:1100,height:1100,antialias:true)
  end
end
