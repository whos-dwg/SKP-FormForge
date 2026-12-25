"""Self-contained interactive comparison of actual POÄNG scene renders."""
from pathlib import Path
import json,base64
import numpy as np
from PIL import Image
out=Path('outputs/product-3')
ref=out.parent/'v1.7.0-blind/poaeng'
def uri(p):
    return 'data:image/'+('jpeg' if p.suffix=='.jpg' else 'png')+';base64,'+base64.b64encode(p.read_bytes()).decode()
images={k:uri(out/(k+'.png')) for k in ['before','sized','wood','final','back','original-back','original','front','side','command','runner']}
images.update(photo=uri(ref/'0.jpg'),rear=uri(ref/'2.jpg'))
data=json.loads((out/'measurements.json').read_text('utf8'))
scores=json.loads((out/'silhouette.json').read_text('utf8'))
# Centre and scale the photograph uniformly to the displayed mask.
def bounds(a):
    y,x=np.nonzero(a)
    return np.array([(x.max()+x.min())/2,(y.max()+y.min())/2,np.ptp(y)+1])/a.shape[0]
original=bounds(np.array(Image.open(ref/'0.jpg')).min(axis=2)<225)
target=bounds(np.array(Image.open(out/'final-mask.png'))[:,:,0]>=128)
scale=target[2]/original[2]
offset=target[:2]-original[:2]*scale
def fmt(x):
    return str(round(x,2)) if abs(x-round(x))>.001 else str(round(x))
rows=''.join(f"""<tr class="{'active' if r['changed'] else ''}"><th>{r['label'].replace('扶手高','側框頂')}</th><td>{fmt(r['before'])}</td><td>{fmt(r['after'])}</td><td>{'+20' if r['changed'] else '0'}</td></tr>""" for r in data['rows'])
seams=lambda k:sum(v[k]['seamMM'] for v in data['grain'].values())
html="""<!DOCTYPE html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>POÄNG　曲木椅｜場景對照</title>
<style>
*{box-sizing:border-box}body{background:#f6f5ef;color:#232b29;margin:0;font:15px/1.55 "Segoe UI","Microsoft JhengHei UI",sans-serif}main{max-width:1350px;margin:auto;padding:24px 3vw}header,nav,footer,.legend{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}h1{font:38px Georgia;margin:0}small,footer{font-size:13px;color:#58625e}header{border-bottom:1px solid #cdd2ce;padding-bottom:16px}nav{justify-content:start;gap:4px}button{font:inherit;color:inherit;cursor:pointer;border:none;border-radius:6px;padding:8px 11px;background:transparent}button:hover{background:#e4e5db}button[aria-pressed=true]{background:#214c42;color:white}
section{display:grid;grid-template-columns:minmax(0,1fr) 338px;gap:clamp(22px,3.5vw,60px);margin:22px 0}#viewer{position:relative;overflow:hidden;aspect-ratio:1;background:white;border-radius:12px;--split:48%}#viewer img{width:100%;height:100%;position:absolute;object-fit:contain;display:block}#left{position:absolute;inset:0;clip-path:inset(0 calc(100% - var(--split)) 0 0);background:white}#rule{position:absolute;top:0;bottom:0;left:var(--split);width:2px;background:#fff;box-shadow:0 0 5px #0005}#rule:after{position:absolute;top:50%;transform:translate(-50%,-50%);content:'↔';background:white;width:40px;text-align:center;line-height:40px;border-radius:100%;font-size:24px;box-shadow:0 2px 6px #0002}input{position:absolute;inset:0;margin:0;width:100%;height:100%;opacity:0;cursor:ew-resize}#viewer:focus-within{outline:2px solid #235648}#viewer.single :is(#left,#rule,input){display:none}.legend{font-size:14px;margin:10px 0}#note{margin:3px 0 10px;color:#445550}h2{font-size:18px;margin:0 0 8px}p{margin:6px 0 17px}aside{font-size:14px}table{border-collapse:collapse;text-align:right;width:100%;font-variant-numeric:tabular-nums;margin:8px 0 12px}td,th{font-weight:400;padding:5px;border-bottom:1px solid #dbddd4}th:first-child{text-align:left}thead{font-size:12px;color:#656e67}.active{color:#0e4c3e;background:#d9ebdf}.active>*{font-weight:bold}.quote{border-left:3px solid #568773;padding-left:10px}details img{display:block;width:100%;margin-top:12px}summary{cursor:pointer;color:#215747}footer{margin-top:20px;border-top:1px solid #cdd2ce;padding:15px 0}#viewer.pair{display:flex;align-items:center;aspect-ratio:1.45}#viewer.pair img,#viewer.pair #left{position:static;clip-path:none;width:50%}#viewer.pair #left{order:-1}#viewer.pair #left img{width:100%}#viewer.pair :is(input,#rule){display:none}
@media(max-width:920px){section{grid-template-columns:1fr}main{padding:16px}button{padding:6px 8px;font-size:14px}h1{font-size:31px}.legend{font-size:13px}}
</style>
<main><header><h1>POÄNG</h1><nav id="tabs"></nav></header>
<section><article><div id="viewer"><img id="b"><div id="left"><img id="a"></div><div id="rule"></div><input type="range" min="0" max="100" value="48" aria-label="拖曳比較" id="slider"></div>
<div class="legend"><b id="la"></b><small id="hint">左右拖曳比對</small><b id="lb"></b></div><p id="note"></p></article>
<aside><h2>靠背與底框</h2><p>依背面照補入三道木橫檔，保留原有一道。六端與側框相接。兩側滑橇後端貼地，前墊最大高差 0.021 mm。</p>
<h2>文字定尺</h2><div class="quote">「__TEXT__」</div>
<table><thead><tr><th>實測 mm</th><th>原模型</th><th>修改後</th><th>差值</th></tr></thead><tbody>__ROWS__</tbody></table>
<p>座高採座墊最高點，側框頂包含相連的曲木支架。原廠文字座高 420 mm，尺寸圖 400 mm。</p>
<h2>四個獨立材質槽</h2><p>樺木色框架、炭黑布面、金屬螺栓頭與腳墊可分開上材質。兩側彎木 UV 不連續共邊總長減少 __SEAM__，局部拉伸仍存在。</p>
<h2>主圖輪廓重合率</h2><p>原整理版 __OLD__，本輪 __NEW__。使用同一鏡位與等比對齊。這項數值無法評估背後缺件。</p>
</aside></section>
<details><summary>查看外掛的落地校正與文字定尺畫面</summary><img id="floor" alt="滑橇校正"><img id="command" alt="座高調整"></details>
<footer>FormForge　/　SketchUp 2025　/　本機 CPU 光線追蹤 <span>既有原廠參考 IKEA 693.065.69　·　非製造圖</span></footer></main>
<script>
const images=__DATA__,g=id=>document.getElementById(id);
const modes=[
['完成版','final','final','','主視角','同一件曲木椅，保留絎縫、扶手和滑橇連續曲面。'],
['背面補件','original-back','back','原整理版','補件後','原整理版只有一道外露橫檔。三道新增件依照片估算位置與彎曲度。'],
['原廠背照','rear','back','原廠照片','背面渲染','兩張影像的鏡位不同，並排核對木框、橫檔數量和配色。'],
['主圖對照','photo','final','原廠照片','本輪','僅對照片等比縮放與置中，保留模型和相機。'],
['座高','before','sized','400 mm','420 mm','其餘七項讀值保持原值，座面平坦區高度中位數約 374 mm。'],
['木框','sized','wood','深木色','樺木色','只有木框換料。'],
['布面','wood','final','苔綠','炭黑','木框、腳墊及金屬槽保持原樣。'],
['正面','front','front','','正面','正面檢查左右結構與座墊。'],
['側面','side','side','','側面','可見曲木支架的連續轉折與後端落地。']];
g('floor').src=images.runner;g('command').src=images.command;
const adjust=()=>g('viewer').style.setProperty('--split',g('slider').value+'%');
g('slider').oninput=adjust;
modes.forEach(([name,l,r,a,b,n])=>{
 const btn=document.createElement('button');btn.textContent=name;g('tabs').append(btn);
 btn.onclick=()=>{
  for(const item of g('tabs').children)item.setAttribute('aria-pressed',item===btn);
  g('viewer').className=l===r?'single':l==='rear'?'pair':'';
  g('hint').hidden=l===r||l==='rear';g('a').src=images[l];g('b').src=images[r];
  g('a').style.cssText=l==='photo'?'__ALIGN__':'';
  g('a').alt=g('la').textContent=a;g('b').alt=g('lb').textContent=b;g('note').textContent=n;
  g('slider').value=48;adjust();
 }
});g('tabs').firstChild.click();
</script></html>"""
align=f'width:{scale:.5%};height:{scale:.5%};left:{offset[0]:.5%};top:{offset[1]:.5%}'
for key,value in {'DATA':json.dumps(images),'ROWS':rows,'ALIGN':align,'TEXT':data['text'],'SEAM':f"{1-seams('bent')/seams('straight'):.1%}",'OLD':f"{scores['original']['iou']:.2%}",'NEW':f"{scores['final']['iou']:.2%}"}.items():
    html=html.replace('__'+key+'__',value)
(out/'POAENG-review.html').write_text(html,encoding='utf8')
