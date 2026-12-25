# frozen_string_literal: true
# Loaded only by the isolated fixture (copied there as product_scene.rb).
# Modelling, saving and reopening all go through the extension's own controls.
module CanvasIsolatedReview
  def product_scene(fs)
    @dest=file('Calicut.skp')
    @canvas=file('Calicut-native.autosad.json')
    raise 'existing output' if File.exist?(@dest) || File.exist?(@canvas)
    @studio=true
    # This test process only: the two canvas file pickers answer with the fixture path.
    target=@canvas
    UI.define_singleton_method(:savepanel){|*_| target}
    UI.define_singleton_method(:openpanel){|*_| target}
    fs.show_panel
    @controller=fs.instance_variable_get(:@controller)
    @preview=@controller.instance_variable_get(:@preview)
    @dialog=@controller.instance_variable_get(:@dialog)
    @dialog.add_action_callback('workshop_progress') do |_,event,data|
      note(event,data)
      if event=='saved_canvas'
        stored=JSON.parse(File.read(@canvas,encoding:'UTF-8'))
        note('canvas file',[File.size(@canvas),stored['version'],stored['history'].size,stored['blobs'].to_a.size])
      end
      next unless %w[ready error].include?(event)
      later do
        raise 'panel failed' unless event=='ready'
        verify_workshop('preview')
        @controller.dispatch('accept',identity)
        @controller.close
        @controller=nil
        verify_workshop('accepted')
        az=0.55
        el=0.17
        eye=[4800*Math.sin(az)*Math.cos(el),-4800*Math.cos(az)*Math.cos(el),410+4800*Math.sin(el)]
        camera=Sketchup::Camera.new(eye.map(&:mm),[0,0,410.mm],[0,0,1],true)
        camera.aspect_ratio=1.0
        camera.fov=2*Math.atan(565.0/4800)*180/Math::PI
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
      start=JSON.parse(File.read(file('../Calicut-start.autosad.json'),encoding:'UTF-8'))
      @dialog.execute_script(<<~JS)
        (async()=>{
          #{File.read(file('weave_flow.js'),encoding:'UTF-8')}
          const $=id=>document.getElementById(id);
          const until=async (fn,what)=>{for(let n=0;n<600;n++){if(fn())return;await new Promise(r=>setTimeout(r,100))}throw Error('timeout '+what+' '+$('toast').textContent)};
          await until(()=>window.StudioCanvas&&$('workshopOpen'),'panel');
          StudioCanvas.clear();StudioCanvas.add({recipe:#{JSON.generate(start.fetch('recipe'))}});
          const t=performance.now(),report=await weaveFlow();
          sketchup.workshop_progress('flow',[report,Math.round(performance.now()-t)]);
          const made=JSON.stringify(StudioCanvas.history.current.recipe);
          const count=StudioCanvas.history.entries.length;
          let s=performance.now();
          $('saveProject').click();
          await until(()=>$('toast').textContent.includes('已儲存'),'save');
          sketchup.workshop_progress('saved_canvas',[Math.round(performance.now()-s),count]);
          StudioCanvas.clear();
          await until(()=>!$('openProject').disabled,'idle');
          s=performance.now();
          $('openProject').click();
          await new Promise(r=>setTimeout(r,200));
          if($('modal').open)$('yes').click();
          await until(()=>JSON.stringify(StudioCanvas.history.current?.recipe??null)===made,'reopen');
          if(StudioCanvas.history.entries.length!==count)throw Error('versions '+StudioCanvas.history.entries.length);
          sketchup.workshop_progress('reopened_canvas',[Math.round(performance.now()-s),count]);
          await until(()=>!$('send').disabled,'send');
          s=performance.now();
          $('send').click();
          await until(()=>StudioCanvas.hasHostCandidateMatch(),'preview');
          sketchup.workshop_progress('ready',[Math.round(performance.now()-s)]);
        })().catch(e=>sketchup.workshop_progress('error',e.message));
      JS
    end
  end
  def verify_workshop(role)
    guard
    g=root
    raise 'role' unless g.get_attribute(DICT,'role')==role
    pieces=g.entities.grep(Sketchup::Group)
    raise 'count' unless pieces.size==15
    slots={}
    counts=Hash.new(0)
    total=0
    pieces.each do |part|
      key=part.get_attribute(DICT,'material_group')
      faces=part.entities.grep(Sketchup::Face)
      mat=faces.first.material
      raise 'material spread' unless mat && faces.all?{|f|f.material==mat&&f.back_material==mat}
      raise 'texture lost' unless !!mat.texture==(key=='炭黑布')
      slots[key] ||= mat
      raise 'split slot' unless slots[key]==mat
      counts[key]+=1
      total+=faces.length
    end
    raise 'incorrect slots' unless slots.values.uniq.size==4 && counts=={'炭黑布'=>2,'黑色管材'=>8,'編繩'=>4,'腳墊'=>1}
    dims=[g.bounds.width,g.bounds.height,g.bounds.depth].map{|n|(n.to_f*25.4).round(4)}
    note(role,[dims,total,counts])
    raise 'below floor' unless (g.bounds.min.z.to_f*25.4).abs<0.001
    raise 'wrong dimensions' unless dims==[698.5,660.4,850.9]
  end
end
