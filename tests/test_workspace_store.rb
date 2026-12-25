# frozen_string_literal: true

require 'minitest/autorun'
require 'tmpdir'
require_relative '../extension/autosad_furniture_studio/workspace_store'

class WorkspaceStoreTest < Minitest::Test
  Store = Autosad::FurnitureStudio::WorkspaceStore
  Recipe = Autosad::FurnitureStudio::Recipe

  def document
    { 'format' => 'autosad-model-canvas', 'version' => 1, 'title' => '木椅研究',
      'view' => { 'x' => 20, 'y' => 30, 'zoom' => 1.25 },
      'nodes' => [{ 'id' => 'reference', 'x' => 40, 'y' => 50 }],
      'images' => [], 'brief' => '保留扶手曲線',
      'dimensions' => { 'width' => 620, 'depth' => nil, 'height' => '' },
      'recipe' => Recipe.demo, 'root_transform' => Store::IDENTITY.dup,
      'history' => [{ 'name' => 'v1', 'recipe' => Recipe.demo, 'root_transform' => Store::IDENTITY.dup }],
      'messages' => [{ 'role' => 'user', 'text' => '先建立比例草模' }] }
  end

  def test_view_roles_and_opacity_are_portable_but_bounded
    doc = document
    doc['images']=[{'data'=>Base64.strict_encode64("\x89PNG\r\n\x1a\n".b),'name'=>'座底','mime'=>'image/png','view'=>'bottom'}]
    doc['recipe']['parts'].first['opacity']=0.3
    assert_equal doc, Store.validate(doc)
    doc['images'].first['view']=''
    assert_raises(Store::WorkspaceError){Store.validate(doc)}
  end

  def test_valid_document_is_independent_copy
    source = document
    result = Store.validate(source)
    assert_equal source, result
    refute_same source, result
    refute_same source['recipe'], result['recipe']
    assert_equal '木椅研究', result['title']
  end

  def test_updated_at_is_optional_and_runtime_flags_are_never_persisted
    workspace = document.merge('updatedAt' => '2026-12-13T07:30:15.000Z')
    assert_equal workspace, Store.validate(workspace)
    [nil, 123, 'a' * 65].each do |value|
      assert_raises(Store::WorkspaceError) { Store.validate(document.merge('updatedAt' => value)) }
    end
    %w[busy connected connecting].each do |key|
      invalid = document
      invalid['history'][0][key] = true
      assert_raises(Store::WorkspaceError) { Store.validate(invalid) }
    end
  end

  def test_file_roundtrip_and_replace_are_validated
    Dir.mktmpdir do |dir|
      path = File.join(dir, 'model.autosad.json')
      assert Store.write(path, document)
      assert_equal document, Store.read(path)
      updated = document.merge('title' => '第二版')
      assert Store.write(path, updated)
      assert_equal updated, Store.read(path)
      invalid = updated.merge('credentials' => 'do not persist')
      assert_raises(Store::WorkspaceError) { Store.write(path, invalid) }
      assert_equal updated, Store.read(path)
      assert_equal ['model.autosad.json'], Dir.children(dir)
    end
  end

  def test_unrecognized_format_or_version_is_rejected
    assert_raises(Store::WorkspaceError) { Store.validate(document.merge('format' => 'arbitrary')) }
    assert_raises(Store::WorkspaceError) { Store.validate(document.merge('version' => 2)) }
    assert_raises(Store::WorkspaceError) { Store.validate([]) }
  end

  def test_credentials_and_arbitrary_top_level_fields_are_rejected
    assert_raises(Store::WorkspaceError) { Store.validate(document.merge('account' => {})) }
    nested = document
    nested['nodes'][0]['apiKey'] = 'do-not-save'
    assert_raises(Store::WorkspaceError) { Store.validate(nested) }
    nested = document
    nested['messages'][0]['accessToken'] = 'do-not-save'
    assert_raises(Store::WorkspaceError) { Store.validate(nested) }
  end

  def test_tripo_api_keys_are_rejected
    %w[tripo_api_key tripoApiKey].each do |key|
      nested = document
      nested['nodes'][0][key] = 'do-not-save'
      assert_raises(Store::WorkspaceError) { Store.validate(nested) }
    end
  end

  def test_history_recipes_receive_same_validation_as_active_recipe
    bad = document
    bad['history'][0]['recipe']['parts'][0]['kind'] = 'execute_ruby'
    assert_raises(ArgumentError) { Store.validate(bad) }
    bad = document
    bad['recipe']['parts'][0]['position'] = [Float::NAN, 0, 0]
    assert_raises(ArgumentError) { Store.validate(bad) }
  end

  def test_active_seq_identifies_an_existing_unique_history_entry_even_for_identical_recipes
    workspace = document.merge('activeSeq' => nil)
    assert_equal workspace, Store.validate(workspace)
    workspace['history'] = [1, 99_999_999].map { |seq| { 'seq' => seq, 'recipe' => Recipe.demo } }
    [1, 99_999_999].each do |seq|
      assert_equal seq, Store.validate(workspace.merge('activeSeq' => seq))['activeSeq']
    end
    [0, -1, 2, 1.0, '1', 100_000_000].each do |seq|
      assert_raises(Store::WorkspaceError) { Store.validate(workspace.merge('activeSeq' => seq)) }
    end
    assert_raises(Store::WorkspaceError) { Store.validate(workspace.merge('activeSeq' => 1, 'history' => [])) }
    workspace['history'].last['seq'] = 1
    assert_raises(Store::WorkspaceError) { Store.validate(workspace.merge('activeSeq' => 1)) }
  end

  def test_non_affine_or_singular_transforms_are_rejected
    matrix = Store::IDENTITY.dup
    matrix[3] = 0.2
    assert_raises(Store::WorkspaceError) { Store.validate_transform(matrix) }
    matrix = Store::IDENTITY.dup
    matrix[0] = 0
    assert_raises(Store::WorkspaceError) { Store.validate_transform(matrix) }
    matrix = Store::IDENTITY.dup
    matrix[12] = 1_000_000
    assert_raises(Store::WorkspaceError) { Store.validate_transform(matrix) }
    matrix = Store::IDENTITY.dup
    matrix[0] = Float::INFINITY
    assert_raises(Store::WorkspaceError) { Store.validate_transform(matrix) }
    assert_raises(Store::WorkspaceError) { Store.validate_transform([1, 2]) }
  end

  def test_affine_mirror_and_resize_can_roundtrip
    matrix = Store::IDENTITY.dup
    matrix[0] = -2.0
    matrix[5] = 0.5
    matrix[12] = 250.0
    assert_equal matrix, Store.validate_transform(matrix)
  end

  def test_image_content_and_size_are_checked
    valid = document
    valid['images'] = [{ 'id' => 'img-1', 'name' => 'reference.png', 'mime' => 'image/png',
                         'data' => Base64.strict_encode64("\x89PNG\r\n\x1A\n".b + 'fixture') }]
    assert_equal valid, Store.validate(valid)
    bad = document
    bad['images'] = [{ 'name' => 'reference.png', 'mime' => 'image/png', 'data' => Base64.strict_encode64('<script>') }]
    assert_raises(Store::WorkspaceError) { Store.validate(bad) }
    bad['images'][0]['data'] = 'notbase64!'
    assert_raises(Store::WorkspaceError) { Store.validate(bad) }
  end

  def test_four_images_roundtrip_and_a_fifth_cannot_replace_the_saved_canvas
    data = Base64.strict_encode64("\x89PNG\r\n\x1a\n".b)
    images = %w[front side back top].map do |view|
      { 'data' => data, 'name' => "#{view}.png", 'mime' => 'image/png', 'view' => view }
    end
    valid = document.merge('images' => images)
    Dir.mktmpdir do |dir|
      path = File.join(dir, 'four-views.autosad.json')
      assert Store.write(path, valid)
      assert_equal valid, Store.read(path)

      excess = valid.merge('images' => images + [images.first])
      error = assert_raises(Store::WorkspaceError) { Store.write(path, excess) }
      assert_match(/參考圖片最多 4 張/, error.message)
      assert_equal valid, Store.read(path)
    end
  end

  def test_array_limits_and_long_text_are_checked
    assert_raises(Store::WorkspaceError) { Store.validate(document.merge('history' => Array.new(41, {}))) }
    assert_raises(Store::WorkspaceError) { Store.validate(document.merge('messages' => Array.new(161, {}))) }
    assert_raises(Store::WorkspaceError) { Store.validate(document.merge('brief' => 'x' * 12_001)) }
    assert_raises(Store::WorkspaceError) { Store.validate(document.merge('nodes' => Array.new(65, {}))) }
  end

  def test_invalid_utf8_and_oversized_files_are_rejected
    Dir.mktmpdir do |dir|
      path = File.join(dir, 'invalid.json')
      File.binwrite(path, "\xFF\xFF".b)
      assert_raises(Store::WorkspaceError) { Store.read(path) }
      File.open(path, 'wb') { |file| file.truncate(Store::MAX_BYTES + 1) }
      assert_raises(Store::WorkspaceError) { Store.read(path) }
      File.write(path, '{"format":')
      assert_raises(Store::WorkspaceError) { Store.read(path) }
    end
  end

  def test_dimension_limits_are_checked
    assert_raises(Store::WorkspaceError) { Store.validate(document.merge('dimensions' => { 'width' => -1 })) }
    assert_raises(Store::WorkspaceError) { Store.validate(document.merge('dimensions' => { 'width' => 'NaN' })) }
    assert_raises(Store::WorkspaceError) { Store.validate(document.merge('dimensions' => { 'length' => 1 })) }
  end
end
