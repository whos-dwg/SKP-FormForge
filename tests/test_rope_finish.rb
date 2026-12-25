# frozen_string_literal: true
require 'minitest/autorun'
require_relative '../extension/autosad_furniture_studio/recipe'
class RopeFinishTest < Minitest::Test
  Recipe=Autosad::FurnitureStudio::Recipe
  UI=File.expand_path('../extension/autosad_furniture_studio/ui',__dir__)
  CORDS=%w[cord_charcoal cord_natural].freeze
  def validate(finish)
    p={'id'=>'rope','kind'=>'mesh','vertices'=>[[0,0,0],[10,0,0],[0,10,0]],'faces'=>[[0,1,2]],
       'material_group'=>'編繩','finish'=>finish}
    Recipe.validate({'name'=>'chair','version'=>1,'unit'=>'mm','parts'=>[p]})
  end
  def test_cord_finishes_match_the_panel_whitelist_and_tiles
    CORDS.each do |finish|
      assert_equal finish,validate(finish)['parts'][0]['finish']
      assert File.file?(File.join(UI,'finishes',finish+'.png'))
      assert_includes File.read(File.join(UI,'workspace.js'),encoding:'UTF-8'),finish
    end
    %w[cord cord_red cord_charcoal_bent rope].each{|bad| assert_raises(Recipe::ValidationError){validate(bad)}}
  end
  def test_native_tile_size_matches_the_uvs
    js=File.read(File.join(UI,'rope_uv.js'),encoding:'UTF-8')[/const TILE=(\d+);/,1]
    rb=File.read(File.join(UI,'..','preview.rb'),encoding:'UTF-8')[/CORD_TILE = (\d+)/,1]
    refute_nil js
    assert_equal js,rb
    width,height=File.binread(File.join(UI,'finishes','cord_natural.png'),8,16).unpack('NN')
    assert_equal [256,256],[width,height]
  end
end
