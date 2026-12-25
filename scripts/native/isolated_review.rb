# frozen_string_literal: true
# Run only from a fresh fixture directory with a session-specific PID file.
require 'json'
module CanvasIsolatedReview
  extend self
  DICT = 'autosad_furniture_studio'
  def file(name)
    File.expand_path(name, __dir__)
  end
  def note(event, value = nil)
    File.open(file('review.jsonl'), 'a:UTF-8') { |f| f.puts JSON.generate([Time.now.strftime('%T.%L'), event, value]) }
  end
  def guard
    m = Sketchup.active_model
    raise 'wrong PID' unless File.read(file('pid.txt')).strip == Process.pid.to_s
    raise 'wrong file' unless m && m.valid? && !m.path.empty? && File.expand_path(m.path).casecmp?(@path)
    raise 'active edit' unless m.selection.empty? && m.active_path.nil?
    raise 'switched model' if @m && !@m.equal?(m)
    m
  end
  def later(delay=0.35,&block)
    UI.start_timer(delay,false) do
      begin
        guard
        block.call
      rescue Exception => error
        note('failure',[error.class.name,error.message[0,240],error.backtrace.first(3)])
        @controller&.close
        if @studio && @path==file('blank.skp') && guard.modified? && !File.exist?(file('incomplete.skp'))
          @path=file('incomplete.skp') if @m.save(file('incomplete.skp'))
        end
        Sketchup.quit if @m && guard.equal?(@m) && !@m.modified?
      end
    end
  end
  def root
    groups=@m.entities.grep(Sketchup::Group)
    raise 'unexpected entities' unless groups.size==1 && @m.entities.size==1
    groups.first
  end
  def check_geometry(role)
    guard
    g=root
    raise 'wrong role' unless g.get_attribute(DICT,'role')==role
    parts=g.entities.grep(Sketchup::Group)
    raise 'wrong part count' unless parts.size==@recipe['parts'].size
    bb=g.bounds
    dims=[bb.width,bb.height,bb.depth,bb.min.z].map{|v| (v.to_f*25.4).round(3)}
    faces=0
    slots={}
    parts.each do |part|
      id=part.get_attribute(DICT,'part_id')
      spec=@recipe['parts'].find{|p| p['id']==id}
      raise 'part mismatch' unless spec && part.name==spec['name'] && !part.locked?
      fs=part.entities.grep(Sketchup::Face)
      raise 'missing geometry' if fs.empty?
      faces+=fs.size
      slot=spec['material_group']
      if slot
        mat=fs.first.material
        raise 'material mismatch' unless mat && mat.color.to_a.first(3)==spec['color']
        slots[slot] ||= mat
        raise 'split material slot' unless slots[slot]==mat
      end
    end
    record=JSON.parse(g.get_attribute(DICT,'recipe_json'))
    raise 'recipe mismatch' unless record['parts'].map{|p| p['id']}==@recipe['parts'].map{|p| p['id']}
    note(role,[dims,parts.size,faces,slots.size])
    raise 'size mismatch' unless dims.zip(@dims).all?{|a,b| (a-b).abs<0.2}
  end
  def identity
    info=@preview.info
    {'expected_root_pid'=>info.fetch('root_pid').to_s,'expected_transform'=>info.fetch('root_transform')}
  end
  def run
    @m=guard
    raise 'not an empty fixture' unless @m.entities.size==0 && !@m.modified?
    note('dedicated blank',[Sketchup.version,RUBY_VERSION,Process.pid])
    if defined?(Autosad::FurnitureStudio)
      prev=Autosad::FurnitureStudio
      raise 'another controller is active' if prev.instance_variable_get(:@controller)
      note('preloaded version',prev::VERSION)
      Autosad.send(:remove_const,:FurnitureStudio) # test process only
    end
    entry=file('rbz/autosad_furniture_studio.rb')
    file_loaded(entry)
    require entry
    require file('rbz/autosad_furniture_studio/main.rb')
    fs=Autosad::FurnitureStudio
    if File.file?(file('product.json'))
      raise 'unexpected build' unless fs::VERSION=='1.7.0' && fs::Preview.instance_method(:stage).source_location.first.start_with?(file('rbz'))
      require_relative 'product_scene'
      return product_scene(fs)
    end
    @frame=File.file?(file('frame.json'))
    @seat=@frame || File.file?(file('seat.json'))
    @structure=@seat || File.file?(file('structure.json'))
    cleaning=File.file?(file('cleanup.json'))
    expected=@seat ? '1.5.0' : (@structure ? '1.4.0' : (cleaning ? '1.3.0' : '1.2.0'))
    expected='1.6.0' if @frame
    raise 'wrong extension' unless fs::VERSION==expected && fs::Preview.instance_method(:stage).source_location.first.start_with?(file('rbz'))
    return review_cleanup(fs) if @structure
    return review_cleanup(fs) if cleaning
    if File.file?(file('readback.skp'))
      switch(file('readback.skp')){review_panel(fs)}
      return
    end
    fs.show_panel
    @controller=fs.instance_variable_get(:@controller)
    @preview=@controller.instance_variable_get(:@preview)
    @dialog=@controller.instance_variable_get(:@dialog)
    @dialog.add_action_callback('local_review') do |_ctx,stage,data|
      note(stage,data)
      later{sample(data)} if stage=='html' && !@started
    end
    later(2) do
      @dialog.execute_script("(()=>{const el=id=>document.getElementById(id);el('sample').click();el('send').click();setTimeout(()=>sketchup.local_review('html',[el('count').textContent,typeof ProportionFit,typeof AssetLibrary]),1200);})()")
    end
  end
  def review_cleanup(fs)
    fs.show_panel
    @controller=fs.instance_variable_get(:@controller)
    @preview=@controller.instance_variable_get(:@preview)
    @dialog=@controller.instance_variable_get(:@dialog)
    @dialog.add_action_callback('check_cleanup') do |_ctx,event,data|
      note(event,data)
      later do
        raise 'panel failed' unless event=='ready' && !@started
        @started=true
        @recipe=@preview.info.fetch('recipe')
        raise 'unexpected grouping' unless @recipe['parts'].size==(@structure ? 15 : 11) && @recipe['parts'].map{|p|p['material_group']}.uniq.size==2
        @dims=@structure ? [650,740,750,0] : [550.261,525.001,750,0]
        check_geometry('preview')
        @preview.fit_preview
        @controller.dispatch('accept',identity)
        check_geometry('accepted')
        @controller.close
        @controller=nil
        dest=file(@seat ? 'EKENASET-seat.skp' : (@structure ? 'EKENASET-650.skp' : 'KRYLBO-clean.skp'))
        dest=file('EKENASET-frame.skp') if @frame
        raise 'existing output' if File.exist?(dest)
        guard
        raise 'save failed' unless @m.save(dest)
        @path=dest
        guard
        note('saved')
        later(1){switch(file('other.skp')){switch(dest){verify}}}
      end
    end
    return review_structure if @structure
    later(2) do
      @dialog.execute_script(<<~JS)
        (async()=>{
          const $=id=>document.getElementById(id);
          const wait=async fn=>{for(let i=0;i<500;i++){if(fn())return;await new Promise(r=>setTimeout(r,100))}throw Error('timeout '+$('cleanNotice').textContent+' '+$('toast').textContent)};
          const doc=#{File.read(file('cleanup.json'),encoding:'UTF-8')};
          StudioCanvas.add({recipe:doc.recipe,root_transform:doc.root_transform});
          const input=$('imageFiles'), list=new DataTransfer();
          for(const p of doc.images)list.items.add(new File([Uint8Array.from(atob(p.data),c=>c.charCodeAt(0))],p.name,{type:p.mime}));
          input.files=list.files;input.dispatchEvent(new Event('change'));
          await wait(()=>document.querySelectorAll('.images select').length===1);
          const role=document.querySelector('.images select');role.value='angle';role.dispatchEvent(new Event('change'));
          const start=performance.now();
          $('cleanOpen').click();
          await wait(()=>!$('cleanApply').disabled);
          const info=['yawInfo','joinInfo','feetInfo','slotsInfo'].map(id=>$(id).textContent);
          if(!info[0].includes('180°'))throw Error('orientation');
          $('cleanApply').click();
          const ready=performance.now();
          $('send').click();
          await wait(()=>StudioCanvas.hasHostCandidateMatch());
          sketchup.check_cleanup('ready',[...info,Math.round(ready-start),Math.round(performance.now()-ready)]);
        })().catch(e=>sketchup.check_cleanup('js failure',e.message));
      JS
    end
  end
  def review_structure
    later(2) do
      doc=JSON.parse(File.binread(file(@frame ? 'frame.json' : (@seat ? 'seat.json' : 'structure.json'))))
      data=JSON.generate(Autosad::FurnitureStudio::Recipe.validate(doc.fetch('recipe')))
      @dialog.execute_script(<<~JS)
        (async()=>{
          const $=id=>document.getElementById(id);
          const wait=async fn=>{for(let i=0;i<400;i++){if(fn())return;await new Promise(r=>setTimeout(r,100))}throw Error('timeout '+$('structureNotice').textContent+' '+$('toast').textContent)};
          StudioCanvas.add({recipe:#{data}});
          const start=performance.now();
          $('structureOpen').click();
          const pairs=$('pairList').querySelectorAll('input:checked').length;
          const shafts=$('segmentList').querySelectorAll('button').length;
          const fields=[['specWidth',650],['specDepth',740],['specHeight',750]];
          const seat=#{@seat ? 'true' : 'false'};
          if(seat){
            $('useSeatSpec').click();
            if(['seatPart','armLeft','armRight'].map(k=>$(k).value).join()!=='part_02,part_05,part_04')throw Error('anchor mismatch');
            fields.push(['targetSeatWidth',550],['targetSeatDepth',520],['targetSeatHeight',440],['targetArmHeight',620]);
          }else if(pairs!==2 || shafts!==2)throw Error('structure mismatch');
          for(const [id,value] of fields){
            $(id).value=value;$(id).dispatchEvent(new Event('input'));
          }
          $('specPreview').click();await wait(()=>!$('structureApply').disabled);
          if(seat && (Array.from($('seatReadings').querySelectorAll('b'),el=>el.textContent).join()!=='550,520,440,620' ||
             $('seatAlert').hidden!==#{@frame ? 'true' : 'false'} || !$('structureNotice').textContent.includes('33 對')))throw Error('seat preview mismatch');
          if(#{@frame ? 'true' : 'false'}){
            if(!$('frameReport').textContent.includes('支架保形') || $('seatFootprint').disabled)throw Error('frame trial mismatch');
            $('seatFootprint').click();
          }
          $('structureApply').click();
          const ready=performance.now();
          $('send').click();await wait(()=>StudioCanvas.hasHostCandidateMatch());
          sketchup.check_cleanup('ready',[pairs,shafts,Math.round(ready-start),Math.round(performance.now()-ready)]);
        })().catch(e=>sketchup.check_cleanup('js failure',e.message));
      JS
    end
  end
  def review_panel(fs)
    asset=JSON.parse(File.binread(file('asset.json')))
    @recipe=asset.fetch('recipe')
    @dims=asset.fetch('dimensions')+[0]
    check_geometry('accepted')
    fs.show_panel
    @controller=fs.instance_variable_get(:@controller)
    @dialog=@controller.instance_variable_get(:@dialog)
    @dialog.add_action_callback('local_review') do |_ctx,stage,data|
      note(stage,data)
      later do
        raise 'photo fit did not finish' unless stage=='checked' && data[0]==3 && data[1]==true
        check_geometry('accepted')
        @controller.close
        raise 'unexpected change' if guard.modified?
        note('done')
        Sketchup.quit
      end
    end
    later(2) do
      @dialog.execute_script(<<~JS)
        (async()=>{
          const $=id=>document.getElementById(id);
          const wait=async fn=>{for(let i=0;i<300;i++){if(fn())return;await new Promise(r=>setTimeout(r,100))}throw Error('timeout')};
          const doc=#{File.read(file('case.json'),encoding:'UTF-8')};
          const asset=SpanEdit.apply(doc.recipe,doc.root_transform,{axis:0,target:491.49});
          StudioCanvas.add(asset);
          const input=$('imageFiles'), list=new DataTransfer();
          for(const p of doc.images)list.items.add(new File([Uint8Array.from(atob(p.data),c=>c.charCodeAt(0))],p.name,{type:p.mime}));
          input.files=list.files;input.dispatchEvent(new Event('change'));
          await wait(()=>document.querySelectorAll('.images select').length===3);
          document.querySelectorAll('.images select').forEach((s,i)=>{s.value=doc.images[i].view;s.dispatchEvent(new Event('change'))});
          $('shapeOpen').click();document.querySelector('[data-shape=fit]').click();
          $('lockDepth').checked=true;$('shapeRun').click();
          await wait(()=>$('shapeRun').textContent==='計算預覽');
          sketchup.local_review('checked',[$('fitScores').children.length,!$('shapeApply').disabled,$('shapeStats').textContent,$('fitScores').innerText]);
        })().catch(e=>sketchup.local_review('js failure',e.message));
      JS
    end
  end
  def sample(data)
    return if @started
    @started=true
    raise 'panel failed' unless data==['19','object','object']
    @recipe=@preview.info.fetch('recipe')
    @dims=[720,750,790,0]
    check_geometry('preview')
    @controller.dispatch('apply_dimensions',identity.merge('width'=>800))
    @dims[0]=800
    check_geometry('preview')
    Sketchup.undo
    later(1) do
      @dims[0]=720
      check_geometry('preview')
      note('undo')
      Sketchup.send_action('editRedo:')
      later(1) do
        @dims[0]=800
        check_geometry('preview')
        note('redo')
        @controller.dispatch('discard',identity)
        raise 'discard failed' unless @m.entities.size==0
        later{stage}
      end
    end
  end
  def stage
    asset=JSON.parse(File.binread(file('asset.json')))
    @recipe=asset.fetch('recipe')
    @dims=asset.fetch('dimensions')+[0]
    2.times do
      guard
      t=Time.now
      @controller.dispatch('apply_recipe',asset.slice('recipe','root_transform'))
      note('stage seconds',(Time.now-t).round(3))
      check_geometry('preview')
      count=@m.materials.size
      raise 'duplicate materials' if @count && @count!=count
      @count=count
    end
    @preview.fit_preview
    later(1) do
      @controller.dispatch('accept',identity)
      check_geometry('accepted')
      @controller.close
      @controller=nil
      dest=file('Meja.skp')
      raise 'existing output' if File.exist?(dest)
      guard
      raise 'save failed' unless @m.save(dest)
      @path=dest
      guard
      note('saved')
      later(1){switch(file('other.skp')){switch(dest){verify}}}
    end
  end
  def switch(path,&block)
    raise 'modified document' if guard.modified?
    raise 'open failed' unless Sketchup.open_file(path)
    @path=path
    @m=nil
    later(1){@m=guard;block.call}
  end
  def verify
    check_geometry('accepted')
    note('reopened')
    raise 'modified fixture' if @m.modified?
    note('done')
    Sketchup.quit
  end
  @path=file('blank.skp')
  note('startup',Process.pid)
  later(5){run}
end
