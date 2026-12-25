# frozen_string_literal: true
require 'minitest/autorun'
require 'fileutils'
require_relative '../extension/autosad_furniture_studio/image_store'
require_relative '../extension/autosad_furniture_studio/prompt'

class InputBoundaryTest < Minitest::Test
  def setup
    @store = Autosad::FurnitureStudio::ImageStore.new
  end

  def teardown
    FileUtils.remove_entry(@store.directory)
  end

  def image
    { 'name' => '../../outside.png', 'mime' => 'image/png',
      'data' => 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3xkAAAAASUVORK5CYII=' }
  end

  def test_attachment_names_cannot_control_written_paths
    path = @store.save(image)
    assert_equal @store.directory, File.dirname(path)
    assert File.file?(path)
    refute_includes File.basename(path), 'outside'
  end

  def test_rejects_forged_mime_and_invalid_base64
    forged = image.merge('data' => Base64.strict_encode64('<svg/>'))
    assert_raises(ArgumentError) { @store.save(forged) }
    assert_raises(ArgumentError) { @store.save(image.merge('data' => 'invalid!')) }
    assert_raises(ArgumentError) { @store.save(image.merge('mime' => 'image/jpeg')) }
  end

  def test_saves_four_attachments_and_rejects_a_fifth_before_writing
    attachments = Array.new(4) { image }
    paths = @store.save_all(attachments)
    assert_equal 4, paths.uniq.length
    assert_equal attachments.map { |item| Base64.strict_decode64(item['data']) }, paths.map { |path| File.binread(path) }

    error = assert_raises(ArgumentError) { @store.save_all(attachments + [image]) }
    assert_match(/最多可加入 4 張/, error.message)
    assert_equal paths.map { |path| File.basename(path) }.sort, Dir.children(@store.directory).sort
  end

  def test_workspace_webp_reference_uses_correct_extension
    bytes = "RIFF\x08\x00\x00\x00WEBPVP8 ".b
    path = @store.save(image.merge('mime' => 'image/webp', 'data' => Base64.strict_encode64(bytes)))
    assert_equal '.webp', File.extname(path)
    assert_equal bytes, File.binread(path)
  end

  def test_cleanup_only_removes_its_own_references_and_captures
    source = @store.save(image)
    capture = @store.capture_path
    File.binwrite(capture, 'test')
    other = File.join(@store.directory, 'unrelated')
    File.binwrite(other, 'keep')
    @store.close
    refute File.exist?(source)
    refute File.exist?(capture)
    assert_equal 'keep', File.binread(other)
  end

  def test_recipe_string_is_parsed_as_data_and_empty_result_can_clarify
    decoder = Autosad::FurnitureStudio::FurniturePrompt
    message, recipe = decoder.decode(JSON.generate('message' => '需要寬度', 'recipe_json' => ''))
    assert_equal '需要寬度', message
    assert_nil recipe
    assert_raises(ArgumentError) { decoder.decode('not json') }
    assert_raises(ArgumentError) { decoder.decode(JSON.generate('message' => 'wrong', 'recipe_json' => {})) }
  end
end
