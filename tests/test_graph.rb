# frozen_string_literal: true
require 'minitest/autorun'
require_relative '../extension/autosad_furniture_studio/adviser'
class GraphTest < Minitest::Test
  def item
    {'id'=>'bar','kind'=>'row','values'=>[-25,20,50,25,20,50,-35,40,94,35,40,94,2,2,1],'count'=>5,'mirror'=>false,'joins'=>[],'material'=>'frame'}
  end
  def parse(parts)
    Autosad::FurnitureStudio::Adviser.decode(JSON.generate('message'=>'修正','supported'=>true,'focus'=>'balance','parts'=>parts))
  end
  def test_new_parts_and_members
    second=item.merge('id'=>'s','kind'=>'pad','count'=>1,'values'=>[0,0,51,95,80,8,0.45,0,0])
    assert_equal 2,parse([item,second])['parts'].size
    assert_equal ['s'],parse([item.merge('joins'=>['s','unknown']),second])['parts'].first['joins']
    assert_equal 8,parse([item.merge('count'=>8)])['parts'].first['count']
  end
  def test_bounded_non_executable_data
    [item.merge('values'=>[1,2]),item.merge('id'=>'a/b'),item.merge('kind'=>'pathCode'),item.merge('count'=>-1),item.merge('count'=>33),item.merge('values'=>[0]*14+['1+1']),item.merge('material'=>'url'),item.merge('js'=>'evil')].each do |bad|
      assert_raises(ArgumentError){parse([bad])}
    end
    assert_raises(ArgumentError){parse([item,item])}
    assert_raises(ArgumentError){parse([item.merge('count'=>32,'mirror'=>true),item.merge('id'=>'row2','count'=>32,'mirror'=>true)])}
    assert_raises(ArgumentError){parse([])}
  end

  def test_review_has_distinct_shape_and_joint_schema
    data = { 'message'=>'復檢', 'supported'=>true, 'focus'=>'balance', 'parts'=>[], 'links'=>[],
             'mesh_id'=>'mesh_example', 'revised'=>false,
             'checks'=>%w[components proportions junctions sections surfaces weave].to_h{|key|[key,'pass']},
             'issues'=>[] }
    adviser = Autosad::FurnitureStudio::Adviser
    assert_equal data, adviser.decode(JSON.generate(data),'review')
    assert_raises(ArgumentError){adviser.decode(JSON.generate(data.reject{|k,_| k=='mesh_id'}),'review')}
    assert_raises(ArgumentError){adviser.decode(JSON.generate(data.merge('checks'=>data['checks'].merge('junctions'=>'na'))),'review')}
    assert_raises(ArgumentError) do
      wrong = {'a'=>'bar', 'b'=>'absent', 'port'=>'end', 'mate'=>'surface', 'kind'=>'fit', 'depth'=>8}
      adviser.decode(JSON.generate(data.slice('message','supported','focus').merge('parts'=>[item],'links'=>[wrong])),'plan')
    end
  end
end
