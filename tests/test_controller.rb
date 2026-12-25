# frozen_string_literal: true
require 'minitest/autorun'
require 'fileutils'
require 'tmpdir'

module Sketchup
  class Group
    attr_accessor :parent, :role
    def valid?; true; end
    def get_attribute(_dictionary,key); @role if key=='role'; end
  end
  class << self
    attr_accessor :active_model
    def defaults
      @defaults ||= {}
    end
    def read_default(section, name, default)
      defaults.fetch([section, name], default)
    end
    def write_default(section, name, value)
      defaults[[section, name]] = value
    end
  end
end

module UI
  class << self
    attr_accessor :selected_path
    def savepanel(_title, _directory, _filename)
      selected_path
    end
    def openpanel(_title, _directory, _filter)
      selected_path
    end
  end
end

require_relative '../extension/autosad_furniture_studio/controller'

class ControllerStateTest < Minitest::Test
  class Model
    def active_path; nil; end
  end
  class Candidate
    attr_reader :staged
    attr_reader :root_transform
    def stage(recipe, root_transform: nil); @staged = recipe; @root_transform = root_transform; end
    def info
      { 'state' => 'preview', 'part_count' => 6, 'dimensions_mm' => { 'width' => 620, 'depth' => 460, 'height' => 550 }, 'can_accept' => true, 'recipe' => @staged, 'root_transform' => @root_transform }
    end
  end
  class Transport
    attr_reader :stopped
    def stop; @stopped = true; end
    def drain; []; end
  end
  class ProtocolPeer < Transport
    attr_reader :calls
    def initialize
      @calls = []
    end

    def request(method, payload, &callback)
      @calls << [method, payload, callback]
    end

    def reply(result, error = nil)
      @calls.last[2].call(result, error)
    end
  end

  def setup
    Sketchup.defaults.clear
    @model = Model.new
    Sketchup.active_model = @model
    @controller = Autosad::FurnitureStudio::Controller.new(@model)
    @pending = Autosad::FurnitureStudio::Cloud3D::PendingTask.new(@controller.instance_variable_get(:@images).directory)
    @controller.instance_variable_set(:@pending_task, @pending)
    @messages = []
    messages = @messages
    @controller.define_singleton_method(:emit) { |message| messages << message }
    @candidate = Candidate.new
    @transport = Transport.new
    {
      :@preview => @candidate, :@client => @transport, :@connected => true,
      :@busy => true, :@thread_id => 'thread-1', :@turn_id => 'turn-1', :@job_revision => 0
    }.each { |key, value| @controller.instance_variable_set(key, value) }
  end

  def teardown
    directory = @controller.instance_variable_get(:@images).directory
    FileUtils.remove_entry(directory)
  end

  def test_library_export_uses_native_choice_and_contains_only_a_portable_item
    @controller.instance_variable_set(:@busy, false)
    directory = @controller.instance_variable_get(:@images).directory
    @controller.instance_variable_set(:@library_store, Autosad::FurnitureStudio::LibraryStore.new(directory))
    item = { 'kind'=>'finish', 'name'=>'灰', 'category'=>'漆', 'color'=>'#999999', 'opacity'=>1 }
    UI.selected_path = nil
    assert @controller.dispatch('library_export','item'=>item)['cancelled']
    UI.selected_path = File.join(directory, 'fixture.autosad-asset.json')
    assert @controller.dispatch('library_export','item'=>item)['saved']
    assert_equal item, JSON.parse(File.binread(UI.selected_path))
    assert_nil @candidate.staged
  ensure
    UI.selected_path = nil
  end

  def test_library_dispatch_is_local_and_requires_exact_payloads
    directory = File.join(@controller.instance_variable_get(:@images).directory, 'library')
    @controller.instance_variable_set(:@library_store, Autosad::FurnitureStudio::LibraryStore.new(directory))
    item = { 'kind'=>'finish', 'name'=>'灰', 'category'=>'漆', 'color'=>'#999999', 'opacity'=>1 }
    assert_equal({ 'items'=>[] }, @controller.dispatch('library_list', {}))
    meta = @controller.dispatch('library_add', 'item'=>item).fetch('item')
    id = meta.fetch('id')
    assert_equal item, meta.except('id', 'createdAt')
    assert_equal({ 'items'=>[meta] }, @controller.dispatch('library_list', {}))
    assert_equal({ 'item'=>meta }, @controller.dispatch('library_get', 'id'=>id))
    [{}, { 'id'=>'../bad' }, { 'id'=>id, 'path'=>'other' }].each do |payload|
      assert_raises(ArgumentError) { @controller.dispatch('library_remove', payload) }
    end
    assert_equal({ 'removed'=>true }, @controller.dispatch('library_remove', 'id'=>id))
    assert_empty @messages
    assert_nil @candidate.staged
  end

  def busy?
    @controller.instance_variable_get(:@busy)
  end

  def valid_response
    JSON.generate('message' => '候選已整理，背面依對稱假設。',
                  'recipe_json' => JSON.generate(Autosad::FurnitureStudio::Recipe.demo))
  end

  def complete(status = 'completed')
    @controller.handle_message('method' => 'turn/completed', 'params' => {
      'threadId' => 'thread-1', 'turn' => { 'id' => 'turn-1', 'status' => status }
    })
  end

  def test_final_message_is_not_applied_until_successful_completion
    @controller.handle_message('method' => 'item/completed', 'params' => {
      'threadId' => 'thread-1', 'turnId' => 'turn-1', 'item' => { 'type' => 'agentMessage', 'text' => valid_response }
    })
    assert_nil @candidate.staged
    complete
    assert_equal 6, @candidate.staged['parts'].length
    refute busy?
    refute @transport.stopped
  end

  def test_lost_process_preserves_candidate_and_reports_no_confirmed_result
    old = Autosad::FurnitureStudio::Recipe.demo
    @candidate.stage(old)
    @controller.handle_message('method'=>'transport/exit', 'params'=>{'exitCode'=>9})
    assert_same old, @candidate.staged
    refute busy?
    assert @transport.stopped
    assert_nil @controller.instance_variable_get(:@client)
    assert_includes JSON.generate(@messages), '結束碼 9'
    assert_includes JSON.generate(@messages), '避免重複送出'
  end

  def test_delivered_item_before_unconfirmed_exit_offers_only_a_local_copy
    @controller.handle_message('method'=>'item/completed','params'=>{'threadId'=>'thread-1','turnId'=>'turn-1',
       'item'=>{'type'=>'agentMessage','text'=>valid_response}})
    @controller.handle_message('method'=>'transport/exit','params'=>{'exitCode'=>2})
    assert_nil @candidate.staged
    assert_equal Autosad::FurnitureStudio::Recipe.demo, @messages.last.dig('data','recipe')
    assert_equal 'recoverable', @messages.last['event']
    refute busy?
  end

  def crowded_response
    recipe = { 'version'=>1, 'unit'=>'mm', 'name'=>'格柵櫃', 'parts'=>[
      { 'id'=>'slat', 'name'=>'格柵', 'kind'=>'box', 'size'=>[8,20,860], 'position'=>[0,0,430], 'linear_count'=>120, 'step'=>[16,0,0] }
    ] }
    JSON.generate('message'=>'完成', 'recipe_json'=>JSON.generate(recipe))
  end

  def test_reply_over_the_part_limit_is_joined_staged_and_reported
    @controller.instance_variable_set(:@final_text, crowded_response)
    complete
    assert_equal 60, @candidate.staged['parts'].length
    assert_nil @controller.instance_variable_get(:@compact)
    text = @messages.reverse.find { |m| m['event'] == 'chat_done' }.dig('data', 'text')
    assert text.start_with?("完成\n")
    assert_includes text, '格柵：120 件合為 60 件'
    refute @messages.any? { |m| m['event'] == 'error' }
    refute busy?
  end

  def test_draft_recovered_after_disconnect_is_joined_and_reported
    @controller.instance_variable_set(:@final_text, crowded_response)
    @controller.handle_message('method'=>'transport/exit','params'=>{'exitCode'=>2})
    assert_nil @candidate.staged
    assert_equal 'recoverable', @messages.last['event']
    assert_equal 60, @messages.last.dig('data','recipe','parts').length
    assert_includes @messages.last.dig('data','note'), '格柵：120 件合為 60 件'
  end

  def test_unconfirmed_exit_after_edit_or_cancellation_cannot_offer_a_draft
    @controller.instance_variable_set(:@final_text, valid_response)
    @controller.document_changed
    @controller.handle_message('method'=>'transport/exit')
    refute @messages.any?{|m|m['event']=='recoverable'}
    assert_nil @candidate.staged
  end

  def test_interrupted_completion_never_applies_candidate
    @controller.instance_variable_set(:@final_text, valid_response)
    @controller.instance_variable_set(:@cancel_requested, true)
    complete
    assert_nil @candidate.staged
    refute busy?
  end

  def test_reports_actual_dimensions_and_clearance_without_resizing_or_leaking_targets
    @controller.instance_variable_set(:@job_dimensions, { 'width' => 650, 'height' => 550 })
    @controller.instance_variable_set(:@final_text, valid_response)
    @candidate.define_singleton_method(:info) { super().merge('bottom_mm' => -2.25) }
    complete
    text = @messages.find { |m| m['event']=='chat_done' }.dig('data','text')
    assert_includes text, '寬度輸入 650 mm，實測 620 mm'
    assert_includes text, '底部 Z 為 -2.25 mm'
    refute_includes text, '高度輸入'
    assert_equal({'width'=>650},@messages.find{|m|m['event']=='preview'}.dig('data','target_dimensions'))
    assert_nil @controller.instance_variable_get(:@job_dimensions)
    assert_equal Autosad::FurnitureStudio::Recipe.demo, @candidate.staged
  end

  def test_preview_event_is_sent_once_and_undo_is_republished
    @controller.instance_variable_set(:@busy,false)
    @controller.document_changed
    @controller.receive(JSON.generate('id'=>'1','action'=>'apply_recipe','payload'=>{'recipe'=>Autosad::FurnitureStudio::Recipe.demo}))
    @controller.tick
    assert_equal 1, @messages.count{|m|m['event']=='preview'}
    assert_equal({},@messages.find{|m|m['id']=='1'}['result'])
    @controller.document_changed
    @controller.tick
    assert_equal 2, @messages.count{|m|m['event']=='preview'}
  end

  def test_skp_copy_requires_current_acceptance_and_fresh_native_destination
    @controller.instance_variable_set(:@busy,false)
    group=Sketchup::Group.new
    group.parent=@model
    group.role='accepted'
    @model.define_singleton_method(:find_entity_by_persistent_id){|id| group if id==88 }
    @model.define_singleton_method(:path){ '' }
    @model.define_singleton_method(:save_copy){|p| File.binwrite(p,'test file') }
    payload={'expected_root_pid'=>'88'}
    copy=-> { @controller.dispatch('save_skp_copy',payload) }
    assert_raises(RuntimeError) { copy.call }
    @candidate.define_singleton_method(:accept){ info.merge('state'=>'accepted','root_pid'=>'88') }
    @controller.dispatch('accept',{})
    UI.selected_path=nil
    assert copy.call['cancelled']
    Dir.mktmpdir do |dir|
      payload['path']=File.join(dir,'ignored.skp')
      UI.selected_path=File.join(dir,'test.txt')
      assert_raises(ArgumentError) { copy.call }
      UI.selected_path=File.join(dir,'new')
      assert_equal 'new.skp',copy.call['name']
      refute File.exist?(payload['path'])
      assert_raises(ArgumentError) { copy.call }
      group.role='preview'
      assert_raises(RuntimeError) { copy.call }
    end
  end

  def test_retry_notification_does_not_unlock_or_invalidate_live_turn
    @controller.handle_message('method' => 'error', 'params' => {
      'threadId' => 'thread-1', 'error' => { 'message' => 'transient' }, 'willRetry' => true
    })
    assert busy?
    refute @transport.stopped
    assert_equal 'thread-1', @controller.instance_variable_get(:@thread_id)
  end

  def test_replacing_then_discarding_does_not_restore_old_copy_permission
    @controller.instance_variable_set(:@busy, false)
    @candidate.define_singleton_method(:accept) { info.merge('state' => 'accepted', 'root_pid' => '88') }
    @candidate.define_singleton_method(:cancel) { { 'state' => 'cancelled' } }
    @controller.dispatch('accept', {})
    assert_equal '88', @controller.instance_variable_get(:@accepted_pid)
    @controller.dispatch('apply_recipe', 'recipe' => Autosad::FurnitureStudio::Recipe.demo)
    @controller.dispatch('discard', {})
    assert_nil @controller.instance_variable_get(:@accepted_pid)
    assert_raises(RuntimeError) { @controller.dispatch('save_skp_copy', 'expected_root_pid' => '88') }
  end

  def test_explicit_recipe_read_has_one_full_reply
    @controller.instance_variable_set(:@busy, false)
    @candidate.stage(Autosad::FurnitureStudio::Recipe.demo)
    @controller.receive(JSON.generate('id' => 'read', 'action' => 'get_recipe'))
    assert_equal 1, @messages.size
    assert_equal Autosad::FurnitureStudio::Recipe.demo, @messages.first.dig('result', 'recipe')
  end

  def test_uncertain_failure_disconnects_and_rejects_late_output
    @controller.handle_message('method' => 'error', 'params' => {
      'threadId' => 'thread-1', 'error' => { 'message' => 'failed' }, 'willRetry' => false
    })
    assert @transport.stopped
    refute busy?
    @controller.instance_variable_set(:@final_text, valid_response)
    complete
    assert_nil @candidate.staged
  end

  def test_known_completed_turn_cannot_finish_a_new_turn_before_its_ack
    @controller.instance_variable_set(:@final_text, JSON.generate('message' => '請補尺寸', 'recipe_json' => ''))
    complete
    @controller.instance_variable_set(:@busy, true)
    @controller.instance_variable_set(:@turn_id, nil)
    refute @controller.active_event?('threadId' => 'thread-1', 'turnId' => 'turn-1')
  end

  def test_changed_document_or_model_revision_preserves_existing_model
    @controller.instance_variable_set(:@final_text, valid_response)
    @controller.document_changed
    complete
    assert_nil @candidate.staged
    refute busy?
    assert @messages.any? { |msg| msg.dig('data', 'message').to_s.include?('模型已被編輯') }
  end

  def test_switched_document_rejects_completion
    @controller.instance_variable_set(:@final_text, valid_response)
    Sketchup.active_model = Model.new
    complete
    assert_nil @candidate.staged
    refute busy?
  end

  def test_watchdog_disconnects_without_touching_candidate
    @controller.instance_variable_set(:@job_started, Process.clock_gettime(Process::CLOCK_MONOTONIC) - 301)
    @controller.tick
    assert @transport.stopped
    refute busy?
    assert_nil @candidate.staged
  end

  def test_active_turn_progress_extends_idle_deadline_but_not_total_deadline
    now = Process.clock_gettime(Process::CLOCK_MONOTONIC)
    @controller.instance_variable_set(:@job_started, now - 301)
    @controller.handle_message('method'=>'item/completed', 'params'=>{
      'threadId'=>'thread-1','turnId'=>'turn-1','item'=>{'type'=>'reasoning'}
    })
    @controller.tick
    assert busy?
    refute @transport.stopped
    @controller.instance_variable_set(:@job_started, now - 1801)
    @controller.tick
    assert @transport.stopped
    refute busy?
    assert_nil @candidate.staged
  end

  def test_turn_may_run_past_fifteen_minutes_and_reports_its_duration
    now = Process.clock_gettime(Process::CLOCK_MONOTONIC)
    @controller.instance_variable_set(:@job_started, now - 1500)
    @controller.instance_variable_set(:@last_progress, now)
    @controller.tick
    assert busy?
    @controller.instance_variable_set(:@final_text, valid_response)
    complete
    preview = @messages.reverse.find { |msg| msg['event'] == 'preview' }
    assert_in_delta 1500, preview.dig('data', 'elapsed'), 5
    refute busy?
  end

  def test_unrelated_output_does_not_extend_watchdog
    @controller.instance_variable_set(:@job_started, Process.clock_gettime(Process::CLOCK_MONOTONIC) - 301)
    @controller.handle_message('method'=>'item/agentMessage/delta', 'params'=>{
      'threadId'=>'thread-1','turnId'=>'other','delta'=>'unrelated'
    })
    @controller.tick
    assert @transport.stopped
    refute busy?
  end

  def test_malformed_output_does_not_mutate_model
    @controller.instance_variable_set(:@final_text, '<script>bad</script>')
    complete
    assert_nil @candidate.staged
    refute busy?
    refute @transport.stopped # Completed response; no live turn remains.
  end

  def test_apply_recipe_is_guarded_and_returns_full_snapshot
    assert_raises(RuntimeError) { @controller.dispatch('apply_recipe', 'recipe' => Autosad::FurnitureStudio::Recipe.demo) }
    assert_nil @candidate.staged
    @controller.instance_variable_set(:@busy, false)
    transform = Autosad::FurnitureStudio::WorkspaceStore::IDENTITY.dup
    transform[0] = 2.0
    result = @controller.dispatch('apply_recipe', 'recipe' => Autosad::FurnitureStudio::Recipe.demo, 'root_transform' => transform)
    assert_equal Autosad::FurnitureStudio::Recipe.demo, result['recipe']
    assert_equal transform, result['root_transform']
    assert_nil @controller.instance_variable_get(:@thread_id)
    assert_nil @controller.instance_variable_get(:@turn_id)
    assert @messages.any? { |message| message['event'] == 'preview' && message.dig('data', 'recipe', 'parts').length == 6 }
  end

  def test_apply_recipe_rejects_wrong_document_and_invalid_geometry_without_staging
    @controller.instance_variable_set(:@busy, false)
    assert_raises(Autosad::FurnitureStudio::Recipe::ValidationError) { @controller.dispatch('apply_recipe', 'recipe' => { 'version' => 1 }) }
    assert_nil @candidate.staged
    Sketchup.active_model = Model.new
    assert_raises(RuntimeError) { @controller.dispatch('apply_recipe', 'recipe' => Autosad::FurnitureStudio::Recipe.demo) }
    assert_nil @candidate.staged
  end

  def test_apply_recipe_refuses_connecting_and_invalid_transform
    @controller.instance_variable_set(:@busy, false)
    @controller.instance_variable_set(:@connecting, true)
    assert_raises(RuntimeError) { @controller.dispatch('apply_recipe', 'recipe' => Autosad::FurnitureStudio::Recipe.demo) }
    @controller.instance_variable_set(:@connecting, false)
    assert_raises(Autosad::FurnitureStudio::WorkspaceStore::WorkspaceError) { @controller.dispatch('apply_recipe', 'recipe' => Autosad::FurnitureStudio::Recipe.demo, 'root_transform' => [1, 2, 3]) }
    assert_nil @candidate.staged
  end

  def test_send_preview_keeps_recipe_synchronized_with_current_owned_candidate
    @controller.instance_variable_set(:@busy, false)
    current = Autosad::FurnitureStudio::Recipe.demo
    current['name'] = 'Undo restored version'
    @candidate.stage(current)
    readback = @controller.dispatch('get_recipe', {})
    assert_equal current, readback['recipe']
    assert_equal current, @controller.instance_variable_get(:@recipe)
  end

  def test_workspace_operations_are_blocked_while_generation_is_running
    %w[save_workspace open_workspace].each do |action|
      assert_raises(RuntimeError) { @controller.dispatch(action, {}) }
    end
  end

  def test_workspace_file_picker_path_is_authoritative_and_open_never_stages_geometry
    @controller.instance_variable_set(:@busy, false)
    workspace = { 'format' => 'autosad-model-canvas', 'version' => 1, 'title' => 'Canvas',
                  'recipe' => Autosad::FurnitureStudio::Recipe.demo }
    Dir.mktmpdir do |directory|
      UI.selected_path = File.join(directory, 'selected.autosad.json')
      ignored_path = File.join(directory, 'must-not-be-written.json')
      result = @controller.dispatch('save_workspace', 'workspace' => workspace, 'path' => ignored_path)
      assert result['saved']
      assert_equal 'selected.autosad.json', result['name']
      refute File.exist?(ignored_path)
      opened = @controller.dispatch('open_workspace', 'path' => ignored_path)
      assert_equal workspace, opened['workspace']
      assert_nil @candidate.staged
    end
  ensure
    UI.selected_path = nil
  end

  def test_cancelling_workspace_file_picker_does_not_mutate_model
    @controller.instance_variable_set(:@busy, false)
    UI.selected_path = nil
    workspace = { 'format' => 'autosad-model-canvas', 'version' => 1, 'title' => 'Canvas' }
    assert @controller.dispatch('save_workspace', 'workspace' => workspace)['cancelled']
    assert @controller.dispatch('open_workspace', {})['cancelled']
    assert_nil @candidate.staged
  end

  def test_synchronous_queue_failure_releases_the_generation_lock
    @controller.instance_variable_set(:@busy, false)
    @controller.instance_variable_set(:@account, { 'type' => 'chatgpt' })
    @controller.instance_variable_set(:@model_name, 'fixture-model')
    assert_raises(NoMethodError) { @controller.start_generation('prompt' => 'Create a table') }
    refute busy?
    assert @transport.stopped
    assert_nil @candidate.staged
  end

  def test_save_recipe_uses_native_path_and_writes_only_validated_model_data
    recipe = Autosad::FurnitureStudio::Recipe.demo
    assert_raises(RuntimeError) { @controller.dispatch('save_recipe', 'recipe' => recipe) }
    @controller.instance_variable_set(:@busy, false)
    UI.selected_path = nil
    assert @controller.dispatch('save_recipe', 'recipe' => recipe)['cancelled']
    Dir.mktmpdir do |directory|
      ignored = File.join(directory, 'ignored.json')
      path = File.join(directory, '選取的邊桌.json')
      UI.selected_path = path
      saved = @controller.dispatch('save_recipe', 'recipe' => recipe, 'path' => ignored)
      assert_equal({ 'saved' => true, 'name' => File.basename(path) }, saved)
      refute File.exist?(ignored)
      assert_equal recipe, JSON.parse(File.binread(path))
      invalid = recipe.merge('name' => '')
      assert_raises(ArgumentError) { @controller.dispatch('save_recipe', 'recipe' => invalid) }
      assert_equal recipe, JSON.parse(File.binread(path))
      UI.selected_path = File.join(directory, 'model.skp')
      assert_raises(ArgumentError) { @controller.dispatch('save_recipe', 'recipe' => recipe) }
      refute File.exist?(UI.selected_path)
      assert_nil @candidate.staged
    end
  ensure
    UI.selected_path = nil
  end

  def test_accept_discard_and_resize_require_matching_snapshot_when_requested
    @controller.instance_variable_set(:@busy, false)
    matrix = Autosad::FurnitureStudio::WorkspaceStore::IDENTITY.dup
    @candidate.stage(Autosad::FurnitureStudio::Recipe.demo, root_transform: matrix)
    original = @candidate.info.merge('root_pid' => '9007199254740993')
    @candidate.define_singleton_method(:info) { original }
    writes = []
    @candidate.define_singleton_method(:accept) { writes << :accept; original.merge('state' => 'accepted') }
    @candidate.define_singleton_method(:cancel) { writes << :cancel; original.merge('state' => 'cancelled') }
    @candidate.define_singleton_method(:resize) { |_w, _d, _h| writes << :resize }
    guard = { 'expected_root_pid' => original['root_pid'], 'expected_transform' => matrix.dup }
    moved = matrix.dup
    moved[12] = 0.5
    %w[accept discard apply_dimensions].each do |action|
      before = writes.dup
      ['9007199254740992', 9007199254740993, '', nil].each do |wrong|
        assert_raises(RuntimeError) { @controller.dispatch(action, guard.merge('expected_root_pid' => wrong)) }
      end
      assert_raises(RuntimeError) { @controller.dispatch(action, guard.merge('expected_transform' => moved)) }
      assert_equal before, writes
      @controller.dispatch(action, guard)
    end
    assert_equal [:accept, :cancel, :resize], writes
  end

  def setup_parameter_turn
    prepare_peer
    @controller.dispatch('send', 'prompt'=>'依圖片判斷','family'=>'chair','dimensions'=>{'width'=>600},'canvas_context'=>false)
    assert_equal 'thread/start', @peer.calls.last.first
    @peer.reply('thread'=>{'id'=>'local-chair'},'approvalPolicy'=>'never','modelProvider'=>'openai','sandbox'=>{'type'=>'readOnly'})
    @peer.reply('account'=>{'type'=>'chatgpt'})
    assert_equal 'turn/start',@peer.calls.last.first
    body=@peer.calls.last[1]
    assert_equal 'low',body['effort']
    refute_includes JSON.generate(body),'previous_recipe'
    refute_includes JSON.generate(body),'fixture-view'
    JSON.generate('supported'=>true,'message'=>'估計','frame'=>'#cda881','accent'=>'#995728','width'=>520,'depth'=>540,'height'=>760,'seat'=>59,'dish'=>32,'splay'=>92,'back'=>105)
  end

  def test_estimate_has_no_scene_authority_and_explicit_size_wins
    reply=setup_parameter_turn
    previous=@candidate.staged
    @controller.instance_variable_set(:@final_text,reply)
    @controller.complete_turn('turn'=>{'status'=>'completed'})
    assert_same previous,@candidate.staged
    e=@messages.find{|m|m['event']=='parameters'}
    assert_equal 600,e.dig('data','parameters','width')
    assert_equal 540,e.dig('data','parameters','depth')
    assert_nil @controller.instance_variable_get(:@thread_id)
  end

  def test_stale_parameters_cannot_be_published
    reply=setup_parameter_turn
    @controller.document_changed
    @controller.instance_variable_set(:@final_text,reply)
    @controller.complete_turn('turn'=>{'status'=>'completed'})
    refute @messages.any?{|m|m['event']=='parameters'}
    refute busy?
  end

  def test_final_fragment_can_be_recovered_after_exit_in_same_batch_as_pending_ack
    reply=setup_parameter_turn
    callback=@peer.calls.last.last
    @peer.define_singleton_method(:drain) do
      callback.call(nil,{'code'=>-32000,'message'=>'disconnected'})
      [{'method'=>'item/agentMessage/delta','params'=>{'threadId'=>'local-chair','itemId'=>'i','delta'=>reply}},
       {'method'=>'transport/exit','params'=>{}}]
    end
    @controller.tick
    assert_equal 'recoverable',@messages.last['event']
    assert_equal 600,@messages.last.dig('data','parameters','width')
    refute busy?
  end

  def test_partial_result_not_recovered_and_total_timeout_explained
    reply=setup_parameter_turn
    @controller.instance_variable_set(:@job_started,Process.clock_gettime(Process::CLOCK_MONOTONIC)-1802)
    @controller.handle_message('method'=>'item/agentMessage/delta','params'=>{'threadId'=>'local-chair','delta'=>reply[0,30]})
    @controller.tick
    refute @messages.any?{|m|m['event']=='recoverable'}
    assert_includes JSON.generate(@messages),'總時間超過 30 分鐘'
  end

  def test_idle_timeout_preserves_only_a_valid_local_draft
    reply=setup_parameter_turn
    @controller.handle_message('method'=>'item/agentMessage/delta','params'=>{'threadId'=>'local-chair','itemId'=>'i','delta'=>reply})
    @controller.instance_variable_set(:@last_progress,Process.clock_gettime(Process::CLOCK_MONOTONIC)-306)
    @controller.tick
    assert_includes JSON.generate(@messages),'連續 5 分鐘'
    assert_equal 'recoverable',@messages.last['event']
    refute @messages.any?{|m|m['event']=='parameters'}
  end

  def request_decision(mode='plan')
    prepare_peer
    bytes = Base64.strict_encode64("\x89PNG\r\n\x1a\n".b)
    roles = mode=='review' ? %w[front side detail top bottom] : %w[front side]
    payload={'prompt'=>'量測','family'=>mode,'ticket'=>'fit_1','images'=>roles.map{|v|{'view'=>v,'data'=>bytes,'mime'=>'image/png'}},'canvas_context'=>false}
    @controller.dispatch('send',payload)
    cmd,init=@peer.calls.last
    assert_equal 'thread/start',cmd
    assert_includes init['developerInstructions'],mode=='review' ? 'error map' : 'strategy'
    @peer.reply('thread'=>{'id'=>'job'},'approvalPolicy'=>'never','modelProvider'=>'openai','sandbox'=>{'type'=>'readOnly'})
    @peer.reply('account'=>{'type'=>'chatgpt'})
    _,body=@peer.calls.last
    assert_equal ['text']+['localImage']*roles.length,body['input'].map{|item|item['type']}
    refute_includes body['input'].first['text'],'previous_recipe'
    assert_equal false,body['outputSchema']['additionalProperties']
    assert_equal %w[post beam pad bow row sweep weave],body['outputSchema'].dig('properties','parts','items','properties','kind','enum')
    member={'id'=>'leg','kind'=>'post','values'=>[32,-31,0,26,-24,55,5,5,6,6,1],
            'mirror'=>true,'count'=>1,'material'=>'frame','joins'=>[]}
    decision = { 'parts'=>[member],'links'=>[],'focus'=>'back','message'=>'修正曲面','supported'=>true }
    if mode=='review'
      decision.merge!('mesh_id'=>'mesh_example','checks'=>%w[components proportions junctions sections surfaces weave].to_h{|key|[key,'pass']},
                      'issues'=>[], 'revised'=>true)
    end
    decision
  end

  def test_adviser_scoped_decision_and_review
    original=request_decision('review')
    model=@candidate.staged
    @controller.instance_variable_set(:@final_text,JSON.generate(original))
    @controller.complete_turn('turn'=>{'status'=>'completed'})
    assert_equal original,@messages.find{|m|m['event']=='advice'}.dig('data','advice')
    assert_same model,@candidate.staged
    refute busy?
    assert_nil @controller.instance_variable_get(:@thread_id)
  end

  def test_adviser_declines_unknown_operation
    decision=request_decision
    [decision.merge('code'=>'arbitrary'),decision.merge('support'=>'custom'),decision.merge('focus'=>'other'),decision.merge('supported'=>'true')].each do |d|
      assert_raises(ArgumentError){Autosad::FurnitureStudio::Adviser.decode(JSON.generate(d),'plan')}
    end
    @controller.document_changed
    @controller.instance_variable_set(:@final_text,JSON.generate(decision))
    @controller.complete_turn('turn'=>{'status'=>'completed'})
    refute @messages.any?{|m|m.dig('data','advice')}
    refute busy?
  end

  def test_adviser_interrupted_does_not_publish_partial_result
    decision=request_decision
    @controller.instance_variable_set(:@final_text,JSON.generate(decision))
    @controller.handle_message('method'=>'transport/exit')
    refute @messages.any?{|m|m.dig('data','advice')||m['event']=='recoverable'}
    assert @messages.any?{|m|m['event']=='advice'&&m.dig('data','error')}
    refute busy?
  end

  def test_malformed_plan_reports_actionable_format_error_and_releases_turn
    data=request_decision
    data['links']=[{'a'=>'leg','b'=>'missing','port'=>'end','mate'=>'surface','kind'=>'fit','depth'=>5,'zone'=>[]}]
    @controller.instance_variable_set(:@final_text,JSON.generate(data))
    @controller.complete_turn('turn'=>{'status'=>'completed'})
    feedback=@messages.find{|m|m['event']=='advice'}.fetch('data')
    assert_equal true,feedback['format_error']
    assert_includes feedback['error'],'links[0]'
    refute busy?
  end

  def prepare_peer
    @controller.instance_variable_set(:@busy, false)
    @controller.instance_variable_set(:@account, { 'type' => 'chatgpt' })
    @controller.instance_variable_set(:@model_name, 'fixture-model')
    @controller.instance_variable_set(:@thread_params, {})
    @controller.instance_variable_set(:@client, @peer = ProtocolPeer.new)
    @candidate.stage(Autosad::FurnitureStudio::Recipe.demo)
    @controller.instance_variable_set(:@recipe, @candidate.staged)
    @candidate.define_singleton_method(:capture) { |_path| 'fixture-view.png' }
  end

  def test_views_are_ordered_and_do_not_include_the_native_screenshot
    prepare_peer
    bytes = Base64.strict_encode64("\x89PNG\r\n\x1a\n".b)
    images = %w[front bottom drawing side].map { |v| {'view'=>v,'data'=>bytes,'mime'=>'image/png'} }
    error = assert_raises(ArgumentError) do
      @controller.dispatch('send', 'prompt'=>'改支撐', 'images'=>images + [images.first])
    end
    assert_match(/最多可加入 4 張/, error.message)
    assert_empty @peer.calls
    @controller.dispatch('send', 'prompt'=>'改支撐', 'images'=>images)
    @peer.reply('account'=>{'type'=>'chatgpt'})
    input=@peer.calls.last[1]['input']
    assert_equal %w[text localImage localImage localImage localImage text localImage],input.map{|o|o['type']}
    assert_equal %w[front bottom drawing side],JSON.parse(input.first['text'].lines.last)['reference_views']
    @controller.finish_generation
    assert_raises(ArgumentError) { @controller.dispatch('send','prompt'=>'改','images'=>[images.first.merge('view'=>'unknown')]) }
  end

  def test_disconnect_does_not_recover_cancelled_or_incomplete_data
    @controller.instance_variable_set(:@final_text,valid_response)
    @controller.instance_variable_set(:@cancel_requested,true)
    @controller.handle_message('method'=>'transport/exit')
    refute @messages.any?{|m|m['event']=='recoverable'}
    assert_nil @candidate.staged
  end

  def test_new_canvas_excludes_prior_thread_geometry_and_viewport
    prepare_peer
    @candidate.define_singleton_method(:capture) { |_path| raise 'must not capture' }
    @controller.dispatch('send', 'prompt' => '建立一張椅子', 'canvas_context' => false)
    assert_equal 'thread/start', @peer.calls.last.first
    @peer.reply('thread' => { 'id' => 'new-id' }, 'approvalPolicy' => 'never',
                'modelProvider' => 'openai', 'sandbox' => { 'type' => 'readOnly', 'networkAccess' => false })
    assert_equal 'account/read', @peer.calls.last.first
    @peer.reply('account' => { 'type' => 'chatgpt', 'email' => 'private@example.com' })
    method, body = @peer.calls.last
    assert_equal 'turn/start', method
    assert_equal 'new-id', body['threadId']
    assert_equal ['text'], body['input'].map { |item| item['type'] }
    refute_includes body['input'].first['text'], 'previous_recipe'
    refute_includes body['input'].first['text'], 'measured_dimensions_mm'
    refute_includes JSON.generate(@messages), 'private@example.com'
  end

  def test_default_context_includes_current_candidate_and_viewport_only_after_recheck
    prepare_peer
    @controller.dispatch('send', 'prompt' => '修改右前腳')
    assert_equal ['account/read'], @peer.calls.map(&:first)
    @peer.reply('account' => { 'type' => 'chatgpt' })
    method, body = @peer.calls.last
    assert_equal 'turn/start', method
    assert_equal 'thread-1', body['threadId']
    assert_includes body['input'].first['text'], 'previous_recipe'
    assert_equal 'fixture-view.png', body['input'].last['path']
  end

  def test_compact_context_requires_same_native_candidate_and_skips_prefilled_axes
    prepare_peer
    @candidate.define_singleton_method(:info) { super().merge('root_pid' => '61') }
    recipe = { 'version'=>1, 'unit'=>'mm', 'name'=>'燈罩', 'parts'=>[
      { 'kind'=>'lathe', 'id'=>'shade', 'profile'=>[[310,0],[230,550]] }
    ] }
    @controller.instance_variable_set(:@busy, true)
    @controller.instance_variable_set(:@final_text, JSON.generate('message'=>'燈罩', 'recipe_json'=>JSON.generate(recipe)))
    complete
    assert_equal 'mesh', @candidate.staged['parts'].first['kind']
    @controller.dispatch('send', 'prompt'=>'縮小', 'dimensions'=>{'width'=>600,'height'=>550})
    @peer.reply('account'=>{'type'=>'chatgpt'})
    data = JSON.parse(@peer.calls.last[1]['input'].first['text'].lines.last)
    assert_equal recipe, data['previous_recipe']
    assert_equal({'width'=>600}, data['known_dimensions_mm'])
    @controller.finish_generation
    @candidate.define_singleton_method(:info) { super().merge('root_pid' => '62') }
    @controller.dispatch('send', 'prompt'=>'改色')
    @peer.reply('account'=>{'type'=>'chatgpt'})
    data = JSON.parse(@peer.calls.last[1]['input'].first['text'].lines.last)
    assert_equal 'mesh', data['previous_recipe']['parts'].first['kind']
  end

  def test_dense_reloaded_mesh_follows_the_current_turn_only
    prepare_peer
    prompt = Autosad::FurnitureStudio::FurniturePrompt
    raw = { 'version'=>1, 'unit'=>'mm', 'name'=>'大桌', 'parts'=>[
      { 'kind'=>'lathe', 'id'=>'top', 'profile'=>Array.new(12) { |n| [300,n] }, 'segments'=>200 }
    ] }
    encode = ->(r) { JSON.generate('message'=>'桌面', 'recipe_json'=>JSON.generate(r)) }
    recipe = Autosad::FurnitureStudio::Recipe.validate(prompt.decode(encode.call(raw))[1])
    @candidate.stage(recipe)
    @controller.dispatch('send', 'prompt'=>'將桌面改成灰色')
    @peer.reply('account'=>{'type'=>'chatgpt'})
    text = @peer.calls.last[1]['input'].first['text']
    assert_operator text.bytesize, :<, 1000
    source = JSON.parse(text.lines.last)['previous_recipe']
    part = source['parts'].first
    assert_equal 'existing_mesh', part['kind']
    assert_equal [600,600,11], part['local_size']
    part['color'] = [90,90,90]
    refs = @controller.instance_variable_get(:@job_meshes)
    ['id', 'local_size', 'vertices'].each do |key|
      bad = source.merge('parts'=>[part.merge(key=>'invalid')])
      assert_raises(ArgumentError) { prompt.decode(encode.call(bad), refs) }
    end
    @controller.instance_variable_set(:@final_text, encode.call(source))
    @controller.complete_turn('turn'=>{'status'=>'completed'})
    assert_nil @controller.instance_variable_get(:@job_meshes)
    assert_equal recipe['parts'].first.merge('color'=>[90,90,90]), @candidate.staged['parts'].first
    assert_raises(ArgumentError) { prompt.decode(encode.call(source)) }
  end

  def test_invalid_context_never_falls_back_to_existing_canvas
    prepare_peer
    assert_raises(ArgumentError) { @controller.dispatch('send', 'prompt' => '建立一張椅子', 'canvas_context' => 'false') }
    assert_empty @peer.calls
  end

  def test_changed_login_or_unreadable_account_never_sends_a_turn
    [[{ 'account' => { 'type' => 'apiKey' } }, nil], [nil, { 'message' => 'failed' }], [{}, nil]].each do |result, error|
      prepare_peer
      @controller.instance_variable_set(:@thread_id, 'thread-1')
      @controller.dispatch('send', 'prompt' => '調整椅背', 'canvas_context' => true)
      @peer.reply(result, error)
      assert_equal ['account/read'], @peer.calls.map(&:first)
      refute busy?
      assert_nil @controller.instance_variable_get(:@account)
      assert_nil @controller.instance_variable_get(:@thread_id)
    end
  end

  def test_stop_while_confirming_account_never_starts_turn
    prepare_peer
    @controller.dispatch('send', 'prompt' => '增加一張椅子')
    @controller.dispatch('interrupt', {})
    @peer.reply('account' => { 'type' => 'chatgpt' })
    assert_equal ['account/read'], @peer.calls.map(&:first)
    refute busy?
  end

  def test_existing_login_waits_for_vision_catalog_and_finds_the_paged_default
    prepare_peer
    @controller.read_account
    assert_equal 'account/read', @peer.calls.last.first
    assert @messages.last.dig('data','connecting')
    assert_nil @messages.last.dig('data','model')
    @peer.reply('account' => { 'type'=>'chatgpt', 'email'=>'private@example.com' })
    assert_equal 'model/list', @peer.calls.last.first
    @peer.reply('data'=>[
      {'model'=>'text-only','inputModalities'=>['text'],'isDefault'=>true},
      {'model'=>'secret','hidden'=>true,'isDefault'=>true},
      {'model'=>'alternate','inputModalities'=>['text','image']}
    ], 'nextCursor'=>'page2')
    assert_equal 'page2', @peer.calls.last[1]['cursor']
    assert_raises(RuntimeError) { @controller.dispatch('send', 'prompt'=>'test') }
    @peer.reply('data'=>[{'model'=>'vision','inputModalities'=>%w[text image audio],'isDefault'=>true}])
    assert_equal 'vision', @messages.last.dig('data','model')
    assert_equal 'ChatGPT', @messages.last.dig('data','account')
    refute @messages.last.dig('data','connecting')
    refute_includes JSON.generate(@messages), 'private@example.com'
  end

  def test_late_catalog_result_cannot_reenable_generation_after_logout
    prepare_peer
    @controller.read_account
    @peer.reply('account'=>{'type'=>'chatgpt'})
    stale = @peer.calls.last[2]
    @controller.handle_message('method'=>'account/updated')
    @peer.reply('account'=>{'type'=>'apiKey'})
    stale.call({'data'=>[{'id'=>'old'}]},nil)
    assert_nil @controller.instance_variable_get(:@account)
    assert_nil @controller.instance_variable_get(:@model_name)
    assert_nil @controller.instance_variable_get(:@thread_id)
    refute @controller.instance_variable_get(:@connecting)
    assert_raises(RuntimeError) { @controller.dispatch('send', 'prompt'=>'test') }
    assert_equal %w[account/read model/list account/read], @peer.calls.map(&:first)
  end

  def test_model_list_error_and_text_only_catalog_clear_cached_model
    [ [{ 'data'=>[{'id'=>'text','inputModalities'=>['text']}, {'id'=>'bad','inputModalities'=>'image'}] },nil],
      [nil,{'message'=>'catalog unavailable'}] ].each do |result,error|
      prepare_peer
      @controller.read_account
      @peer.reply('account'=>{'type'=>'chatgpt'})
      @peer.reply(result,error)
      assert_nil @controller.instance_variable_get(:@model_name)
      refute @controller.instance_variable_get(:@connecting)
      assert_equal 'error', @messages.last['event']
      assert_raises(RuntimeError) { @controller.dispatch('send', 'prompt'=>'test') }
    end
  end

  def test_unrequested_model_substitution_cannot_receive_an_image
    prepare_peer
    @controller.dispatch('send', 'prompt'=>'test', 'canvas_context'=>false)
    @peer.reply('thread'=>{'id'=>'unexpected'}, 'model'=>'different-model',
                'approvalPolicy'=>'never', 'modelProvider'=>'openai', 'sandbox'=>{'type'=>'readOnly'})
    assert_equal ['thread/start'], @peer.calls.map(&:first)
    refute busy?
    assert @peer.stopped
  end

  def build_minimal_glb_bytes
    verts = [[0.0, 0.0, 0.0], [0.5, 0.0, 0.0], [0.25, 0.8, 0.0], [0.25, 0.4, 0.5]]
    faces = [[0, 1, 2], [0, 1, 3], [1, 2, 3], [2, 0, 3]]
    bin = +''.b
    verts.each { |v| bin << v.pack('e3') }
    pos_len = bin.bytesize
    flat = faces.flatten
    idx_off = bin.bytesize
    bin << flat.pack('S<*')
    idx_len = bin.bytesize - idx_off
    bin << ("\x00".b * ((4 - (bin.bytesize % 4)) % 4))
    gltf = {
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ name: 'chair_part', mesh: 0 }],
      meshes: [{ name: 'chair_part', primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
      accessors: [
        { bufferView: 0, componentType: 5126, count: verts.length, type: 'VEC3' },
        { bufferView: 1, componentType: 5123, count: flat.length, type: 'SCALAR' }
      ],
      bufferViews: [
        { buffer: 0, byteOffset: 0, byteLength: pos_len },
        { buffer: 0, byteOffset: idx_off, byteLength: idx_len }
      ],
      buffers: [{ byteLength: bin.bytesize }]
    }
    json_b = JSON.generate(gltf).b
    json_b << (' '.b * ((4 - (json_b.bytesize % 4)) % 4))
    total = 12 + 8 + json_b.bytesize + 8 + bin.bytesize
    ['glTF', 2, total, json_b.bytesize, 0x4E4F534A].pack('a4V4') + json_b + [bin.bytesize, 0x004E4942].pack('V2') + bin
  end

  def test_cloud3d_works_independently_of_codex_and_never_leaks_api_key
    @controller.instance_variable_set(:@busy, false)
    @controller.instance_variable_set(:@connected, false)
    @controller.instance_variable_set(:@client, nil)

    secret = 'tsk_secret_tripo_key_999999'
    saved = @controller.dispatch('cloud3d_save_settings', 'api_key' => secret)
    assert_equal true, saved['configured']
    refute_includes JSON.generate(@messages), secret

    captured_request = nil
    glb_bytes = build_minimal_glb_bytes
    fake_provider = Object.new
    fake_provider.define_singleton_method(:verify_key) { { valid: true, balance: 250, frozen: 0 } }
    fake_provider.define_singleton_method(:generate) do |req, &on_progress|
      captured_request = req
      on_progress&.call(stage: 'generate', progress: 40, message: '生成中')
      out = File.join(req[:output_dir], 'result.glb')
      File.binwrite(out, glb_bytes)
      { glb_path: out, provider: 'tripo', task_ids: { generation: 'task-1' }, metadata: {} }
    end
    @controller.instance_variable_set(:@cloud_provider_factory, ->(_key) { fake_provider })

    @controller.dispatch('cloud3d_test_key', {})
    40.times do
      @controller.tick
      break if @messages.any? { |m| m['event'] == 'cloud3d_key_result' }
      sleep 0.01
    end
    key_ev = @messages.find { |m| m['event'] == 'cloud3d_key_result' }
    assert key_ev
    assert_equal true, key_ev.dig('data', 'ok')
    assert_equal 250, key_ev.dig('data', 'balance')

    png_b64 = Base64.strict_encode64("\x89PNG\r\n\x1a\n".b + "\x00".b * 16)
    @controller.dispatch('cloud3d_generate', {
      'name' => 'Meja 測試椅',
      'dimensions' => { 'height' => 760 },
      'face_limit' => 50_000,
      'include_pbr_textures' => false,
      'images' => [
        { 'name' => 'front.png', 'mime' => 'image/png', 'data' => png_b64, 'view' => 'front' },
        { 'name' => 'oblique.png', 'mime' => 'image/png', 'data' => png_b64, 'view' => 'reverse' },
        { 'name' => 'side.png', 'mime' => 'image/png', 'data' => png_b64, 'view' => 'side' },
        { 'name' => 'back.png', 'mime' => 'image/png', 'data' => png_b64, 'view' => 'back' }
      ]
    })

    80.times do
      @controller.tick
      break if @messages.any? { |m| %w[cloud3d_done cloud3d_error].include?(m['event']) }
      sleep 0.01
    end

    done = @messages.find { |m| m['event'] == 'cloud3d_done' }
    assert done, "Expected cloud3d_done event, got: #{@messages.map { |m| m['event'] }.inspect}"
    assert_equal false, done.dig('data', 'resumed')
    assert_equal 'v3.1-20260211', captured_request[:model_version]
    assert_equal 'detailed', captured_request[:geometry_quality]
    assert_equal true, captured_request[:generate_parts]
    assert_equal 'none', captured_request[:segmentation]
    assert_equal %w[front side back], captured_request[:images].map { |i| i[:view] }
    assert_equal 1, done.dig('data', 'recipe', 'parts').length
    assert_in_delta 760.0, done.dig('data', 'stats', 'dimensions_mm', 'height'), 0.1
    refute_includes JSON.generate(@messages), secret
  end

  def test_cloud3d_cancel_discards_late_completion
    @controller.instance_variable_set(:@busy, false)
    @controller.instance_variable_set(:@connected, false)
    @controller.instance_variable_set(:@client, nil)
    @controller.dispatch('cloud3d_save_settings', 'api_key' => 'tsk_cancel_test_key_12345')

    gate = Queue.new
    glb_bytes = build_minimal_glb_bytes
    fake_provider = Object.new
    fake_provider.define_singleton_method(:generate) do |req, &_on_progress|
      gate.pop
      out = File.join(req[:output_dir], 'late.glb')
      File.binwrite(out, glb_bytes)
      { glb_path: out, provider: 'tripo', task_ids: { generation: 'late' }, metadata: {} }
    end
    @controller.instance_variable_set(:@cloud_provider_factory, ->(_key) { fake_provider })

    png_b64 = Base64.strict_encode64("\x89PNG\r\n\x1a\n".b + "\x00".b * 16)
    @controller.dispatch('cloud3d_generate', 'images' => [{ 'name' => 'a.png', 'mime' => 'image/png', 'data' => png_b64, 'view' => 'front' }])
    res = @controller.dispatch('cloud3d_cancel', {})
    assert_equal true, res['stopping']
    gate.push(:release)
    sleep 0.05
    @controller.tick
    refute @messages.any? { |m| m['event'] == 'cloud3d_done' }
  end
  def start_interrupted_cloud(&generate)
    @controller.instance_variable_set(:@busy, false)
    @controller.dispatch('cloud3d_save_settings', 'api_key' => 'tsk_test_only')
    provider = Object.new
    provider.define_singleton_method(:generate, &generate)
    @controller.instance_variable_set(:@cloud_provider_factory, ->(_key) { provider })
    png = Base64.strict_encode64("\x89PNG\r\n\x1a\n".b + "\x00".b * 16)
    @controller.dispatch('cloud3d_generate', 'images' => [{ 'name' => 'a.png', 'mime' => 'image/png', 'data' => png }],
                         'name' => '測試椅', 'dimensions' => { 'height' => 735 }, 'include_pbr_textures' => true)
  end

  def wait_cloud_event(name)
    200.times do
      @controller.tick
      event = @messages.find { |m| m['event'] == name }
      return event if event
      sleep 0.01
    end
    flunk "Missing #{name}"
  end

  def test_tick_gives_cloud_workers_time_without_a_codex_connection
    @controller.instance_variable_set(:@client, nil)
    slices = []
    @controller.define_singleton_method(:sleep) { |seconds| slices << seconds }
    @controller.tick
    assert_empty slices
    gate = Queue.new
    start_interrupted_cloud { |_options| gate.pop; raise IOError, 'offline' }
    3.times { @controller.tick }
    assert_equal 3, slices.length
    assert slices.all? { |seconds| seconds.between?(0.01, 0.05) }
    gate << true
    wait_cloud_event('cloud3d_error')
    @controller.instance_variable_get(:@cloud_workers).each(&:join)
    slices.clear
    @controller.tick
    assert_empty slices
  end

  def test_cloud_failure_before_submission_says_nothing_was_sent
    start_interrupted_cloud { |_options| raise IOError, 'offline' }
    message = wait_cloud_event('cloud3d_error').dig('data', 'message')
    assert_includes message, '這次沒有送出生成任務'
    refute_includes message, '勿重送'
    assert_nil @pending.read
  end

  def test_cloud_unknown_submission_blocks_repost_until_explicit_forget
    start_interrupted_cloud do |options|
      options[:before_submit].call
      raise IOError, 'offline'
    end
    assert_includes wait_cloud_event('cloud3d_error').dig('data', 'message'), '勿重送'
    assert_nil @pending.read.fetch('task_id')
    assert_raises(RuntimeError) { @controller.dispatch('cloud3d_generate', {}) }
    assert_raises(RuntimeError) { @controller.dispatch('cloud3d_resume', {}) }
    assert_nil @controller.dispatch('cloud3d_forget', {})['pending']
    assert_nil @pending.read
  end

  def test_cloud_reopens_original_job_after_cancellation_during_post
    gate = Queue.new
    ready = Queue.new
    start_interrupted_cloud do |options|
      options[:before_submit].call
      ready << true
      gate.pop
      options[:on_task_id].call('original-id')
      raise IOError, 'offline'
    end
    require 'timeout'
    Timeout.timeout(3) { ready.pop }
    @controller.dispatch('cloud3d_cancel', {})
    assert_raises(Autosad::FurnitureStudio::Cloud3D::Error) { @controller.dispatch('cloud3d_forget', {}) }
    gate << true
    Timeout.timeout(3) do
      sleep 0.01 until @pending.read['task_id']
      sleep 0.01 until @controller.instance_variable_get(:@cloud_queue).any? { |e| e[:kind] == :error }
    end
    @controller.tick
    refute @messages.any? { |m| m['event'] == 'cloud3d_error' }
    directory = @controller.instance_variable_get(:@images).directory
    record = JSON.parse(File.binread(File.join(directory, 'tripo-pending.json')))
    assert_equal %w[dimensions face_limit include_pbr_textures name task_id], record.keys.sort
    assert_equal true, record['include_pbr_textures']
    assert_equal '測試椅', record['name']
    second = Autosad::FurnitureStudio::Controller.new(@model)
    second.instance_variable_set(:@pending_task, Autosad::FurnitureStudio::Cloud3D::PendingTask.new(directory))
    messages = @messages
    second.define_singleton_method(:emit) { |message| messages << message }
    provider = Object.new
    glb = build_minimal_glb_bytes
    provider.define_singleton_method(:resume) do |id, opts|
      path = File.join(opts[:output_dir], 'model.glb')
      File.binwrite(path, glb)
      { glb_path: path, task_ids: { generation: id } }
    end
    second.instance_variable_set(:@cloud_provider_factory, ->(_key) { provider })
    second.dispatch('cloud3d_resume', 'task_id' => 'wrong', 'dimensions' => { 'height' => 1 })
    Timeout.timeout(3) do
      while second.instance_variable_get(:@cloud_busy)
        second.tick
        sleep 0.01
      end
    end
    done = wait_cloud_event('cloud3d_done')
    assert_equal 'original-id', done.dig('data', 'task_ids', 'generation')
    assert_equal true, done.dig('data', 'resumed')
    assert_in_delta 735, done.dig('data', 'stats', 'dimensions_mm', 'height'), 0.1
    assert_equal 'original-id', @pending.read['task_id']
    second.dispatch('cloud3d_received', 'task_id' => 'out-of-date')
    assert_equal 'original-id', @pending.read['task_id']
    assert_raises(RuntimeError) { second.dispatch('cloud3d_forget', 'task_id' => 'out-of-date') }
    second.dispatch('cloud3d_received', 'task_id' => 'original-id')
    assert_nil @pending.read
  ensure
    gate << true
    second&.instance_variable_get(:@images)&.close
  end

end
