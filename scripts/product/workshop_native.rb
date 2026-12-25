# frozen_string_literal: true
# Loaded only by the isolated fixture. All mesh/finish edits run in the
# extension through its own controls. No test-time material assignment.
module CanvasIsolatedReview
  def product_scene(fs)
    @dest=file('POAENG.skp')
    raise 'existing output' if File.exist?(@dest)
    @studio=true
    fs.show_panel
    @controller=fs.instance_variable_get(:@controller)
    @preview=@controller.instance_variable_get(:@preview)
    @dialog=@controller.instance_variable_get(:@dialog)
    @dialog.add_action_callback('workshop_progress') do |_,event,data|
      note(event,data)
      next if event=='flow'
      later do
        raise 'panel failed' unless event=='ready'
        verify_workshop('preview')
        @controller.dispatch('accept',identity)
        @controller.close
        @controller=nil
        verify_workshop('accepted')
        az=0.48235
        el=0.16879
        eye=[5319*Math.sin(az)*Math.cos(el),-5319*Math.cos(az)*Math.cos(el),470+5319*Math.sin(el)]
        camera=Sketchup::Camera.new(eye.map(&:mm),[0,0,470.mm],[0,0,1],true)
        camera.aspect_ratio=1.0
        camera.fov=2*Math.atan(640.0/5319)*180/Math::PI
        guard.active_view.camera=camera
        raise 'save failed' unless guard.save(@dest)
        @path=@dest
        note('saved')
        later(1){switch(file('other.skp')){switch(@dest){
          verify_workshop('accepted')
          raise 'unexpected edits' if guard.modified?
          note('done')
          Sketchup.quit
        }}}
      end
    end
    later(5) do
      start=JSON.parse(File.read(file('../POAENG-start.autosad.json'),encoding:'UTF-8'))
      @dialog.execute_script(<<~JS)
        (async()=>{
          #{File.read(file('workshop_flow.js'),encoding:'UTF-8')}
          const $=id=>document.getElementById(id);
          const until=async fn=>{for(let n=0;n<450;n++){if(fn())return;await new Promise(r=>setTimeout(r,100))}throw Error('timeout '+$('toast').textContent)};
          await until(()=>window.StudioCanvas&&$('workshopOpen'));
          StudioCanvas.clear();StudioCanvas.add({recipe:#{JSON.generate(start.fetch('recipe'))}});
          const t=performance.now(),report=await workshopFlow();
          sketchup.workshop_progress('flow',report);
          const s=performance.now();
          $('send').click();
          await until(()=>StudioCanvas.hasHostCandidateMatch());
          sketchup.workshop_progress('ready',[s-t,performance.now()-s]);
        })().catch(e=>sketchup.workshop_progress('error',e.message));
      JS
    end
  end
  def verify_workshop(role)
    guard
    g=root
    raise 'role' unless g.get_attribute(DICT,'role')==role
    pieces=g.entities.grep(Sketchup::Group)
    raise 'count' unless pieces.size==33
    slots={}
    counts=Hash.new(0)
    total=0
    pieces.each do |part|
      key=part.get_attribute(DICT,'material_group')
      faces=part.entities.grep(Sketchup::Face)
      mat=faces.first.material
      raise 'material spread' unless mat && faces.all?{|f|f.material==mat&&f.back_material==mat}
      raise 'texture lost' unless !!mat.texture==%w[樺木 炭黑布].include?(key)
      slots[key] ||= mat
      raise 'split slot' unless slots[key]==mat
      counts[key]+=1
      total+=faces.length
    end
    raise 'incorrect slots' unless slots.values.uniq.size==4 && counts=={'樺木'=>13,'炭黑布'=>12,'五金'=>6,'腳墊'=>2}
    dims=[g.bounds.width,g.bounds.height,g.bounds.depth].map{|n|(n.to_f*25.4).round(4)}
    note(role,[dims,total,counts])
    raise 'wrong dimensions' unless dims==[680,820,1000]
  end
end
