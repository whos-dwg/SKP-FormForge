# frozen_string_literal: true

require 'minitest/autorun'
require 'tmpdir'
require_relative '../extension/autosad_furniture_studio/workspace_store'

class WorkspacePackStoreTest < Minitest::Test
  Store = Autosad::FurnitureStudio::WorkspaceStore

  VERTICES = [[-50.0, -20.0, 0.1], [50.0, -20.0, 0.1], [50.0, 20.0, -0.1], [-50.0, 20.0, -0.1]].freeze
  FACES = [[0, 1, 2], [0, 2, 3]].freeze
  UVS = [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0 / 3], [0.0, 1.0 / 7]].freeze

  def blob(kind, rows, data: nil)
    numbers = rows.flatten
    if kind == 'f'
      previous = 0
      numbers = numbers.map { |n| (n - previous).tap { previous = n } & 0xffff }
    end
    raw = numbers.pack(kind == 'f' ? 'v*' : 'E*')
    { 'kind' => kind, 'n' => rows.length, 'data' => data || Base64.strict_encode64(Zlib::Deflate.deflate(raw)) }
  end

  def recipe(changes = {})
    { 'version' => 1, 'unit' => 'mm', 'name' => '網格椅',
      'parts' => [{ 'id' => 'seat', 'kind' => 'mesh', 'material_group' => '木材', 'position' => [0, 0, 400],
                    'vertices' => 0, 'faces' => 1, 'uvs' => 2 }.merge(changes)] }
  end

  def document(changes = {})
    { 'format' => 'autosad-model-canvas', 'version' => 2, 'title' => '網格研究',
      'recipe' => recipe, 'root_transform' => nil, 'activeSeq' => 2,
      'history' => [{ 'seq' => 1, 'recipe' => recipe }, { 'seq' => 2, 'recipe' => recipe }],
      'blobs' => [blob('v', VERTICES), blob('f', FACES), blob('uv', UVS)] }.merge(changes)
  end

  def rejected(value, pattern = nil)
    error = assert_raises(Store::WorkspaceError) { Store.validate(value) }
    assert_match(pattern, error.message) if pattern
  end

  def test_packed_document_is_validated_and_kept_packed
    Dir.mktmpdir do |dir|
      path = File.join(dir, 'packed.autosad.json')
      assert Store.write(path, document)
      assert_equal document, Store.read(path)
    end
  end

  def test_expansion_is_exact_and_shares_identical_recipes
    full = Store.expand(document)
    assert_equal 1, full['version']
    refute full.key?('blobs')
    part = full['recipe']['parts'][0]
    assert_equal VERTICES, part['vertices']
    assert_equal FACES, part['faces']
    assert_equal UVS, part['uvs']
    assert_same full['recipe'], full['history'][1]['recipe']
  end

  def test_face_differences_wrap_in_both_directions
    faces = [[29_999, 0, 1], [1, 29_998, 0]]
    rows = Store.inflate_blob(blob('f', faces))
    assert_equal faces, rows
  end

  def test_missing_mistyped_and_unused_references_are_rejected
    [{ 'vertices' => 3 }, { 'vertices' => -1 }, { 'vertices' => 1 }, { 'faces' => 0.0 },
     { 'vertices' => VERTICES }, { 'faces' => nil }].each do |change|
      rejected(document('recipe' => recipe(change), 'history' => [], 'activeSeq' => nil), /網格/)
    end
    rejected(document('blobs' => document['blobs'] + [blob('v', VERTICES)]), /網格/)
    rejected(document('blobs' => nil), /網格/)
    rejected(document('blobs' => [{}]), /網格/)
    rejected(document('blobs' => document['blobs'].map { |b| b.merge('token' => 'x') }), /網格/)
  end

  def test_damaged_and_oversized_binary_is_rejected
    good = Base64.strict_decode64(document['blobs'][0]['data'])
    bomb = Zlib::Deflate.deflate("\0".b * 5_000_000, 9)
    ['!!!!', Base64.strict_encode64(good[0...-6]), Base64.strict_encode64(good + 'x'),
     Base64.strict_encode64(Zlib::Deflate.deflate('short')), Base64.strict_encode64(bomb),
     'A' * 4096].each do |data|
      blobs = document['blobs']
      blobs[0] = blobs[0].merge('data' => data)
      rejected(document('blobs' => blobs), /網格/)
    end
    [0, -1, 1.5, 30_001, '4'].each do |count|
      blobs = document['blobs']
      blobs[0] = blobs[0].merge('n' => count)
      rejected(document('blobs' => blobs), /網格/)
    end
  end

  def test_expanded_content_still_passes_recipe_and_credential_checks
    blobs = document['blobs']
    blobs[0] = blob('v', [[Float::NAN, 0, 0]] + VERTICES.drop(1))
    rejected(document('blobs' => blobs), /finite/)
    blobs[0] = document['blobs'][0]
    blobs[1] = blob('f', [[0, 1, 9]])
    rejected(document('blobs' => blobs), /vertex index/)
    rejected(document('recipe' => recipe('token' => 'x')), /unsupported keys/)
    rejected(document('nodes' => [{ 'apiKey' => 'x' }]), /憑證/)
    rejected(document('account' => {}), /未支援/)
    rejected(document('version' => 3), /不是支援/)
    rejected(document.merge('version' => 1), /未支援/)
  end

  def test_per_version_and_total_budgets_are_checked_before_expansion
    large = blob('v', Array.new(30_000) { [0.0, 0.0, 0.0] })
    part = recipe['parts'][0]
    crowded = recipe.merge('parts' => Array.new(3) { |i| part.merge('id' => "p#{i}") })
    rejected(document('blobs' => [large, blob('f', FACES), blob('uv', UVS)], 'recipe' => crowded), /60,000/)
    many = recipe.merge('parts' => Array.new(96) { part })
    faces = blob('f', Array.new(1_000) { [0, 1, 2] })
    history = Array.new(40) { |i| { 'seq' => i + 1, 'recipe' => many } }
    vertices = blob('v', Array.new(600) { [0.0, 0.0, 0.0] })
    uvs = blob('uv', Array.new(600) { [0.0, 0.0] })
    rejected(document('blobs' => [vertices, faces, uvs], 'history' => history, 'recipe' => many), /800 萬/)
    rejected(document('history' => Array.new(41, {})), /過多/)
  end

  def test_stored_size_limit_applies_to_the_packed_form
    rejected(document('title' => 'x', 'brief' => 'x' * Store::MAX_BYTES), /超過 24 MB/)
  end
end
