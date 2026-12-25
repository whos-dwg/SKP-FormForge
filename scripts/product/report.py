"""Package the four rendered views and calibrated reference, all offline."""
from pathlib import Path
import json,base64
out=Path('outputs/product-2')
def uri(p):
    return 'data:image/'+('png' if p.suffix=='.png' else 'jpeg')+';base64,'+base64.b64encode(p.read_bytes()).decode()
images={k:uri(out/(k+'.png')) for k in ['before','sized','wood','final','reference','front','command','profile']}
images['previous']=uri(out.parent/'product-1/final.png')
images['photo']=uri(out.parent/'v1.3.0-blind/ekenaeset/0.jpg')
data=json.loads((out/'measurements.json').read_text('utf8'))
scores=json.loads((out/'silhouette.json').read_text('utf8'))
previous=json.loads((out.parent/'product-1/silhouette.json').read_text('utf8'))
grain=json.loads((out/'grain-stats.json').read_text('utf8'))
body=''.join(f"""<tr class="{'changed' if r['changed'] else ''}"><th>{r['label']}</th><td>{r['before']:.0f}</td><td>{r['after']:.0f}</td><td>{'+' if r['changed'] else ''}{r['after']-r['before']:.0f}</td></tr>""" for r in data['rows'])
html="""<!doctype html>
<html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>EKENÄSET · 定尺與材質驗證</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f6f4ef;color:#222821;font:15px/1.6 "Segoe UI","Microsoft JhengHei UI",sans-serif}main{max-width:1330px;margin:auto;padding:26px 4vw}header,nav,.caption{display:flex;align-items:center;gap:10px;flex-wrap:wrap}header{justify-content:space-between;border-bottom:1px solid #cecfc7;padding-bottom:16px}h1{font:normal 32px Georgia;margin:0;letter-spacing:.02em}small{color:#60685f}nav{gap:4px}button{border:0;background:none;font:inherit;cursor:pointer;padding:7px 12px;border-radius:6px;color:inherit}button:hover{background:#e5e6df}button[aria-pressed=true]{background:#26473d;color:white}section{display:grid;grid-template-columns:minmax(0,1fr) minmax(300px,343px);gap:3.2vw;margin:24px 0}#viewer{position:relative;aspect-ratio:1;overflow:hidden;background:#fff;border-radius:9px;--split:48%;touch-action:pan-y}
#viewer img{display:block;position:absolute;width:100%;height:100%;object-fit:contain;background:#fff}#viewer img.photo{padding:5%}#left{clip-path:inset(0 calc(100% - var(--split)) 0 0)}
#divider{height:100%;width:2px;position:absolute;left:var(--split);transform:translateX(-50%);background:#fff;box-shadow:0 0 4px #0003}
#divider:after{position:absolute;top:51%;left:1px;transform:translate(-50%,-50%);background:#fff;color:#244237;width:40px;line-height:40px;text-align:center;content:'↔';font-size:23px;border-radius:100%;box-shadow:0 2px 10px #0002}
#slide{position:absolute;inset:0;margin:0;width:100%;height:100%;opacity:0;cursor:ew-resize}#viewer:focus-within{outline:2px solid #285447}
#viewer.single #left,#viewer.single #divider,#viewer.single #slide{display:none}.caption{justify-content:space-between;color:#3b5046;padding-top:8px;font-size:14px}h2{font-size:19px;margin:0 0 8px}p{margin:5px 0 14px}table{width:100%;border-collapse:collapse;text-align:right;font-variant-numeric:tabular-nums;margin-bottom:18px}th,td{font-weight:400;padding:6px 7px;border-bottom:1px solid #deded6}th:first-child{text-align:left}thead{font-size:13px;color:#60685f}
.changed{background:#dce8dd;color:#124b36}.changed>*{font-weight:bold}
article{min-width:0}aside{font-size:14px}aside h2:not(:first-child){margin-top:22px}.metrics{font-size:14px;border-left:3px solid #648271;padding-left:12px;margin-bottom:16px}details summary{cursor:pointer;color:#295243}details img{width:100%;margin-top:15px}footer{font-size:13px;color:#5c625b}a{color:#245541}
@media(max-width:900px){section{grid-template-columns:1fr}main{padding:16px}nav{gap:0}button{font-size:14px;padding:6px 9px}.caption{font-size:12px}h1{font-size:26px}}
</style>
<main><header><h1>EKENÄSET</h1><nav id="nav"></nav></header>
<section><article><div id="viewer"><img id="right"><img id="left"><div id="divider"></div><input type="range" id="slide" min="0" max="100" value="48" aria-label="左右拖曳比對兩個版本"></div>
<div class="caption"><b id="a"></b><small id="tip">左右拖曳比對</small><b id="b"></b></div></article>
<aside><h2>同鏡位比較</h2><div class="metrics">輪廓重合率　__OLD__ → __FIXED__<br>前腳後收 20、單側外展 9、座框下移 16 mm</div>
<h2>文字定尺</h2><div class="metrics">「__TEXT__」</div>
<table><thead><tr><th>實測 mm</th><th>修改前</th><th>修改後</th><th>差值</th></tr></thead><tbody>__ROWS__</tbody></table>
<p>座高量到座墊最高點。座面平坦區中位高度約 __MEDIAN__ mm。扶手高 620 mm 是沿用的示範設定。</p>
<h2>獨立材質</h2><p>木框使用順紋投影，映射不連續的共邊總長減少 __GRAIN__。轉角仍可能拉伸。布面獨立換料，座底材質待確認，另留一槽。</p>
<h2>參考照核對</h2><p>主鏡位輪廓重合 __FIXED__。另以同一件模型校正相機後為 __MATCHED__。扶手支柱的外傾、靠背兩側與座墊輪廓仍有差異。沒有用照片驗證背面或承重。</p>
<small>前五組使用同一鏡位及光線。位移參數依接點漸變。「原廠核對」另校正相機，原圖四邊留白以免裁掉腳端。</small>
</aside></section>
<details><summary>檢視支架微調及文字試算畫面</summary><img id="profile" alt="調整前腳和座框"><img id="proof" alt="文字定尺前後實測"></details>
<footer>FormForge · 本機測試　/　SketchUp 2025 實檔讀回　/　原廠參考 IKEA 906.243.34　/　離線 CPU 光線追蹤，未使用 V-Ray</footer></main>
<script>
const img=__IMAGES__,el=id=>document.getElementById(id);
const modes=[
['支架','previous','final','上輪完成版','本輪完成版'],
['整體','before','final','起始 · 420 mm','完成 · 440 mm'],
['座高','before','sized','420 mm','440 mm'],
['木框','sized','wood','淺木','胡桃木'],
['布面','wood','final','苔綠布','亞麻色布'],
['原廠核對','photo','reference','原廠照片','對位渲染'],
['正面','front','front','','正面檢視']];
el('proof').src=img.command;el('profile').src=img.profile;
const split=()=>el('viewer').style.setProperty('--split',el('slide').value+'%');
el('slide').oninput=split;
modes.forEach(([name,l,r,x,y],i)=>{
 const btn=document.createElement('button');btn.textContent=name;el('nav').append(btn);
 btn.onclick=()=>{
  for(const b of el('nav').children)b.setAttribute('aria-pressed',b===btn);
  el('left').src=img[l];el('right').src=img[r];el('left').alt=x;el('right').alt=y;
  el('a').textContent=x;el('b').textContent=y;el('tip').hidden=l===r;
  el('left').classList.toggle('photo',l==='photo');el('viewer').classList.toggle('single',l===r);
  el('slide').value=48;split()
 };
});el('nav').firstElementChild.click();
</script></html>"""
html=html.replace('__OLD__',f"{previous['final']['iou']:.2%}").replace('__MEDIAN__',str(round(data['surface']['height']))).replace('__TEXT__',data['text']).replace('__GRAIN__',f"{1-grain['continuous']['seamMM']/grain['original']['seamMM']:.1%}")
(out/'EKENASET-review.html').write_text(html.replace('__IMAGES__',json.dumps(images)).replace('__ROWS__',body).replace('__FIXED__',f"{scores['final']['iou']:.2%}").replace('__MATCHED__',f"{scores['calibrated']:.2%}"),encoding='utf8')
