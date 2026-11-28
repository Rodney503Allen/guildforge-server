'use strict';
async function imageAt(url){const im=new Image();im.src=url;await im.decode();return im;}
// Shared directional atlases. Frames reference one base texture per sheet.
const wardenRoot='/world-v3/assets/warden/';
const wardenIdle=PIXI.Texture.from(wardenRoot+'idle.png?v=413c');
const wardenTextures=Array.from({length:22},(_,i)=>PIXI.Texture.from(wardenRoot+'custom-walk'+i+'.png?v=413d'));
const wardenAngles=Object.fromEntries(['south','diagonal','north'].map(k=>[k,PIXI.Texture.from(wardenRoot+k+'.png')]));
const playerSheets=new Map();
const animationDefaults={idle:{fps:20,loop:true},walk:{fps:20,loop:true},run:{fps:30,loop:true},attack:{fps:30,loop:false,scale:1.1,skipFrames:5}};
async function loadPlayerSheets(){
 let config={};try{const r=await fetch(wardenRoot+'animations.json',{cache:'no-store'});if(r.ok)config=await r.json();}catch(e){console.warn('Warden animation config',e);}
 await Promise.all(Object.keys(animationDefaults).flatMap(state=>['north','south','west','east','ne','se','sw','nw'].map(async dir=>{
  try{const cfg={...animationDefaults[state],...(config[state]||{}),...(config[state]?.[dir]||{})};const aliases={ne:'northeast',se:'southeast',sw:'southwest',nw:'northwest'};let im;try{im=await imageAt(wardenRoot+state+'/'+state+'_'+dir+'.png');}catch(e){if(!aliases[dir])throw e;try{im=await imageAt(wardenRoot+state+'/'+state+'_'+dir.toUpperCase()+'.png');}catch{im=await imageAt(wardenRoot+state+'/'+state+'_'+aliases[dir]+'.png');}}
   const fw=cfg.frameWidth||256,fh=cfg.frameHeight||256;if(im.width%fw||im.height%fh)throw Error('Sheet dimensions must be multiples of frame size');
   const cols=im.width/fw,rows=im.height/fh;let count=cfg.frameCount??cols*rows;
   if(cfg.frameCount==null){const cv=document.createElement('canvas');cv.width=im.width;cv.height=im.height;const ctx=cv.getContext('2d',{willReadFrequently:true});ctx.drawImage(im,0,0);const data=ctx.getImageData(0,0,im.width,im.height).data;while(count>0){const i=count-1,ox=i%cols*fw,oy=Math.floor(i/cols)*fh;let visible=false;for(let yy=0;yy<fh&&!visible;yy++)for(let xx=0;xx<fw;xx++)if(data[((oy+yy)*im.width+ox+xx)*4+3]>0){visible=true;break;}if(visible)break;count--;}}
   if(!Number.isInteger(count)||count<1||count>cols*rows)throw Error('Invalid frame count');
   const skip=Math.min(count-1,Math.max(0,Math.floor(Number(cfg.skipFrames)||0)));const tex=PIXI.Texture.from(im);const frames=Array.from({length:count-skip},(_,index)=>{const i=index+skip;return new PIXI.Texture(tex.baseTexture,new PIXI.Rectangle(i%cols*fw,Math.floor(i/cols)*fh,fw,fh));});
   playerSheets.set(state+':'+dir,{frames,fps:Math.max(1,Number(cfg.fps)||20),loop:cfg.loop!==false,anchorY:cfg.anchorY??.95,scale:69.12/fh*(Number(cfg.scale)>0?Number(cfg.scale):1),offsetX:Number(cfg.offsetX)||0,offsetY:Number(cfg.offsetY)||0});
  }catch(e){console.warn('Warden sheet unavailable:',state,dir,e.message);}
 })));
}loadPlayerSheets().then(()=>console.info('[player-animation] Loaded attack directions:',[...playerSheets.keys()].filter(k=>k.startsWith('attack:'))));
function character(color){const c=new PIXI.Container(),g=new PIXI.Graphics();g.beginFill(0,0.35).drawEllipse(0,0,15,6).endFill();c.addChild(g);const sprite=new PIXI.Sprite(wardenIdle);sprite.anchor.set(.5,.96);sprite.scale.set(.27);c.addChild(sprite);c.warden={sprite,px:null,py:null,dir:'south',phase:0,last:0,lastMove:-Infinity,state:'idle',speed:0};return c;}
function playAttack(c,event){const a=c.warden;const dir=Math.hypot(event.dx,event.dy)>0?['east','se','south','sw','west','nw','north','ne'][(Math.round(Math.atan2(event.dy,event.dx)/(Math.PI/4))+8)%8]:a.dir;const opposite={east:'west',west:'east',ne:'nw',nw:'ne',se:'sw',sw:'se'}[dir];const cardinal={ne:'north',nw:'north',se:'south',sw:'south'}[dir]||dir;const sheet=playerSheets.get('attack:'+dir)||playerSheets.get('attack:'+opposite)||playerSheets.get('attack:'+cardinal);if(!sheet){console.warn('[player-animation] Missing attack sheet',dir);return;}const duration=Math.min(sheet.frames.length/sheet.fps*1000,Math.max(100,Number(event.interval)||1250));a.attack={dir,start:performance.now(),duration};a.dir=dir;}
function animatePlayer(c,px,py,t,sprinting){const a=c.warden,dt=Math.min(100,Math.max(1,t-(a.last||t))),dx=a.px===null?0:px-a.px,dy=a.py===null?0:py-a.py,d=Math.hypot(dx,dy);a.px=px;a.py=py;a.last=t;
 if(d>.15&&d<100){a.dir=['east','se','south','sw','west','nw','north','ne'][(Math.round(Math.atan2(dy,dx)/(Math.PI/4))+8)%8];a.lastMove=t;a.speed=a.speed*.8+d/dt*.2;}else if(d>=100){a.lastMove=-Infinity;a.speed=0;}
 const moving=t-a.lastMove<160;let state=moving?((sprinting??(a.speed>.20))?'run':'walk'):'idle';if(!moving)a.speed=0; if(a.attack){if(t-a.attack.start>=a.attack.duration){a.attack=null;}else{state='attack';a.dir=a.attack.dir;}} 
 if(state!==a.state){a.state=state;a.phase=0;}else a.phase+=dt;
 const opposite={east:'west',west:'east',ne:'nw',nw:'ne',se:'sw',sw:'se'}[a.dir];
 const cardinal={ne:'north',nw:'north',se:'south',sw:'south'}[a.dir]||a.dir;
 let sheet,flip=false,loadedKind;
 const candidates=state==='run'?[['run',a.dir],['walk',a.dir],['run',opposite,true],['walk',opposite,true],['run',cardinal],['walk',cardinal]]:[[state,a.dir],[state,opposite,true],[state,cardinal]];
 for(const [kind,dir,mirror] of candidates){if(!dir)continue;sheet=playerSheets.get(kind+':'+dir);if(sheet){flip=!!mirror;loadedKind=kind;break;}}
 if(sheet){const fps=state==='run'&&loadedKind==='walk'?sheet.fps*1.5:sheet.fps;const i=state==='attack'&&a.attack?Math.max(0,Math.floor((t-a.attack.start)/a.attack.duration*sheet.frames.length)):Math.floor(a.phase*fps/1000);a.sprite.texture=sheet.frames[sheet.loop?i%sheet.frames.length:Math.min(i,sheet.frames.length-1)];a.sprite.scale.set((flip?-1:1)*sheet.scale,sheet.scale);a.sprite.anchor.set(.5,sheet.anchorY);a.sprite.x=(flip?-1:1)*sheet.offsetX;a.sprite.y=sheet.offsetY;return;}
 const side=a.dir==='east'||a.dir==='west';a.sprite.texture=side?(moving?wardenTextures[Math.floor(a.phase*(state==='run'?30:20)/1000)%22]:wardenIdle):(wardenAngles[cardinal]||wardenIdle);a.sprite.scale.set((['west','nw','sw'].includes(a.dir)?-1:1)*.27,.27);a.sprite.anchor.set(.5,side&&moving?213/256:.96);a.sprite.x=0;a.sprite.y=0;
}


export { character, animatePlayer, playAttack };
