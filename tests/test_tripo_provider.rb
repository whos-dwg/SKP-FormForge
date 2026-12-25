# frozen_string_literal: true

require 'minitest/autorun'
require 'fileutils'
require 'json'
require 'tmpdir'
require_relative '../extension/autosad_furniture_studio/cloud_3d/tripo_provider'

class TripoProviderTest < Minitest::Test
  Cloud3D = Autosad::FurnitureStudio::Cloud3D
  TripoProvider = Cloud3D::TripoProvider

  SECRET_KEY = 'tsk_live_super_secret_test_key_987654321'
  VALID_GLB_BYTES = ("glTF\x02\x00\x00\x00\x14\x00\x00\x00" + ("\x00" * 8)).b.freeze
  VALID_PNG_BYTES = ("\x89PNG\r\n\x1A\n" + ("\x00" * 16)).b.freeze
  VALID_JPG_BYTES = ("\xFF\xD8\xFF\xE0" + ("\x00" * 16)).b.freeze
  VALID_WEBP_BYTES = ("RIFF\x10\x00\x00\x00WEBP" + ("\x00" * 16)).b.freeze

  # v3 has one endpoint per kind of job. The fake routes them all to '/v3/create'.
  CREATE_PATHS = {
    '/v3/generation/image-to-model' => 'image_to_model',
    '/v3/generation/multiview-to-model' => 'multiview_to_model',
    '/v3/mesh/segment' => 'mesh_segmentation',
    '/v3/models/texture' => 'texture_model'
  }.freeze

  class FakeHttpAdapter
    attr_reader :requests, :downloads

    def initialize(&handler)
      @handler = handler
      @requests = []
      @downloads = []
      @download_handler = ->(_url, dest_path) { File.binwrite(dest_path, VALID_GLB_BYTES) }
    end

    def on_download(&block)
      @download_handler = block
    end

    def request(method, uri, headers: {}, body: nil, timeout: nil)
      entry = {
        method: method.to_sym,
        uri: uri.to_s,
        path: CREATE_PATHS.key?(uri.path) ? '/v3/create' : uri.path,
        task_type: CREATE_PATHS[uri.path],
        headers: headers.dup,
        body: body,
        timeout: timeout
      }
      @requests << entry
      @handler.call(entry)
    end

    def download(url, dest_path)
      @downloads << { url: url, dest_path: dest_path }
      FileUtils.mkdir_p(File.dirname(dest_path))
      @download_handler.call(url, dest_path)
      dest_path
    end
  end

  def setup
    @tmpdir = Dir.mktmpdir('autosad_tripo_test_')
    @out_dir = File.join(@tmpdir, 'out')
    @png_path = write_fixture('chair_front.png', VALID_PNG_BYTES)
    @jpg_path = write_fixture('chair_side.jpg', VALID_JPG_BYTES)
    @webp_path = write_fixture('chair_back.webp', VALID_WEBP_BYTES)
    @png2_path = write_fixture('chair_right.png', VALID_PNG_BYTES)
    @fake_time = 1000.0
    @sleeps = []
    @sleep_fn = lambda do |sec|
      @sleeps << sec
      @fake_time += sec
    end
    @clock_fn = -> { @fake_time }
  end

  def teardown
    FileUtils.remove_entry(@tmpdir) if @tmpdir && Dir.exist?(@tmpdir)
  end

  def write_fixture(name, bytes)
    path = File.join(@tmpdir, name)
    File.binwrite(path, bytes)
    path
  end

  def json_response(status, payload)
    { status: status, body: JSON.generate(payload), headers: { 'content-type' => ['application/json'] } }
  end

  def created_task(req)
    payload = JSON.parse(req[:body])
    refute payload.key?('type'), 'v3 takes the kind of job from the path'
    payload.merge('type' => req[:task_type])
  end

  def build_provider(adapter, api_key: SECRET_KEY)
    TripoProvider.new(
      api_key: api_key,
      base_url: 'https://openapi.tripo3d.ai/v3',
      http_adapter: adapter,
      sleep_fn: @sleep_fn,
      clock_fn: @clock_fn
    )
  end

  # --- Registry & Redaction ---

  def test_registry_lookup_and_unknown_provider_error
    assert_includes Cloud3D.available_providers, 'tripo'
    assert_equal TripoProvider, Cloud3D.provider_class('tripo')
    assert_equal TripoProvider, Cloud3D.provider_class(:TRIPO)
    assert_nil Cloud3D.provider_class('nonexistent')

    adapter = FakeHttpAdapter.new { json_response(200, { code: 0, data: {} }) }
    instance = Cloud3D.build('tripo', api_key: SECRET_KEY, http_adapter: adapter)
    assert_instance_of TripoProvider, instance
    assert_equal 'tripo', instance.id
    assert_equal 'Tripo3D', instance.display_name
    assert_equal({ multiview: true, segmentation: true, pbr_textures: true, max_images: 4 }, instance.capabilities)

    err = assert_raises(Cloud3D::Error) { Cloud3D.build('unknown_cloud') }
    assert_match(/unknown_cloud/, err.message)
  end

  def test_redact_helper
    assert_equal 'Authorization: Bearer [REDACTED]', Cloud3D.redact("Authorization: Bearer #{SECRET_KEY}", SECRET_KEY)
    assert_equal 'plain text', Cloud3D.redact('plain text', nil)
    assert_equal 'plain text', Cloud3D.redact('plain text', '   ')
    assert_equal '', Cloud3D.redact(nil, SECRET_KEY)
  end

  # --- verify_key & Auth ---

  def test_blank_api_key_raises_authentication_error
    assert_raises(Cloud3D::AuthenticationError) { TripoProvider.new(api_key: '') }
    assert_raises(Cloud3D::AuthenticationError) { TripoProvider.new(api_key: '   ') }
    assert_raises(Cloud3D::AuthenticationError) { TripoProvider.new(api_key: nil) }
  end

  def test_verify_key_success
    adapter = FakeHttpAdapter.new do |req|
      assert_equal :get, req[:method]
      assert_equal '/v3/account/balance', req[:path]
      assert_equal "Bearer #{SECRET_KEY}", req[:headers]['Authorization']
      json_response(200, { code: 0, data: { balance: 1250, frozen: 25 } })
    end

    result = build_provider(adapter).verify_key
    assert_equal true, result[:valid]
    assert_equal 1250, result[:balance]
    assert_equal 25, result[:frozen]
    assert_equal 0, result[:raw]['code']
  end

  def test_verify_key_401_and_403_raise_authentication_error_without_leaking_key
    [401, 403].each do |status|
      adapter = FakeHttpAdapter.new do |_req|
        json_response(status, { code: 2001, message: "Invalid bearer token #{SECRET_KEY}" })
      end

      err = assert_raises(Cloud3D::AuthenticationError) { build_provider(adapter).verify_key }
      assert_equal 'Tripo3D API Key 無效或已過期，請檢查設定。', err.message
      refute_includes err.message, SECRET_KEY
    end
  end

  def test_api_error_and_adapter_exception_redact_api_key
    adapter_http_err = FakeHttpAdapter.new do |_req|
      json_response(500, { code: 5000, message: "Internal failure for key #{SECRET_KEY}" })
    end
    err1 = assert_raises(Cloud3D::ApiError) { build_provider(adapter_http_err).verify_key }
    assert_equal 500, err1.status_code
    assert_equal 5000, err1.api_code
    refute_includes err1.message, SECRET_KEY
    assert_includes err1.message, '[REDACTED]'

    adapter_raise = FakeHttpAdapter.new do |_req|
      raise RuntimeError, "Socket reset while sending Bearer #{SECRET_KEY}"
    end
    err2 = assert_raises(Cloud3D::ApiError) { build_provider(adapter_raise).verify_key }
    refute_includes err2.message, SECRET_KEY
    assert_includes err2.message, '[REDACTED]'
  end

  def test_gateway_page_is_replaced_by_a_readable_message
    page = '<html><head><title>503 Service Temporarily Unavailable</title></head><script>window.x=1</script></html>'
    adapter = FakeHttpAdapter.new { { status: 503, body: page, headers: {} } }
    err = assert_raises(Cloud3D::ApiError) { build_provider(adapter).verify_key }
    assert_equal 503, err.status_code
    assert_equal 'Tripo3D 伺服器暫時無法使用（HTTP 503），請稍後再試。', err.message
  end

  def test_dropped_connection_is_explained_in_chinese
    adapter = FakeHttpAdapter.new { raise Errno::ECONNABORTED, 'send' }
    err = assert_raises(Cloud3D::ApiError) { build_provider(adapter).verify_key }
    assert_match(/連線中途中斷/, err.message)
    refute_match(/abort/i, err.message)
  end

  def test_insufficient_balance_is_not_reported_as_a_bad_key
    adapter = FakeHttpAdapter.new { json_response(403, { code: 2010, status: 'error', message: 'Insufficient balance' }) }
    err = assert_raises(Cloud3D::ApiError) { build_provider(adapter).verify_key }
    assert_equal 2010, err.api_code
    assert_match(/點數不足/, err.message)
  end

  def test_expired_files_and_failure_reason_are_reported
    replies = [
      { status: 'success', progress: 100, files_expired: true },
      { status: 'failed', error_code: 2008, error_message: 'Content rejected' }
    ]
    adapter = FakeHttpAdapter.new { json_response(200, { code: 0, data: replies.shift }) }
    provider = build_provider(adapter)
    assert_match(/7 天/, assert_raises(Cloud3D::ApiError) { provider.resume('old-1', output_dir: @out_dir) }.message)
    assert_match(/Content rejected/, assert_raises(Cloud3D::ApiError) { provider.resume('bad-1', output_dir: @out_dir) }.message)
    assert_empty adapter.downloads
  end

  # --- upload_image validation ---

  def test_upload_image_formats_and_multipart_body
    adapter = FakeHttpAdapter.new do |req|
      assert_equal :post, req[:method]
      assert_equal '/v3/files', req[:path]
      assert_match(%r{\Amultipart/form-data; boundary=}, req[:headers]['Content-Type'])
      assert_includes req[:body], 'name="file"'
      json_response(200, { code: 0, data: { file_token: "tok_#{adapter.requests.length}" } })
    end

    provider = build_provider(adapter)
    assert_equal 'tok_1', provider.upload_image(@png_path)
    assert_equal 'tok_2', provider.upload_image(@jpg_path)
    assert_equal 'tok_3', provider.upload_image(@webp_path)
  end

  def test_upload_image_validation_errors
    adapter = FakeHttpAdapter.new { json_response(200, { code: 0, data: { file_token: 'unused' } }) }
    provider = build_provider(adapter)

    assert_raises(Cloud3D::Error) { provider.upload_image(File.join(@tmpdir, 'missing.png')) }

    empty_file = write_fixture('empty.png', ''.b)
    assert_raises(Cloud3D::Error) { provider.upload_image(empty_file) }

    bad_ext = write_fixture('notes.txt', VALID_PNG_BYTES)
    assert_raises(Cloud3D::Error) { provider.upload_image(bad_ext) }

    bad_magic = write_fixture('fake.png', 'not actually a png'.b)
    assert_raises(Cloud3D::Error) { provider.upload_image(bad_magic) }

    oversized = File.join(@tmpdir, 'huge.png')
    File.binwrite(oversized, VALID_PNG_BYTES)
    File.truncate(oversized, TripoProvider::MAX_UPLOAD_BYTES + 1)
    assert_raises(Cloud3D::Error) { provider.upload_image(oversized) }

    assert_empty adapter.requests
  end

  # --- Single-image generate + segmentation + download ---

  def test_single_image_to_model_with_segmentation_and_download
    poll_counts = Hash.new(0)
    submitted_tasks = []

    adapter = FakeHttpAdapter.new do |req|
      case [req[:method], req[:path]]
      when [:post, '/v3/files']
        json_response(200, { code: 0, data: { file_token: 'tok_front' } })
      when [:post, '/v3/create']
        payload = created_task(req)
        submitted_tasks << payload
        task_id = payload['type'] == 'image_to_model' ? 'gen_001' : 'seg_001'
        json_response(200, { code: 0, data: { task_id: task_id } })
      when [:get, '/v3/tasks/gen_001']
        poll_counts['gen_001'] += 1
        if poll_counts['gen_001'] == 1
          json_response(200, { code: 0, data: { status: 'queued', progress: 0 } })
        elsif poll_counts['gen_001'] == 2
          json_response(200, { code: 0, data: { status: 'running', progress: 50 } })
        else
          json_response(200, { code: 0, data: { status: 'success', progress: 100, output: { model_url: 'https://cdn.example.com/gen_001.glb' } } })
        end
      when [:get, '/v3/tasks/seg_001']
        poll_counts['seg_001'] += 1
        if poll_counts['seg_001'] == 1
          json_response(200, { code: 0, data: { status: 'running', progress: 40 } })
        else
          json_response(200, {
            code: 0,
            data: {
              status: 'success',
              progress: 100,
              output: {
                rendered_image_url: 'https://cdn.example.com/preview.png',
                model_url: 'https://cdn.example.com/seg_001.glb'
              }
            }
          })
        end
      else
        flunk "Unexpected request: #{req[:method]} #{req[:path]}"
      end
    end

    progress_events = []
    result = build_provider(adapter).generate(
      {
        images: [{ path: @png_path, view: 'front' }],
        output_dir: @out_dir,
        face_limit: 200_000, # should clamp to 100_000
        segmentation: 'balanced',
        include_pbr_textures: false,
        poll_interval: 1.5
      }
    ) { |ev| progress_events << ev }

    assert_equal 2, submitted_tasks.length
    gen_req = submitted_tasks[0]
    assert_equal 'image_to_model', gen_req['type']
    assert_equal({ 'type' => 'png', 'file_token' => 'tok_front' }, gen_req['file'])
    assert_equal 100_000, gen_req['face_limit']
    assert_equal false, gen_req['texture']
    assert_equal false, gen_req['pbr']
    assert_equal 'v3.1-20260211', gen_req['model_version']

    seg_req = submitted_tasks[1]
    assert_equal 'mesh_segmentation', seg_req['type']
    assert_equal 'gen_001', seg_req['original_model_task_id']

    assert_equal 1, adapter.downloads.length
    assert_equal 'https://cdn.example.com/seg_001.glb', adapter.downloads[0][:url]
    assert_equal File.join(@out_dir, 'seg_001.glb'), result[:glb_path]
    assert File.file?(result[:glb_path])
    assert_equal 'tripo', result[:provider]
    assert_equal({ generation: 'gen_001', segmentation: 'seg_001', texture: nil }, result[:task_ids])
    assert_equal({ face_limit: 100_000, segmentation: 'balanced', include_pbr_textures: false, image_count: 1 }, result[:metadata])

    stages = progress_events.map { |e| e[:stage] }.uniq
    assert_equal %w[upload generate segment download complete], stages
    assert_equal 100, progress_events.last[:progress]
  end

  # --- Multi-view slot ordering ---

  def run_multiview_and_capture_files(images)
    token_seq = 0
    captured_gen_payload = nil

    adapter = FakeHttpAdapter.new do |req|
      case [req[:method], req[:path]]
      when [:post, '/v3/files']
        token_seq += 1
        json_response(200, { code: 0, data: { file_token: "tok_#{token_seq}" } })
      when [:post, '/v3/create']
        payload = created_task(req)
        captured_gen_payload = payload if payload['type'] == 'multiview_to_model'
        json_response(200, { code: 0, data: { task_id: 'mv_001' } })
      when [:get, '/v3/tasks/mv_001']
        json_response(200, { code: 0, data: { status: 'success', progress: 100, output: { model_url: 'https://cdn.example.com/mv_001.glb' } } })
      else
        flunk "Unexpected request: #{req[:method]} #{req[:path]}"
      end
    end

    build_provider(adapter).generate(
      images: images,
      output_dir: @out_dir,
      segmentation: 'none',
      model_version: 'v3.0-20250812'
    )
    captured_gen_payload
  end

  def test_multiview_4_images_explicit_and_auto_slot_ordering
    payload = run_multiview_and_capture_files([
      { path: @webp_path, view: 'back' },
      { path: @png2_path, view: 'right' },
      { path: @png_path, view: 'front' },
      { path: @jpg_path, view: 'side' }
    ])

    assert_equal 'multiview_to_model', payload['type']
    assert_equal 'v3.0-20250812', payload['model_version']
    # Order of uploads: back=tok_1(webp), right=tok_2(png), front=tok_3(png), side=tok_4(jpg)
    # Expected slots [front, left/side, back, right]:
    assert_equal [
      { 'type' => 'png', 'file_token' => 'tok_3' },
      { 'type' => 'jpg', 'file_token' => 'tok_4' },
      { 'type' => 'webp', 'file_token' => 'tok_1' },
      { 'type' => 'png', 'file_token' => 'tok_2' }
    ], payload['files']
  end

  def test_multiview_2_images_slot_ordering_and_front_guarantee
    # front + back => [front, {}, back, {}]
    payload1 = run_multiview_and_capture_files([
      { path: @png_path, view: 'front' },
      { path: @webp_path, view: 'back' }
    ])
    assert_equal [
      { 'type' => 'png', 'file_token' => 'tok_1' },
      {},
      { 'type' => 'webp', 'file_token' => 'tok_2' },
      {}
    ], payload1['files']

    # side + back (no front) => first uploaded (side) moved to slot 0 => [side, {}, back, {}]
    payload2 = run_multiview_and_capture_files([
      { path: @jpg_path, view: 'side' },
      { path: @webp_path, view: 'back' }
    ])
    assert_equal [
      { 'type' => 'jpg', 'file_token' => 'tok_1' },
      {},
      { 'type' => 'webp', 'file_token' => 'tok_2' },
      {}
    ], payload2['files']

    # auto + left => left fills slot 1, auto fills first empty slot (slot 0) => [auto, left, {}, {}]
    payload3 = run_multiview_and_capture_files([
      { path: @png_path, view: 'auto' },
      { path: @jpg_path, view: 'left' }
    ])
    assert_equal [
      { 'type' => 'png', 'file_token' => 'tok_1' },
      { 'type' => 'jpg', 'file_token' => 'tok_2' },
      {},
      {}
    ], payload3['files']
  end

  # --- PBR textures triggering texture_model after segmentation ---

  def test_include_pbr_textures_triggers_texture_model_after_segmentation
    submitted_tasks = []

    adapter = FakeHttpAdapter.new do |req|
      case [req[:method], req[:path]]
      when [:post, '/v3/files']
        json_response(200, { code: 0, data: { file_token: 'tok_1' } })
      when [:post, '/v3/create']
        payload = created_task(req)
        submitted_tasks << payload
        id = case payload['type']
             when 'image_to_model' then 'gen_pbr'
             when 'mesh_segmentation' then 'seg_pbr'
             when 'texture_model' then 'tex_pbr'
             else flunk("Unexpected task type: #{payload['type']}")
             end
        json_response(200, { code: 0, data: { task_id: id } })
      when [:get, '/v3/tasks/gen_pbr']
        json_response(200, { code: 0, data: { status: 'success', progress: 100, output: { model_url: 'https://cdn.example.com/gen.glb' } } })
      when [:get, '/v3/tasks/seg_pbr']
        json_response(200, { code: 0, data: { status: 'success', progress: 100, output: { model_url: 'https://cdn.example.com/seg.glb' } } })
      when [:get, '/v3/tasks/tex_pbr']
        json_response(200, {
          code: 0,
          data: {
            status: 'success',
            progress: 100,
            output: {
              rendered_image_url: 'https://cdn.example.com/preview.png',
              model_url: 'https://cdn.example.com/pbr_final.glb'
            }
          }
        })
      else
        flunk "Unexpected request: #{req[:method]} #{req[:path]}"
      end
    end

    stages = []
    result = build_provider(adapter).generate(
      'images' => [{ 'path' => @png_path, 'view' => 'front' }],
      'output_dir' => @out_dir,
      'face_limit' => 1000, # should clamp to 5_000
      'segmentation' => 'detailed',
      'include_pbr_textures' => true
    ) { |ev| stages << ev[:stage] }

    assert_equal %w[image_to_model mesh_segmentation texture_model], submitted_tasks.map { |t| t['type'] }
    assert_equal 5_000, submitted_tasks[0]['face_limit']
    assert_equal true, submitted_tasks[0]['texture']
    assert_equal true, submitted_tasks[0]['pbr']
    assert_equal 'seg_pbr', submitted_tasks[2]['original_model_task_id']
    assert_equal true, submitted_tasks[2]['pbr']

    assert_equal 'https://cdn.example.com/pbr_final.glb', adapter.downloads[0][:url]
    assert_equal File.join(@out_dir, 'tex_pbr.glb'), result[:glb_path]
    assert_equal({ generation: 'gen_pbr', segmentation: 'seg_pbr', texture: 'tex_pbr' }, result[:task_ids])
    assert_includes stages, 'texture'
  end

  # --- segmentation: 'none' ---

  def test_segmentation_none_skips_segmentation_and_retexturing
    submitted_tasks = []
    adapter = FakeHttpAdapter.new do |req|
      case [req[:method], req[:path]]
      when [:post, '/v3/files']
        json_response(200, { code: 0, data: { file_token: 'tok_1' } })
      when [:post, '/v3/create']
        payload = created_task(req)
        submitted_tasks << payload
        json_response(200, { code: 0, data: { task_id: 'gen_only' } })
      when [:get, '/v3/tasks/gen_only']
        json_response(200, { code: 0, data: { status: 'success', progress: 100, output: { model_url: 'https://cdn.example.com/gen_only.glb' } } })
      else
        flunk "Unexpected request: #{req[:method]} #{req[:path]}"
      end
    end

    result = build_provider(adapter).generate(
      images: [{ path: @png_path, view: 'front' }],
      output_dir: @out_dir,
      segmentation: 'none',
      include_pbr_textures: true
    )

    assert_equal ['image_to_model'], submitted_tasks.map { |t| t['type'] }
    assert_equal({ generation: 'gen_only', segmentation: nil, texture: nil }, result[:task_ids])
    assert_equal 'https://cdn.example.com/gen_only.glb', adapter.downloads[0][:url]
  end

  # --- Cancellation ---

  def test_cancellation_mid_poll_raises_cancelled_error
    poll_count = 0
    cancelled = false

    adapter = FakeHttpAdapter.new do |req|
      case [req[:method], req[:path]]
      when [:post, '/v3/files']
        json_response(200, { code: 0, data: { file_token: 'tok_1' } })
      when [:post, '/v3/create']
        json_response(200, { code: 0, data: { task_id: 'gen_cancel' } })
      when [:get, '/v3/tasks/gen_cancel']
        poll_count += 1
        cancelled = true if poll_count >= 2
        json_response(200, { code: 0, data: { status: 'running', progress: poll_count * 20 } })
      else
        flunk "Unexpected request: #{req[:method]} #{req[:path]}"
      end
    end

    assert_raises(Cloud3D::CancelledError) do
      build_provider(adapter).generate(
        images: [{ path: @png_path, view: 'front' }],
        output_dir: @out_dir,
        poll_interval: 1.0,
        cancel_check: -> { cancelled }
      )
    end
    assert_equal 2, poll_count
    assert_empty adapter.downloads
  end

  def test_remote_cancelled_status_raises_cancelled_error
    adapter = FakeHttpAdapter.new do |req|
      case [req[:method], req[:path]]
      when [:post, '/v3/files']
        json_response(200, { code: 0, data: { file_token: 'tok_1' } })
      when [:post, '/v3/create']
        json_response(200, { code: 0, data: { task_id: 'gen_rem_cancel' } })
      when [:get, '/v3/tasks/gen_rem_cancel']
        json_response(200, { code: 0, data: { status: 'cancelled', progress: 10 } })
      end
    end

    assert_raises(Cloud3D::CancelledError) do
      build_provider(adapter).generate(images: [{ path: @png_path, view: 'front' }], output_dir: @out_dir)
    end
  end

  # --- Task failure statuses & Timeout ---

  def test_task_failure_statuses_raise_api_error_with_redacted_key
    %w[failed banned expired unknown].each do |status|
      adapter = FakeHttpAdapter.new do |req|
        case [req[:method], req[:path]]
        when [:post, '/v3/files']
          json_response(200, { code: 0, data: { file_token: 'tok_1' } })
        when [:post, '/v3/create']
          json_response(200, { code: 0, data: { task_id: "task_#{status}" } })
        when [:get, "/v3/tasks/task_#{status}"]
          json_response(200, {
            code: 0,
            data: { status: status, progress: 30, message: "Rejected request for #{SECRET_KEY}" }
          })
        end
      end

      err = assert_raises(Cloud3D::ApiError) do
        build_provider(adapter).generate(images: [{ path: @png_path, view: 'front' }], output_dir: @out_dir)
      end
      assert_equal status, err.api_code
      refute_includes err.message, SECRET_KEY
      assert_includes err.message, '[REDACTED]'
    end
  end

  def test_poll_timeout_raises_timeout_error_with_redacted_key
    adapter = FakeHttpAdapter.new do |req|
      case [req[:method], req[:path]]
      when [:post, '/v3/files']
        json_response(200, { code: 0, data: { file_token: 'tok_1' } })
      when [:post, '/v3/create']
        json_response(200, { code: 0, data: { task_id: "slow_#{SECRET_KEY}" } })
      when [:get, "/v3/tasks/slow_#{SECRET_KEY}"]
        json_response(200, { code: 0, data: { status: 'running', progress: 15 } })
      end
    end

    err = assert_raises(Cloud3D::TimeoutError) do
      build_provider(adapter).generate(
        images: [{ path: @png_path, view: 'front' }],
        output_dir: @out_dir,
        poll_interval: 2.0,
        timeout: 5.0
      )
    end
    refute_includes err.message, SECRET_KEY
    assert_includes err.message, '[REDACTED]'
    assert_operator @sleeps.sum, :>=, 5.0
  end

  # --- Download & Output URL validation ---

  def test_rejects_non_glb_downloaded_payload_and_removes_corrupt_file
    adapter = FakeHttpAdapter.new do |req|
      case [req[:method], req[:path]]
      when [:post, '/v3/files']
        json_response(200, { code: 0, data: { file_token: 'tok_1' } })
      when [:post, '/v3/create']
        json_response(200, { code: 0, data: { task_id: 'bad_glb' } })
      when [:get, '/v3/tasks/bad_glb']
        json_response(200, { code: 0, data: { status: 'success', progress: 100, output: { model_url: 'https://cdn.example.com/bad.glb' } } })
      end
    end
    adapter.on_download { |_url, dest| File.binwrite(dest, '<html>502 Bad Gateway</html>') }

    err = assert_raises(Cloud3D::Error) do
      build_provider(adapter).generate(
        images: [{ path: @png_path, view: 'front' }],
        output_dir: @out_dir,
        segmentation: 'none'
      )
    end
    assert_match(/GLB/, err.message)
    refute File.exist?(File.join(@out_dir, 'bad_glb.glb'))
  end

  def test_never_picks_rendered_image_as_glb_url
    adapter = FakeHttpAdapter.new do |req|
      case [req[:method], req[:path]]
      when [:post, '/v3/files']
        json_response(200, { code: 0, data: { file_token: 'tok_1' } })
      when [:post, '/v3/create']
        json_response(200, { code: 0, data: { task_id: 'no_model_url' } })
      when [:get, '/v3/tasks/no_model_url']
        json_response(200, {
          code: 0,
          data: { status: 'success', progress: 100, output: { rendered_image_url: 'https://cdn.example.com/thumb.png' } }
        })
      end
    end

    assert_raises(Cloud3D::ApiError) do
      build_provider(adapter).generate(
        images: [{ path: @png_path, view: 'front' }],
        output_dir: @out_dir,
        segmentation: 'none'
      )
    end
    assert_empty adapter.downloads
  end

  def test_callable_http_adapter_support
    callable_adapter = lambda do |action, *args, **kwargs|
      if action == :request
        _method, uri = args
        case uri.path
        when '/v3/account/balance'
          json_response(200, { code: 0, data: { balance: 42, frozen: 0 } })
        else
          flunk "Unexpected path: #{uri.path}"
        end
      elsif action == :download
        _url, dest_path = args
        File.binwrite(dest_path, VALID_GLB_BYTES)
        dest_path
      end
    end

    provider = build_provider(callable_adapter)
    result = provider.verify_key
    assert_equal 42, result[:balance]
  end
  def test_checkpoint_precedes_poll_and_resume_never_posts
    events = []
    adapter = FakeHttpAdapter.new do |req|
      events << req[:method]
      case req[:path]
      when '/v3/files'
        json_response(200, data: { file_token: 'tok' })
      when '/v3/create'
        json_response(200, data: { task_id: 'job-1' })
      when '/v3/tasks/job-1'
        raise IOError, 'offline' if events.count(:get) == 1
        json_response(200, data: { status: 'success', output: { model_url: 'https://example.invalid/model' } })
      end
    end
    assert_raises(Cloud3D::ApiError) do
      build_provider(adapter).generate(images: [@png_path], output_dir: @out_dir, segmentation: 'none',
                                       before_submit: -> { events << :checkpoint },
                                       on_task_id: ->(id) { events << id })
    end
    assert_equal [:post, :checkpoint, :post, 'job-1', :get], events
    adapter.requests.clear
    result = build_provider(adapter).resume('job-1', output_dir: @out_dir)
    assert_equal [:get], adapter.requests.map { |r| r[:method] }
    assert_equal 'job-1', result[:task_ids][:generation]
    assert_equal VALID_GLB_BYTES, File.binread(result[:glb_path])
    assert_raises(Cloud3D::ApiError) { build_provider(adapter).resume('../bad', {}) }
    assert_equal 1, adapter.requests.size
  end

end
