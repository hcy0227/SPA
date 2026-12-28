/* Sprite Sheet + Canvas 統一時鐘同步動畫（2026-12-27 根治版）
   全站一個 rAF 時鐘，所有動態實例同一幀索引；sprite 只解碼一次共用，
   離屏/隱藏實例跳過繪製，回到畫面幀索引與全站一致。 */
(function(){
'use strict';
var MANIFEST={"boss-idle": {"frames": 32, "fps": 24, "cell": 320, "cols": 8}, "boss-working": {"frames": 32, "fps": 24, "cell": 320, "cols": 8}, "boss-break": {"frames": 32, "fps": 24, "cell": 320, "cols": 8}, "boss-chat": {"frames": 32, "fps": 24, "cell": 320, "cols": 8}, "gpt-idle": {"frames": 32, "fps": 24, "cell": 320, "cols": 8}, "gpt-working": {"frames": 32, "fps": 24, "cell": 320, "cols": 8}, "gpt-break": {"frames": 32, "fps": 24, "cell": 320, "cols": 8}, "gpt-chat": {"frames": 32, "fps": 24, "cell": 320, "cols": 8}, "boss-water": {"frames": 32, "fps": 24, "cell": 320, "cols": 8}, "boss-music": {"frames": 32, "fps": 24, "cell": 320, "cols": 8}, "gpt-water": {"frames": 32, "fps": 24, "cell": 320, "cols": 8}, "gpt-music": {"frames": 32, "fps": 24, "cell": 320, "cols": 8}, "mao-water": {"frames": 32, "fps": 24, "cell": 320, "cols": 8}, "mao-music": {"frames": 32, "fps": 24, "cell": 320, "cols": 8}, "boss-stretch": {"frames": 32, "fps": 24, "cell": 320, "cols": 8}, "gpt-stretch": {"frames": 32, "fps": 24, "cell": 320, "cols": 8}, "mao-idle": {"frames": 120, "fps": 24, "cell": 252, "cols": 10}, "mao-working": {"frames": 120, "fps": 24, "cell": 252, "cols": 10}, "mao-making": {"frames": 120, "fps": 24, "cell": 252, "cols": 10}, "mao-waking": {"frames": 120, "fps": 24, "cell": 252, "cols": 10}, "mao-milestone": {"frames": 120, "fps": 24, "cell": 252, "cols": 10}};
var VER='sprite11-mao20261228';
var sheets={}, instances=new Set(), stats={drawn:0,skipped:0,frame:{},pose:{}};
window.__spriteStats=stats;
function sheetName(id,poseKey){
 var who=id==='maomao'?'mao':id;
 var name=who+'-'+(poseKey||'idle');
 return MANIFEST[name]?name:who+'-idle';
}
function loadSheet(name){
 if(sheets[name])return sheets[name];
 var p=new Promise(function(res){
  function makeImg(data){
   var im=new Image(); im.decoding='async';
   im.onload=function(){ if(im.decode)im.decode().then(function(){res(im);}).catch(function(){res(im);}); else res(im); };
   im.onerror=function(){ setTimeout(function(){delete sheets[name];},3000); res(null); };
   im.src=data;
  }
  if(window.__SPRITE_DATA&&window.__SPRITE_DATA[name]){makeImg(window.__SPRITE_DATA[name]);return;}
  var sc=document.createElement('script');
  sc.src='spa_ai_sprites_js/'+name+'.js?v='+VER;
  sc.onload=function(){ var d=window.__SPRITE_DATA&&window.__SPRITE_DATA[name];
   if(d)makeImg(d); else {setTimeout(function(){delete sheets[name];},3000);res(null);} };
  sc.onerror=function(){ setTimeout(function(){delete sheets[name];},3000); res(null); };
  document.head.appendChild(sc);
 });
 sheets[name]=p; return p;
}
function poseOf(id){
 var p=window.__poseState&&window.__poseState[id];
 return sheetName(id,p&&p.poseKey);
}
function draw(inst,now){
 var name=poseOf(inst.id), meta=MANIFEST[name];
 var frame=Math.floor(now/1000*meta.fps)%meta.frames;
 stats.frame[inst.id]=frame; stats.pose[inst.id]=name;
 var cw=inst.el.clientWidth, ch=inst.el.clientHeight;
 if(!cw||!ch){stats.skipped++;return;}
 if(inst.lastName===name&&inst.lastFrame===frame&&inst.lastW===cw&&inst.lastH===ch)return;
 if(!inst.img||inst.imgName!==name){
   inst.imgName=name; inst.img=null;
   /* 切換姿勢載入中保留上一幀畫面，不清空（揮手短暫姿勢不會中間消失） */
   loadSheet(name).then(function(im){ if(inst.imgName===name){inst.img=im;inst.lastFrame=-1;} });
   return;
 }
 var dpr=Math.min(window.devicePixelRatio||1,3);
 var bw=Math.min(640,Math.round(cw*dpr)), bh=Math.min(640,Math.round(ch*dpr));
 if(inst.el.width!==bw||inst.el.height!==bh){inst.el.width=bw;inst.el.height=bh;}
 var ctx=inst.el.getContext('2d');
 var sx=(frame%meta.cols)*meta.cell, sy=Math.floor(frame/meta.cols)*meta.cell;
 var scale=Math.min(bw/meta.cell,bh/meta.cell);
 var dw=meta.cell*scale, dh=meta.cell*scale;
 ctx.clearRect(0,0,bw,bh);
 ctx.imageSmoothingEnabled=true; ctx.imageSmoothingQuality='high';
 ctx.drawImage(inst.img,sx,sy,meta.cell,meta.cell,(bw-dw)/2,(bh-dh)/2,dw,dh);
 inst.lastName=name; inst.lastFrame=frame; inst.lastW=cw; inst.lastH=ch;
 stats.drawn++;
}
var io=('IntersectionObserver' in window)?new IntersectionObserver(function(es){
 es.forEach(function(e){ var inst=e.target.__spriteInst; if(inst)inst.visible=e.isIntersecting; });
},{rootMargin:'80px'}):null;
function register(el,id){
 if(el.__spriteInst)return el.__spriteInst;
 var inst={el:el,id:id,visible:true,lastFrame:-1};
 el.__spriteInst=inst; instances.add(inst);
 if(io)io.observe(el);
 return inst;
}
function toCanvas(img,id){
 var c=document.createElement('canvas');
 c.className=(img.className||'')+' spriteAva';
 if(img.id)c.id=img.id;
 c.setAttribute('data-sprite',id);
 c.setAttribute('role','img'); c.setAttribute('aria-label',img.alt||id);
 if(img.getAttribute('style'))c.setAttribute('style',img.getAttribute('style'));
 c.style.opacity='1';
 img.replaceWith(c);
 register(c,id);
 return c;
}
function scan(){
 document.querySelectorAll('canvas[data-sprite]').forEach(function(c){register(c,c.getAttribute('data-sprite'));});
 document.querySelectorAll('img[data-ava],img[data-ava-modal]').forEach(function(img){
  var id=img.getAttribute('data-ava')||img.getAttribute('data-ava-modal');
  if(id==='boss'||id==='gpt'||id==='maomao')toCanvas(img,id);
 });
 var b=document.getElementById('bossImg'); if(b&&b.tagName==='IMG')toCanvas(b,'boss');
 var g=document.getElementById('gptImg'); if(g&&g.tagName==='IMG')toCanvas(g,'gpt');
 document.querySelectorAll('.maoPoster,#maoVideoB').forEach(function(e){e.remove();});
 var m=document.getElementById('maoVideoA'); if(m&&m.tagName==='IMG')toCanvas(m,'maomao');
 document.querySelectorAll('image[data-kg-img]').forEach(function(im){
  var id=im.getAttribute('data-kg-img');
  var fo=document.createElementNS('http://www.w3.org/2000/svg','foreignObject');
  ['x','y','width','height'].forEach(function(a){fo.setAttribute(a,im.getAttribute(a));});
  fo.setAttribute('data-kg-fo',id);
  var c=document.createElement('canvas');
  c.className='spriteAva kgSprite'; c.setAttribute('data-sprite',id);
  c.style.cssText='width:100%;height:100%;display:block;border-radius:50%';
  fo.appendChild(c); im.replaceWith(fo); register(c,id);
 });
 stats.instances=instances.size;
}
var scanQueued=false;
function queueScan(){ if(scanQueued)return; scanQueued=true;
 requestAnimationFrame(function(){scanQueued=false;scan();}); }
function loop(now){
 requestAnimationFrame(loop);
 if(document.hidden)return;
 instances.forEach(function(inst){
  if(!inst.el.isConnected){instances.delete(inst);if(io)io.unobserve(inst.el);return;}
  if(inst.visible===false){stats.skipped++;return;}
  draw(inst,now);
 });
 stats.instances=instances.size;
}
function init(){
 scan();
 if(window.MutationObserver){
  new MutationObserver(function(muts){
   for(var i=0;i<muts.length;i++){ if(muts[i].addedNodes.length){queueScan();break;} }
  }).observe(document.body,{childList:true,subtree:true});
 }
 requestAnimationFrame(loop);
 /* 預載揮手/閒聊姿勢，切換時即時顯示不消失 */
 setTimeout(function(){loadSheet('gpt-chat');loadSheet('boss-chat');},600);
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init); else init();
window.__spriteScan=scan;
})();
