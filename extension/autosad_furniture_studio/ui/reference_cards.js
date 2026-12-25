/* Reference cards: one picture per card, added from the board's right-click menu.
   The design's image list is always the filled cards, in the order they were added. */
(function(root){
'use strict';
function init({board,uri,labels,locked,notice,pick,open,dropped,changed,busy}){
  const {refKeys,freeSpot,sizes}=root.AutosadBoard,$=id=>document.getElementById(id),menu=$('boardMenu');
  let cards=[];
  const full=()=>cards.length>=refKeys.length;
  const images=()=>cards.filter(c=>c.image).map(c=>c.image);
  function attach(image=null,node=null){
    const key=refKeys.find(k=>!cards.some(c=>c.key===k)),el=$('referenceCard').content.firstElementChild.cloneNode(true);
    root.decorateIcons(el);
    const card={key,el,image};cards.push(card);
    el.querySelector('.drop').onclick=()=>pick(card);
    el.querySelector('.remove-attachment').onclick=()=>{if(!locked())remove(card)};
    el.addEventListener('dragover',e=>{e.preventDefault();el.classList.add('dragover')});
    el.addEventListener('dragleave',e=>{if(!el.contains(e.relatedTarget))el.classList.remove('dragover')});
    el.addEventListener('drop',e=>{e.preventDefault();e.stopPropagation();el.classList.remove('dragover');card.replace=false;dropped(e.dataTransfer.files,card)});
    board.attach(key,el,node||freeSpot(board.nodes));
    return card;
  }
  function detach(card){cards=cards.filter(c=>c!==card);board.detach(card.key)}
  // The last card stays on the board and only loses its picture.
  function remove(card){
    if(cards.length>1)detach(card);else card.image=null;
    render();changed();
  }
  function add(at=null){
    if(locked())return null;
    if(full()){notice('最多加入 4 張參考圖。',true);return null}
    const card=attach(null,at&&{...at,...sizes.reference});
    render();changed();return card;
  }
  // A picture goes to the card it was dropped on, then to an empty card, then to a new one.
  function put(image,card){
    const target=cards.includes(card)&&(card.replace||!card.image)?card:cards.find(c=>!c.image);
    if(!target&&full())return false;
    if(target){target.image=image;target.replace=false}
    else{const {key}=attach(image);if(!board.auto&&!board.shows(key))board.fit()}
    return true;
  }
  function set(list,nodes){
    for(const card of cards.slice())detach(card);
    let placed=true;
    (list.length?list:[null]).forEach((image,i)=>{
      const node=nodes?.[refKeys[i]];placed=placed&&!!node;
      attach(image,node&&{...node});
    });
    if(!placed)board.fit();
    render();
  }
  function render(){
    cards.forEach((card,i)=>{
      const {el,image}=card,tray=el.querySelector('.images');tray.replaceChildren();
      el.querySelector('.drop').hidden=!!image;
      el.querySelector('.remove-attachment').hidden=!image&&cards.length===1;
      el.querySelector('.handle small').textContent=busy()?'處理中…':cards.length>1?(i+1)+' / '+cards.length:'';
      if(!image)return;
      const tile=document.createElement('figure'),img=new Image(),role=document.createElement('select');
      img.alt=image.name;img.src=uri(image);img.title='放大 '+image.name;img.draggable=false;
      img.onclick=()=>open(image,img.src);
      role.className='view-role float-ui';role.setAttribute('aria-label','參考圖 '+(images().indexOf(image)+1)+' 的視角');
      for(const [value,label] of Object.entries(labels))role.add(new Option(label,value));
      role.value=image.view||'auto';
      role.onchange=()=>{if(!locked()){image.view=role.value;changed()}};
      tile.append(img,role);tray.append(tile);
    });
  }
  // Positions follow the picture order, so an empty card is not stored.
  function nodes(all){
    const filled=cards.filter(c=>c.image),kept=filled.length?filled:cards.slice(0,1);
    return {brief:all.brief,model:all.model,...Object.fromEntries(kept.map((c,i)=>[refKeys[i],all[c.key]]))};
  }

  const close=()=>{menu.hidden=true};
  function show(e){
    const card=cards.find(c=>c.el.contains(e.target)),at=board.at(e.clientX,e.clientY),stop=locked();
    const item=(text,run,disabled=false)=>{
      const b=document.createElement('button');b.type='button';b.textContent=text;b.disabled=disabled;b.setAttribute('role','menuitem');
      b.onclick=()=>{close();run()};return b;
    };
    menu.replaceChildren(...(card?[
      item(card.image?'更換圖片…':'選擇圖片…',()=>{card.replace=true;pick(card)},stop),
      item(card.image||cards.length===1?'移除參考圖':'移除卡片',()=>remove(card),stop||!card.image&&cards.length===1)]:[]),
      item(full()?'新增參考圖卡片（最多 4 張）':'新增參考圖卡片…',()=>{const next=add(at);if(next)pick(next)},stop||full()),
      item('顯示全部',()=>board.fit()),item('重排卡片',()=>board.reset()));
    menu.hidden=false;
    const r=board.el.getBoundingClientRect();
    menu.style.left=Math.max(4,Math.min(e.clientX-r.left,r.width-menu.offsetWidth-4))+'px';
    menu.style.top=Math.max(4,Math.min(e.clientY-r.top,r.height-menu.offsetHeight-4))+'px';
    menu.querySelector('button:not(:disabled)')?.focus();
  }
  board.el.addEventListener('contextmenu',e=>{
    if(e.target.closest('input,textarea,select,.viewport,.board-tools'))return;
    e.preventDefault();if(!menu.contains(e.target))show(e);
  });
  document.addEventListener('pointerdown',e=>{if(!menu.contains(e.target))close()},true);
  board.el.addEventListener('wheel',close,{passive:true});
  window.addEventListener('blur',close);
  menu.addEventListener('keydown',e=>{
    const list=[...menu.querySelectorAll('button:not(:disabled)')],i=list.indexOf(document.activeElement);
    if(e.key==='Escape')close();
    else if(e.key==='ArrowDown'||e.key==='ArrowUp')list[(i+(e.key==='ArrowDown'?1:-1)+list.length)%list.length]?.focus();
    else return;
    e.preventDefault();e.stopPropagation();
  });
  return {images,add,put,set,render,nodes,full,get cards(){return cards}};
}
root.ReferenceCards={init};
})(globalThis);
