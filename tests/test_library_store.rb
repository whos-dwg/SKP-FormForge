# frozen_string_literal: true

require 'minitest/autorun'
require 'tmpdir'
require_relative '../extension/autosad_furniture_studio/library_store'

class LibraryStoreTest < Minitest::Test
  include Autosad::FurnitureStudio

  def setup
    @dir = Dir.mktmpdir('library-test')
    @store = LibraryStore.new(@dir)
    @finish = { 'kind' => 'finish', 'name' => '白橡', 'category' => '木材', 'color' => '#ddccaa', 'opacity' => 0.05 }
    recipe = Recipe.demo
    @chair = { 'kind' => 'furniture', 'name' => '椅', 'category' => '單椅', 'thumbnail' => '',
               'dimensions' => [720, 750, 790], 'partCount' => recipe['parts'].size,
               'recipe' => recipe, 'root_transform' => WorkspaceStore::IDENTITY }
  end

  def teardown
    FileUtils.remove_entry(@dir)
  end

  def add(item)
    @store.dispatch('library_add', 'item' => item).fetch('item')
  end

  def get(id)
    @store.dispatch('library_get', 'id' => id).fetch('item')
  end

  def items
    @store.dispatch('library_list', {}).fetch('items')
  end

  def test_furniture_round_trip_and_lazy_list
    @chair['parameters'] = { 'family'=>'chair', 'detail'=>'fine', 'frame'=>'#aaaaaa', 'accent'=>'#123456',
                             'width'=>720, 'depth'=>750, 'height'=>790, 'seat'=>59, 'dish'=>32, 'splay'=>92, 'back'=>105 }
    meta = add(@chair)
    assert_equal @chair.keys.sort - %w[parameters recipe root_transform], meta.keys.sort - %w[id createdAt]
    assert_equal [meta], items
    full = get(meta['id'])
    assert_equal Recipe.validate(@chair['recipe']), full['recipe']
    assert_equal @chair['parameters'], full['parameters']
    assert_equal WorkspaceStore::IDENTITY, full['root_transform']
    file = Dir[File.join(@dir, '*.jsonl')].fetch(0)
    File.binwrite(file, JSON.generate(meta) + "\n{")
    assert_equal [meta], items
    assert_raises(ArgumentError) { get(meta['id']) }
    File.binwrite(file, JSON.generate(meta) + "\n" + JSON.generate(@chair.slice('recipe','root_transform').merge('token'=>'secret')))
    assert_raises(ArgumentError) { get(meta['id']) }
    File.binwrite(file, JSON.generate(meta.merge('path'=>'bad')) + "\n{}")
    assert_empty items
    assert_raises(ArgumentError) { get(meta['id']) }
  end

  def test_collision_preserves_original_and_removes_temp
    first = add(@finish)
    SecureRandom.stub(:uuid, first['id']) do
      assert_raises(ArgumentError) { add(@finish.merge('name'=>'新')) }
    end
    assert_equal first, get(first['id'])
    assert_equal 1, Dir.children(@dir).size
    second = add(@finish)
    refute_equal first['id'], second['id']
    @store.dispatch('library_remove', 'id'=>first['id'])
    assert_equal [second], items
    assert_raises(ArgumentError) { get(first['id']) }
  end

  def test_portable_asset_without_a_root_matrix_survives_host_roundtrip
    @chair['root_transform'] = nil
    item = get(add(@chair)['id']).except('createdAt','id')
    assert_nil item['root_transform']
    path = File.join(@dir, 'chair.autosad-asset.json')
    @store.export(path, item)
    assert_equal item, JSON.parse(File.binread(path))
    assert_raises(ArgumentError) { @store.export(path, item.merge('name'=>'tsk_' + 'z' * 16)) }
    assert_equal item, JSON.parse(File.binread(path))
  end

  def test_rejects_invalid_records_before_publication
    [{ 'name'=>' ' }, { 'name'=>'x'*81 }, { 'category'=>'字'*33 }, { 'id'=>'mine' }, { 'createdAt'=>'now' },
     { 'password'=>'no' }, { 'color'=>'#xyzxyz' }, { 'opacity'=>0.049 }, { 'opacity'=>1.1 }, { 'recipe'=>{} },
     { 'name'=>'C:/files/a' }, { 'name'=>'Bearer secret' }].each do |change|
      assert_raises(ArgumentError) { add(@finish.merge(change)) }
    end
    [{ 'dimensions'=>[1,0,3] }, { 'partCount'=>1 }, { 'parameters'=>{} }, { 'root_transform'=>[] },
     { 'thumbnail'=>'data:image/jpeg;base64,AAAA' }, { 'thumbnail'=>'data:image/jpeg;base64,' + 'A'*131072 },
     { 'history'=>[] }, { 'recipe'=>@chair['recipe'].merge('token'=>'bad') }].each do |change|
      assert_raises(ArgumentError) { add(@chair.merge(change)) }
    end
    @chair['recipe']['parts'].first['pbr_textures'] = { 'normal'=>'C:/private.png' }
    assert_raises(ArgumentError) { add(@chair) }
    assert_empty Dir.children(@dir)
  end
end
