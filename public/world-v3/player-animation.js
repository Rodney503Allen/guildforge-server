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
function animatePlayer(c,px,py,t,sprinting){const a=c.warden,dt=Math.min(100,Math.max(1,t-(a.last||t))),dx=a.px===null?0:px-a.px,dy=a.py===null?0:py-a.py,d=Math.hypot(dx,dy);a.px=px;a.py=py;a.last=t;
 if(d>.15&&d<100){a.dir=['east','se','south','sw','west','nw','north','ne'][(Math.round(Math.atan2(dy,dx)/(Math.PI/4))+8)%8];a.lastMove=t;a.speed=a.speed*.8+d/dt*.2;}else if(d>=100){a.lastMove=-Infinity;a.speed=0;}
 const moving=t-a.lastMove<160;let state=moving?((sprinting??(a.speed>.20))?'run':'walk'):'idle';if(!moving)a.speed=0; if(a.attack){if(t-a.attack.start>=a.attack.duration){a.attack=null;}else{state='attack';a.dir=a.attack.dir;}} 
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

export function showPersonalMount(c,on,t){const a=c.warden;if(!on){if(c.personalHorse)c.personalHorse.visible=false;a.placeholder.y=0;return;}if(!c.personalHorse){const g=new PIXI.Graphics();c.personalHorse=g;c.addChildAt(g,1);}const g=c.personalHorse;g.visible=true;g.clear();const dir=a.dir,flip=['west','nw','sw'].includes(dir)?-1:1;g.scale.x=flip;const moving=t-a.lastMove<160,bob=moving?Math.sin(t/75)*3:0;g.y=bob;g.lineStyle(2,0x35251d);g.beginFill(0x67432e).drawEllipse(0,-29,29,17).endFill();for(const i of [-18,-8,12,21]){const stride=moving?Math.sin(t/75+i)*5:0;g.lineStyle(7,0x523524).moveTo(i,-23).lineTo(i+stride,-3);g.lineStyle(5,0x29221e).lineTo(i+stride,0);}g.lineStyle(2,0x35251d).beginFill(0x79543a).drawPolygon([13,-35,21,-61,32,-64,38,-51,29,-42,23,-26]).endFill();g.beginFill(0x342820).drawPolygon([21,-60,22,-73,28,-63,32,-72,34,-61]).endFill();g.beginFill(0x171310).drawCircle(31,-56,2).endFill();g.lineStyle(5,0x342820).moveTo(-26,-33).lineTo(-36,-20).lineTo(-38,-10);g.lineStyle(2,0x37271e).beginFill(0x9a7040).drawRoundedRect(-13,-45,26,9,3).endFill();const idle=playerSheets.get(a.className+':idle:'+dir)||playerSheets.get(a.className+':idle:south');if(idle){a.sprite.texture=idle.frames[0];a.sprite.scale.set(idle.scale);a.sprite.anchor.set(.5,idle.anchorY);a.sprite.x=idle.offsetX;a.sprite.y=idle.offsetY-32+bob;}else{a.placeholder.y=-32+bob;} }
