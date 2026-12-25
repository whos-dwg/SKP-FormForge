'use strict';
(function(){
 const paths={
 library:'M3 4h7v7H3zM14 4h7v7h-7zM3 15h7v5H3zM14 15h7v5h-7z',
 plus:'M5 12h14M12 5v14',minus:'M5 12h14',pen:'m4 20 5-1L21 7l-4-4L5 15zM14 6l4 4',
 folder:'M3 19V5h7l2 3h9v3M3 19l3-8h16l-3 8z',save:'M3 4h14l4 4v12H3zM7 4v6h9V4M7 20v-6h10v6',
 cube:'M12 2 3 7v10l9 5 9-5V7L12 2Zm0 20V12L3 7m9 5 9-5M7.5 4.5l9 5',
 layers:'m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
 history:'M3 10a9 9 0 1 1 1 7M3 4v6h6m3-3v6l4 2',
 help:'M12 21a9 9 0 1 1 .01 0M9 9a3 3 0 1 1 4 3q-1 .5-1 2m0 3h.01',
 collapse:'M3 4h18v16H3zM9 4v16m7-11-3 3 3 3',
 import:'M3 4h12l5 5v11H3v-5M3 4v4m12-4v5h5M2 12h11m-3-3 3 3-3 3',
 chat:'M4 4h16v13H9l-5 4zM8 9h8m-8 4h5',
 check:'m4 12 5 5L20 6',download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
 upload:'M12 16V4m-5 5 5-5 5 5M4 15v5h16v-5',
 'plus-image':'M13 4H3v16h18v-9M3 17l6-6 4 4 3-3 5 5M19 2v7M15.5 5.5h7',
 image:'M3 4h18v16H3zM3 17l6-6 4 4 3-3 5 5M16 10a1.5 1.5 0 1 1 .01 0',
 text:'M4 5h16M4 10h11M4 15h16M4 20h8',
 drag:'M9 5h.1M15 5h.1M9 12h.1M15 12h.1M9 19h.1M15 19h.1',
 expand:'M9 4H4v5M15 4h5v5M9 20H4v-5m11 5h5v-5',
 wire:'M12 2 3 7v10l9 5 9-5V7L12 2Zm0 20V12L3 7m9 5 9-5M3 17l9-5V2m0 10 9 5',
 ruler:'m3 15 12-12 6 6L9 21zM6 12l3 3M9 9l2 2m1-5 3 3',
 pointer:'M4 3 20 13l-7 1 4 6-3 2-4-7-4 5z',
 hand:'M8 12V5a1.5 1.5 0 0 1 3 0v6-8a1.5 1.5 0 0 1 3 0v8-6a1.5 1.5 0 0 1 3 0v7-4a1.5 1.5 0 0 1 3 0v6q0 7-7 7-4 0-6-3l-4-6q-1-4 2-2l3 4z',
 fit:'M8 3H3v5m13-5h5v5M8 21H3v-5m13 5h5v-5M8 8h8v8H8z',
 arrange:'M3 4h7v6H3zM3 14h7v6H3zM14 4h7v16h-7z',
 camera:'M3 7h5l2-3h4l2 3h5v13H3zM12 17a4 4 0 1 1 .01 0'
 };
 const ns='http://www.w3.org/2000/svg';
 globalThis.decorateIcons=scope=>{for(const e of scope.querySelectorAll('[data-icon]')){
   const svg=document.createElementNS(ns,'svg'), path=document.createElementNS(ns,'path');
   for(const [k,v] of Object.entries({width:18,height:18,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':e.dataset.icon==='drag'?3:1.65,'stroke-linejoin':'round','stroke-linecap':'round','aria-hidden':'true'}))svg.setAttribute(k,v);
   path.setAttribute('d',paths[e.dataset.icon]);svg.append(path);e.prepend(svg);
   if(e.title)e.setAttribute('aria-label',e.title);
 }};
 globalThis.decorateIcons(document);
})();
