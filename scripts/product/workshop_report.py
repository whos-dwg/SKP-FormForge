"""Single-file offline walkthrough from actual screen captures and renders."""
from pathlib import Path
import base64,json
folder=Path('outputs/product-4')
def image(path):
    return 'data:image/png;base64,'+base64.b64encode(path.read_bytes()).decode()
images={k:image(folder/(k+'.png')) for k in ['final','front','side','back','crossbars','curve','hardware','grain','dimensions']}
images['start']=image(folder.parent/'product-3/original-back.png')
model=json.loads((folder/'POAENG-workshop.autosad.json').read_text(encoding='utf8'))
model.update(history=[],title='POÄNG · 繼續編輯')
model.pop('activeSeq',None)
(folder/'POAENG-edit.autosad.json').write_text(json.dumps(model,ensure_ascii=False,separators=(',',':')),encoding='utf8')
page="""<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FormForge · 曲木工坊</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f4f2ec;color:#222a27;font:15px/1.65 "Segoe UI","Microsoft JhengHei UI",sans-serif}
main{max-width:1450px;margin:auto;padding:22px 3vw}header,nav,footer,.caption{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}h1{font-size:24px;margin:0}header{padding-bottom:16px;border-bottom:1px solid #cdd1ca}small,footer{color:#5a6861;font-size:13px}button{cursor:pointer;font:inherit;padding:7px 12px;border-radius:7px;border:0;background:transparent;color:inherit}button:hover{background:#e2e7df}button[aria-pressed=true]{background:#16493d;color:white}nav{gap:3px}
section{display:grid;grid-template-columns:minmax(0,1fr) 328px;gap:3vw;margin:22px 0}#view{position:relative;aspect-ratio:1;background:#e9e4d9;border-radius:12px;overflow:hidden;--pos:47%}#view.step{aspect-ratio:1.36;background:#202225}#view img{position:absolute;display:block;inset:0;object-fit:contain;width:100%;height:100%}#left{clip-path:inset(0 calc(100% - var(--pos)) 0 0)}
#bar{position:absolute;left:var(--pos);height:100%;width:2px;background:white}#bar:after{content:'↔';position:absolute;top:50%;transform:translate(-50%,-50%);border-radius:100%;background:white;font-size:23px;width:40px;line-height:40px;text-align:center;box-shadow:0 3px 9px #0003}
#slide{position:absolute;inset:0;width:100%;height:100%;opacity:0;margin:0;cursor:ew-resize}#view:not(.split) :is(#left,#slide,#bar){display:none}#view:focus-within{outline:2px solid #16493d}.caption{margin:10px 0;color:#365048}aside{font-size:14px}h2{font:32px Georgia;margin:0 0 9px}h3{margin:0 0 8px;font-size:17px}p{margin:4px 0 18px}.line{padding:12px 0;border-top:1px solid #cdd1ca}.label{color:#285647;font-size:13px;font-weight:bold}footer{padding-top:15px;border-top:1px solid #cdd1ca}article{min-width:0}#tip{background:#e4e9e0;border-radius:9px;padding:16px;margin:15px 0}#tip p{margin:0}#steps{display:flex;flex-direction:column;gap:4px}#steps button{text-align:left;border:1px solid #ced4ca}#steps button[aria-pressed=true]{border-color:#16493d}#steps button span{margin-right:14px;font-variant-numeric:tabular-nums}
@media(max-width:940px){section{grid-template-columns:1fr}#steps{display:grid;grid-template-columns:1fr 1fr}main{padding:16px}button{font-size:13px;padding:7px 9px}#steps button span{margin-right:5px}}
</style><main>
<header><h1>曲木工坊　<small>FormForge　/　SketchUp 2025</small></h1><nav id="angles"></nav></header>
<section><article><div id="view"><img id="right"><img id="left" alt="原整理版"><div id="bar"></div><input type="range" id="slide" min="0" max="100" value="47" aria-label="拖曳比較背面"></div><div class="caption"><b id="title"></b><small id="sub"></small></div></article>
<aside><h2>POÄNG</h2><div class="label">680 × 820 × 1,000 mm　·　樺木色與炭黑布</div>
<p>由原始整理版開始。依序操作「自動整理」、「曲木工坊」與「結構與定尺」，以下可切換實測畫面。</p>
<div id="steps"></div>
<div id="tip"><h3 id="what"></h3><p id="how"></p></div>
<div class="line"><b>檔案選擇</b><br>start 用於從頭練習，workshop 保留四版，edit 適合繼續修改。直接匯入場景請選 POAENG.skp。</div>
<div class="line">側框頂部調高 10 mm、向後偏移參數 8 mm 是操作示範。新增橫檔位置依照片估計。單張主圖輪廓重合率 93.08%，未驗證承重與隱藏結構。</div>
</aside></section><footer>本機 CPU 光線追蹤 · 無外部相依資源 <span>工坊預覽採色票和紋理，光影渲染為另行輸出</span></footer></main>
<script>
const images=__DATA__,el=id=>document.getElementById(id);
el('left').src=images.start;
el('slide').oninput=()=>el('view').style.setProperty('--pos',el('slide').value+'%');
const pages=[
 ['背面比較','back','補回三道橫檔','拖曳比較同鏡位下的背框。保留原有的一道，補上三道，六端都與側框相接。'],
 ['主視角','final','新模型','直接用外掛完成網格、分槽與紋理。座墊外框 560 × 500 mm，座高按最高點量測。'],
 ['正面','front','外露五金','兩側各三個五金頭，使用獨立材質。分離的是表面，未重建螺桿。'],
 ['側面','side','連續曲木','曲木框連接扶手與滑橇，側框頂不是手臂接觸面的高度。'],
 ['背面','back','木紋與接縫','曲木使用沿彎木模式，橫檔與背框採沿長軸模式，兩種投影共用一個木料槽。'],
 ['指定左右背框及橫檔','crossbars','新增 3 道','先用自動整理校正滑橇。左框勾 12、13，右框勾 07、14。輸入 442、752、905，檔高 42、厚 15、拱度 12 mm，勾選校回外框。'],
 ['調整曲木支架','curve','兩個位移參數','側框頂調高 10 mm、向後偏移 8 mm。加入草稿後檢查接縫。需要改值時，先按復原上一步。'],
 ['偵測與分離五金','hardware','搜尋 12 至 18 mm','選 03、04 搜尋。按定位查看側面，確認勾選後加入草稿。已有貼圖時先保留原版本，請從上材質前的版本操作。'],
 ['套用順紋與材料','grain','分四次加入','03、04 選樺木沿彎木；其餘木件用樺木沿長軸。座背選炭黑布，21、22 選腳墊。五金已獨立分槽。確認後套用草稿為新版本。'],
 ['文字定尺與鎖定','dimensions','定尺指令','總寬 680，總深 820，座墊寬 560，座墊深 500，座高 420，鎖定總高與扶手高。核對後按套用，再送 SketchUp 預覽。']
];
pages.forEach(([name,k,what,how],i)=>{
 const btn=document.createElement('button');if(i>=5){const badge=document.createElement('span');badge.textContent='0'+(i-4);btn.append(badge)}
 btn.append(name);el(i<5?'angles':'steps').append(btn);
 btn.onclick=()=>{
  document.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',b===btn));
  el('view').className=i===0?'split':i>=5?'step':'';
  el('right').src=images[k];el('right').alt=name;
  el('what').textContent=what;el('how').textContent=how;el('title').textContent=i===0?'左：原整理版　／　右：工坊完成版':name;
  el('sub').textContent=i===0?'左右拖曳比對':i>=5?'外掛操作實測':'成品渲染';
 }
});el('angles').firstChild.click();
</script></html>"""
(folder/'POAENG-review.html').write_text(page.replace('__DATA__',json.dumps(images)).replace('沿彎木；','沿彎木。').replace('左：原整理版　／　右：工坊完成版','左側原整理版　／　右側工坊完成版'),encoding='utf8')
