'use strict';
async function imageAt(url){const im=new Image();im.src=url;await im.decode();return im;}
// Shared directional atlases. Frames reference one base texture per sheet.
const playerSheets=new Map();
const loading=new Map();
const normalizeClass=value=>["warden","mage","warrior","cleric"].includes(String(value).toLowerCase())?String(value).toLowerCase():"unknown";
const animationDefaults={idle:{fps:20,loop:true},walk:{fps:20,loop:true},run:{fps:30,loop:true},attack:{fps:30,loop:false,scale:1.1,skipFrames:5}};
async function loadPlayerSheets(className){
 const root="/world-v3/assets/"+className+"/";
 let config={};try{const r=await fetch(root+'animations.json',{cache:'no-store'});if(r.ok)config=await r.json();}catch(e){console.warn(className+' animation config',e);}
 await Promise.all(Object.keys(animationDefaults).flatMap(state=>['north','south','west','east','ne','se','sw','nw'].map(async dir=>{
  try{const cfg={...animationDefaults[state],...(config[state]||{}),...(config[state]?.[dir]||{}),...(config[state]?.[({north:'n',south:'s',west:'w',east:'e'}[dir]||dir)]||{})};const suffix={north:'n',south:'s',west:'w',east:'e',ne:'ne',nw:'nw',se:'se',sw:'sw'}[dir];const im=await imageAt(root+state+'/'+state+'_'+suffix+'.png');
   const fw=cfg.frameWidth||256,fh=cfg.frameHeight||256;if(im.width%fw||im.height%fh)throw Error('Sheet dimensions must be multiples of frame size');
   const cols=im.width/fw,rows=im.height/fh;let count=cfg.frameCount??cols*rows;
   if(cfg.frameCount==null){const cv=document.createElement('canvas');cv.width=im.width;cv.height=im.height;const ctx=cv.getContext('2d',{willReadFrequently:true});ctx.drawImage(im,0,0);const data=ctx.getImageData(0,0,im.width,im.height).data;while(count>0){const i=count-1,ox=i%cols*fw,oy=Math.floor(i/cols)*fh;let visible=false;for(let yy=0;yy<fh&&!visible;yy++)for(let xx=0;xx<fw;xx++)if(data[((oy+yy)*im.width+ox+xx)*4+3]>0){visible=true;break;}if(visible)break;count--;}}
   if(!Number.isInteger(count)||count<1||count>cols*rows)throw Error('Invalid frame count');
   const skip=Math.min(count-1,Math.max(0,Math.floor(Number(cfg.skipFrames)||0)));const tex=PIXI.Texture.from(im);const frames=Array.from({length:count-skip},(_,index)=>{const i=index+skip;return new PIXI.Texture(tex.baseTexture,new PIXI.Rectangle(i%cols*fw,Math.floor(i/cols)*fh,fw,fh));});
   playerSheets.set(className+':'+state+':'+dir,{frames,fps:Math.max(1,Number(cfg.fps)||20),loop:cfg.loop!==false,anchorY:cfg.anchorY??.95,scale:69.12/fh*(Number(cfg.scale)>0?Number(cfg.scale):1),offsetX:Number(cfg.offsetX)||0,offsetY:Number(cfg.offsetY)||0});
  }catch(e){console.warn(className+' sheet unavailable:',state,dir,e.message);}
 })));
 }
function ensureSheets(className){if(className!=="unknown"&&!loading.has(className))loading.set(className,loadPlayerSheets(className));}
function character(color,classValue){const className=normalizeClass(classValue);ensureSheets(className);const c=new PIXI.Container(),g=new PIXI.Graphics();g.beginFill(0,0.35).drawEllipse(0,0,15,6).endFill();c.addChild(g);const placeholder=new PIXI.Graphics();placeholder.beginFill(color).drawRoundedRect(-13,-43,26,43,8).endFill();c.addChild(placeholder);const sprite=new PIXI.Sprite(PIXI.Texture.EMPTY);sprite.anchor.set(.5,.96);sprite.scale.set(.27);c.addChild(sprite);c.warden={className,placeholder,sprite,px:null,py:null,dir:'south',phase:0,last:0,lastMove:-Infinity,state:'idle',speed:0};return c;}
function playAttack(c,event){const a=c.warden;const dir=Math.hypot(event.dx,event.dy)>0?['east','se','south','sw','west','nw','north','ne'][(Math.round(Math.atan2(event.dy,event.dx)/(Math.PI/4))+8)%8]:a.dir;const opposite={east:'west',west:'east',ne:'nw',nw:'ne',se:'sw',sw:'se'}[dir];const cardinal={ne:'north',nw:'north',se:'south',sw:'south'}[dir]||dir;const sheet=playerSheets.get(a.className+':attack:'+dir)||playerSheets.get(a.className+':attack:'+opposite)||playerSheets.get(a.className+':attack:'+cardinal);if(!sheet){console.warn('[player-animation] Missing attack sheet',dir);return;}const duration=Math.min(sheet.frames.length/sheet.fps*1000,Math.max(100,Number(event.interval)||1250));a.attack={dir,start:performance.now(),duration};a.dir=dir;}
function animatePlayer(c,px,py,t,sprinting,mounted=false){const a=c.warden,dt=Math.min(100,Math.max(1,t-(a.last||t))),dx=a.px===null?0:px-a.px,dy=a.py===null?0:py-a.py,d=Math.hypot(dx,dy);a.px=px;a.py=py;a.last=t;
 if(d>.15&&d<100){a.dir=['east','se','south','sw','west','nw','north','ne'][(Math.round(Math.atan2(dy,dx)/(Math.PI/4))+8)%8];a.lastMove=t;a.speed=a.speed*.8+d/dt*.2;}else if(d>=100){a.lastMove=-Infinity;a.speed=0;}
 const moving=t-a.lastMove<160;let state=moving?((sprinting??(a.speed>.20))?'run':'walk'):'idle';if(!moving)a.speed=0; if(a.attack){if(t-a.attack.start>=a.attack.duration){a.attack=null;}else{state='attack';a.dir=a.attack.dir;}} 
 if(mounted)state='idle';
 if(state!==a.state){a.state=state;a.phase=0;}else a.phase+=dt;
 const opposite={east:'west',west:'east',ne:'nw',nw:'ne',se:'sw',sw:'se'}[a.dir];
 const cardinal={ne:'north',nw:'north',se:'south',sw:'south'}[a.dir]||a.dir;
 let sheet,flip=false,loadedKind;
 const candidates=state==='run'?[['run',a.dir],['walk',a.dir],['run',opposite,true],['walk',opposite,true],['run',cardinal],['walk',cardinal]]:[[state,a.dir],[state,opposite,true],[state,cardinal]];
 for(const [kind,dir,mirror] of candidates){if(!dir)continue;sheet=playerSheets.get(a.className+':'+kind+':'+dir);if(sheet){flip=!!mirror;loadedKind=kind;break;}}
 if(sheet){a.placeholder.visible=false;const fps=state==='run'&&loadedKind==='walk'?sheet.fps*1.5:sheet.fps;const i=state==='attack'&&a.attack?Math.max(0,Math.floor((t-a.attack.start)/a.attack.duration*sheet.frames.length)):Math.floor(a.phase*fps/1000);a.sprite.texture=sheet.frames[sheet.loop?i%sheet.frames.length:Math.min(i,sheet.frames.length-1)];a.sprite.scale.set((flip?-1:1)*sheet.scale,sheet.scale);a.sprite.anchor.set(.5,sheet.anchorY);a.sprite.x=(flip?-1:1)*sheet.offsetX;a.sprite.y=sheet.offsetY;return;}
 const idle=playerSheets.get(a.className+':idle:'+a.dir)||playerSheets.get(a.className+':idle:south');if(idle){a.placeholder.visible=false;a.sprite.texture=idle.frames[0];a.sprite.scale.set(idle.scale);a.sprite.anchor.set(.5,idle.anchorY);a.sprite.x=idle.offsetX;a.sprite.y=idle.offsetY;return;}
 a.sprite.texture=PIXI.Texture.EMPTY;a.placeholder.visible=true;
}


export { character, animatePlayer, playAttack };

export function showPersonalMount(c,on,t,mode='Astral Disc'){
 const a=c.warden;
 if(!on){if(c.personalDisc)c.personalDisc.visible=false;a.placeholder.y=0;return;}
 if(!c.personalDisc){c.personalDisc=new PIXI.Graphics();c.addChildAt(c.personalDisc,1);}
 const g=c.personalDisc,y=-15+Math.sin(t/450)*2.5;
 g.visible=true;g.clear();
 const poly=(points,fill,edge,width=1)=>g.lineStyle(width,edge).beginFill(fill).drawPolygon(points).endFill();
 const line=(points,color,width=1,alpha=1)=>{g.lineStyle(width,color,alpha).moveTo(points[0],points[1]);for(let i=2;i<points.length;i+=2)g.lineTo(points[i],points[i+1]);};
 const oval=(x,yy,rx,ry,fill,alpha=1)=>g.lineStyle(0).beginFill(fill,alpha).drawEllipse(x,yy,rx,ry).endFill();
 const color=mode==='Iron Vanguard'?0xffb54d:mode==='Divine Ascension'?0xffe7a0:mode==='Verdant Glider'?0x8bea65:0xb88aff;
 for(let i=0;i<4;i++)oval(0,y+5,32+i*4,10+i*2,color,.045);
 if(mode==='Iron Vanguard'){
  const shape=d=>[-35,y-5+d,-22,y-12+d,22,y-12+d,35,y-5+d,27,y+6+d,0,y+16+d,-27,y+6+d];
  poly(shape(5),0x283039,0x15191e,2);poly(shape(0),0x59636b,0xd1a35a,3);
  poly([-27,y-4,-18,y-8,18,y-8,27,y-4,20,y+4,0,y+11,-20,y+4],0x343e48,0x87949b);
  line([-20,y-4,0,y+8,20,y-4],0xe4b76b,2);oval(0,y,8,4,0xc5cbd0);
  for(const side of [-1,1])for(let i=0;i<4;i++){g.lineStyle(2,0x9b865e).drawEllipse(side*(27-i*2),y+7+i*3+Math.sin(t/300+i)*1.5,3,2);}
 }else if(mode==='Verdant Glider'){
  poly([-39,y+2,-25,y-8,-9,y-12,9,y-10,25,y-6,39,y-12,30,y+3,15,y+12,-5,y+14,-24,y+9],0x254a2b,0x163821,2);
  poly([-39,y-1,-25,y-11,-9,y-15,9,y-13,25,y-9,39,y-15,30,y,15,y+9,-5,y+11,-24,y+6],0x497c35,0x8cb955,2);
  line([-39,y-1,-15,y-2,8,y-3,39,y-15],0xc1e98b,2);
  for(let i=0;i<5;i++){const x=-24+i*11;line([x,y-2,x+7,y-10],0x9edc73);line([x,y-2,x+5,y+6],0x9edc73);}
  for(const side of [-1,1]){g.lineStyle(2,0x75a749);g.moveTo(side*22,y+4);g.quadraticCurveTo(side*42,y+18,side*28,y+22+Math.sin(t/300)*3);}
 }else if(mode==='Divine Ascension'){
  for(const side of [-1,1])for(let i=0;i<7;i++){const x=side*(15+i*3),yy=y+3-i*2+Math.sin(t/400+i*.3)*2;poly([x,yy,x+side*15,yy-9-i*1.3,x+side*11,yy+3,x,yy+5],i%2?0xfff1c7:0xe8c66e,0xb98c42);}
  oval(0,y+5,27,10,0x997037);g.lineStyle(2,0xffe5a0).beginFill(0xe4bb65).drawEllipse(0,y,29,11).endFill();
  g.lineStyle(1.5,0xfff8db).drawEllipse(0,y,23,8);line([-12,y,12,y],0xfff8db,2);line([0,y-7,0,y+7],0xfff8db,2);
 }else{
  oval(0,y+5,31,12,0x30294f);g.lineStyle(2,0xa99ae1).beginFill(0x514777).drawEllipse(0,y,31,12).endFill();
  g.lineStyle(1.5,0xcba6ff).drawEllipse(0,y,25,9);g.lineStyle(1,0x8c6de2).drawEllipse(0,y,18,6);
  for(let i=0;i<12;i++){const q=i*Math.PI/6+t/900,x=Math.cos(q)*24,yy=y+Math.sin(q)*8;line([x-2,yy,x,yy-3,x+2,yy],0xe0c8ff,1.5);}
  for(let i=0;i<4;i++){const q=i*Math.PI/2-t/1000,x=Math.cos(q)*34,yy=y+Math.sin(q)*12-3;poly([x,yy-5,x+3,yy,x,yy+5,x-3,yy],0xc9b3ff,0x7655c9);}
 }
 for(let i=0;i<12;i++){const f=(t/950+i/12)%1,q=i*2.399+t/2500;oval(Math.cos(q)*(22+f*8),y+5+f*19+Math.sin(q)*5,1.5,1.5,color,Math.sin(f*Math.PI)*.8);}
 if(a.placeholder.visible)a.placeholder.y=y;else a.sprite.y+=y;
}
