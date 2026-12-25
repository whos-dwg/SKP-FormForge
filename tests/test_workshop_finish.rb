# frozen_string_literal: true
require 'minitest/autorun'
require_relative '../extension/autosad_furniture_studio/recipe'
class WorkshopFinishTest < Minitest::Test
  Recipe=Autosad::FurnitureStudio::Recipe
  def validate(extra)
    p={'id'=>'slat','kind'=>'mesh','vertices'=>[[0,0,0],[10,0,0],[0,10,0]],'faces'=>[[0,1,2]],
       'material_group'=>'Wood','finish'=>'birch_bent'}
    Recipe.validate({'name'=>'chair','version'=>1,'unit'=>'mm','parts'=>[p.merge(extra)]})
  end
  def test_local_slot
    assert_equal 'birch_bent',validate({})['parts'][0]['finish']
    [{'finish'=>'../image.png'},{'finish'=>'birch'},{'material_group'=>nil},{'opacity'=>0.5},
     {'pbr_textures'=>{'base_color'=>'x.png'}}].each do |override|
      assert_raises(Recipe::ValidationError){validate(override)}
    end
  end
end
