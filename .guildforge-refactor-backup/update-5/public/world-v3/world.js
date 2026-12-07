'use strict';
(async function(){
const {createSpiderRig,animateSpiderRig}=await import('/world-v3/spider-rig.js?v=1');
const {character,animatePlayer,playAttack,showPersonalMount}=await import('/world-v3/player-animation.js?v=classmount1');
'use strict';
const {createSpellEffects}=await import('/world-v3/spellEffects.js?v=elementalist1');
const canvas=document.querySelector('#game'),map=document.querySelector('#map'),m=map.getContext('2d');let vw=innerWidth,vh=innerHeight;
const app=new PIXI.Application({view:canvas,width:vw,height:vh,backgroundColor:0x30494c,antialias:false,resolution:1,autoStart:false});app.stop();
// Shared Guildforge cursors (public/ui is served at /ui).
const gfCursorDefault='url("/ui/cursor.png") 4 4, auto';
const gfCursorPointer='url("/ui/cursor-pointer.png") 4 4, pointer';
const gfCursorStyle=document.createElement('style');
gfCursorStyle.textContent=`html,body {cursor:${gfCursorDefault};} button:not(:disabled),a[href],select,summary,[role="button"],.gf-shop-item,[style*="cursor: pointer"],[style*="cursor:pointer"],[style*="cursor: context-menu"] {cursor:${gfCursorPointer} !important;} input:not([type="button"]):not([type="submit"]):not([type="checkbox"]):not([type="radio"]),textarea,[contenteditable="true"] {cursor:text;} #game {cursor:var(--gf-world-cursor,${gfCursorDefault}) !important;}`;
document.head.appendChild(gfCursorStyle);
const gfCursorModes=app.renderer.events?.cursorStyles||app.renderer.plugins?.interaction?.cursorStyles;
if(gfCursorModes){gfCursorModes.default=gfCursorDefault;gfCursorModes.pointer=gfCursorPointer;}

const world=new PIXI.Container(),base=new PIXI.Graphics(),ground=new PIXI.Container(),entities=new PIXI.Container();entities.sortableChildren=true;world.addChild(base,ground,entities);app.stage.addChild(world);
for(const r of R){base.beginFill(parseInt(r.color.slice(1),16));base.drawPolygon(r.poly.flat());base.endFill();}for(const p of roads){for(const [width,color] of [[86,0x504734],[66,0x93805c]]){base.lineStyle(width,color,1,.5,false);base.moveTo(...p[0]);for(const q of p.slice(1))base.lineTo(...q);}}
// Water is a viewport-sized ocean plus streamed masks for authored inland water.
const oceanLayer=new PIXI.Container(),inlandWater=new PIXI.Container();world.addChildAt(oceanLayer,0);world.addChildAt(inlandWater,world.getChildIndex(ground)+1);
let waterTexture=null,oceanPair=null;const waterChunks=new Map();
function waterPair(parent,w,h){const a=new PIXI.TilingSprite(waterTexture,w,h),b=new PIXI.TilingSprite(waterTexture,w,h);b.alpha=.22;parent.addChild(a,b);return [a,b];}
function waterMotion(pair,px,py,t){const seconds=t/1000;for(let i=0;i<2;i++){const s=pair[i],scale=i? .53:.5,period=waterTexture.width*scale;s.tileScale.set(scale);s.tilePosition.set((-px+seconds*(i?-3:5))%period,(-py+seconds*(i?4:2))%period);}}
imageAt('/world-v3/assets/terrain-water.png').then(im=>{waterTexture=PIXI.Texture.from(im);oceanPair=waterPair(oceanLayer,vw,vh);}).catch(e=>console.warn('Water texture unavailable',e));
function updateWater(ox,oy,t){if(!waterTexture)return;oceanLayer.position.set(ox,oy);for(const s of oceanPair){s.width=vw;s.height=vh;}waterMotion(oceanPair,ox,oy,t);
 const want=new Set(),[l,r,top,bottom]=bounds(ox,oy,0);for(let i=l;i<=r;i++)for(let j=top;j<=bottom;j++){const key=i+','+j;want.add(key);let entry=waterChunks.get(key);if(!entry){const px=i*TILE,py=j*TILE,marks=visibleMarks(px,py,px+TILE,py+TILE).filter(q=>q.kind==='terrain'||q.kind==='road');if(!marks.some(q=>q.type==='water')){waterChunks.set(key,{empty:true});continue;}const cv=document.createElement('canvas');cv.width=cv.height=TILE;const ctx=cv.getContext('2d');for(const q of marks){ctx.globalCompositeOperation=q.type==='water'?'source-over':'destination-out';ctx.fillStyle='#fff';ctx.beginPath();ctx.arc(q.x-px,q.y-py,q.radius,0,Math.PI*2);ctx.fill();}const group=new PIXI.Container();group.position.set(px,py);inlandWater.addChild(group);const pair=waterPair(group,TILE,TILE),mask=new PIXI.Sprite(PIXI.Texture.from(cv));group.addChild(mask);const content=new PIXI.Container();group.addChildAt(content,0);for(const sprite of pair)content.addChild(sprite);content.mask=mask;entry={group,mask,pair,px,py};waterChunks.set(key,entry);}if(!entry.empty)waterMotion(entry.pair,entry.px,entry.py,t);}
 for(const [key,e] of waterChunks)if(!want.has(key)){if(!e.empty){const tex=e.mask.texture;e.group.destroy({children:true});tex.destroy(true);}waterChunks.delete(key);}}
function resize(){vw=innerWidth;vh=innerHeight;app.renderer.resize(vw,vh);map.width=220;map.height=220;}resize();addEventListener('resize',resize);
const player=JSON.parse(document.getElementById('player-data').textContent);let [x,y]=[player.x,player.y],keys={},target=null,dist=0,combat=false,last=performance.now(),walk=0;const $=id=>document.getElementById(id);function note(s){$('notice').textContent=s}const remote=new Map();let friendlyTarget=null;const notifyFriendly=()=>window.dispatchEvent(new CustomEvent("gf:friendly-target",{detail:friendlyTarget}));function selectFriendly(id){friendlyTarget=Number(id);selectedMob=null;target=null;socket.emit("world:v3:target",null);notifyFriendly();}window.GFSelectFriendly=selectFriendly;window.GFNearbyPlayer=id=>remote.get(Number(id));window.GFPartyCast=id=>{const q=remote.get(Number(id));if(!q||!aim||halted)return false;if(![67,68,69,32,33,34,35,36,50,51,52,54,2,4,20,22,38,40].includes(Number(aim.spell.id)))return false;selectFriendly(id);socket.emit("world:v3:cast",{slot:aim.slot,x:q.tx,y:q.ty});return true;};
// World V3 regional soundtrack: reuse the shared audio manager and settings.
const regionMusicKnown = new Set(['coastallowlands','greenreachwilds','blackfenmarsh','easternhighlands','stormboundpeaks']);
const regionMusicAvailability = new Map();
let regionMusicName = null, regionMusicGeneration = 0;
const regionAudioReady = window.GFAudio ? Promise.resolve(window.GFAudio) : new Promise((resolve,reject)=>{
  const script=document.createElement('script');
  script.src='/audioManager.js';
  script.onload=()=>window.GFAudio ? resolve(window.GFAudio) : reject(new Error('Audio manager unavailable'));
  script.onerror=()=>reject(new Error('Could not load audioManager.js'));
  document.head.appendChild(script);
});
regionAudioReady.catch(e=>console.warn('[World V3 music]',e));
async function updateRegionMusic(r){
  if(!r || r.name===regionMusicName)return;
  regionMusicName=r.name;
  const generation=++regionMusicGeneration;
  try{
    const audio=await regionAudioReady;
    if(generation!==regionMusicGeneration)return;
    const musicRegion=({1:'Coastal Lowlands',3:'Blackfen Marsh'})[r.id]||r.name;
    const key=audio.regionNameToMusicKey(musicRegion);
    if(!regionMusicKnown.has(key)){
      if(!regionMusicAvailability.has(key))regionMusicAvailability.set(key,fetch('/music/'+key+'.ogg',{method:'HEAD'}).then(res=>res.ok && /^(audio\/|application\/ogg|application\/octet-stream)/i.test(res.headers.get('content-type')||'')).catch(()=>false));
      const exists=await regionMusicAvailability.get(key);
      if(generation!==regionMusicGeneration)return;
      if(!exists){console.warn('[World V3 music] No regional track:',key);return;}
    }
    await audio.playRegionMusic(musicRegion,{crossfadeMs:3000});
  }catch(e){console.warn('[World V3 music]',e);}
}
// Independent environmental ambience, using the shared audio settings.
let ambienceKey = null, ambienceGeneration = 0;
function environmentKey(px,py,r){
  if(havenAt(px,py))return 'town';
  if(!r)return null;
  const mark=surface(px,py);
  const terrain=mark?.kind==='road' ? baseTypes[r.id] : (mark?.type || baseTypes[r.id]);
  if(terrain==='forest'||terrain==='snow_forest'||terrain==='snowy_forest'||(r.id===8&&terrain==='snow'))return 'forest';
  if(terrain==='mountain'||terrain==='snow'||terrain==='ice')return 'mountain';
  if(terrain==='swamp')return 'swamp';
  return 'plains';
}
async function updateEnvironment(px,py,r){
  const key=environmentKey(px,py,r);
  if(key===ambienceKey)return;
  ambienceKey=key;
  const generation=++ambienceGeneration;
  try{
    const audio=await regionAudioReady;
    if(generation!==ambienceGeneration)return;
    if(key)await audio.playTerrainAmbience(key,{crossfadeMs:3000});
    else await audio.stopAmbience(3000);
  }catch(e){console.warn('[World V3 ambience]',e);}
}
// Region arrival banner: local-only, independent of audio and map rendering.
const regionBanner=document.createElement('aside');regionBanner.id='gf-region-banner';regionBanner.setAttribute('role','status');regionBanner.setAttribute('aria-live','polite');regionBanner.innerHTML='<div class="gf-region-rule"></div><small>ENTERING</small><strong></strong><span></span><div class="gf-region-rule"></div>';document.body.append(regionBanner);
const regionBannerStyle=document.createElement('style');regionBannerStyle.textContent=`#gf-region-banner{position:fixed;top:14%;left:50%;transform:translateX(-50%);z-index:65;pointer-events:none;text-align:center;width:min(620px,90vw);padding:18px 24px;box-sizing:border-box;color:#f2dfae;background:radial-gradient(ellipse,rgba(13,17,15,.88),rgba(13,17,15,0) 73%);opacity:0;visibility:hidden;font-family:Georgia,serif;text-shadow:0 2px 4px #000,0 0 12px #000}#gf-region-banner small,#gf-region-banner strong,#gf-region-banner span{display:block}#gf-region-banner small{font-size:11px;letter-spacing:.45em;color:#d0b77d;margin:9px 0}#gf-region-banner strong{font-size:clamp(25px,4vw,42px);font-weight:normal;letter-spacing:.025em;line-height:1.15}#gf-region-banner span{font-size:14px;font-style:italic;color:#d6c7a4;margin:8px 0 13px}#gf-region-banner .gf-region-rule{height:1px;width:70%;margin:auto;background:linear-gradient(90deg,transparent,#bca16b 40%,#e5cf96 50%,#bca16b 60%,transparent);position:relative}#gf-region-banner .gf-region-rule:after{content:'';position:absolute;left:50%;top:0;width:6px;height:6px;border:1px solid #d9bd7c;background:#25251d;transform:translate(-50%,-50%) rotate(45deg)}#gf-region-banner.gf-show{visibility:visible;animation:gfRegionArrival 4.2s ease both}@keyframes gfRegionArrival{0%{opacity:0;transform:translate(-50%,-8px)}15%,83%{opacity:1;transform:translate(-50%,0)}100%{opacity:0;transform:translate(-50%,0)}}@media(prefers-reduced-motion:reduce){#gf-region-banner.gf-show{animation:gfRegionArrival 4.2s linear both;transform:translateX(-50%)}@keyframes gfRegionArrival{0%,100%{opacity:0}10%,90%{opacity:1}}}`;document.head.append(regionBannerStyle);
let bannerRegion=null,bannerCandidate=null,bannerSince=0;
function updateRegionBanner(r,t){if(!r){bannerCandidate=null;return;}if(r.id!==bannerCandidate){bannerCandidate=r.id;bannerSince=t;return;}if(r.id===bannerRegion||t-bannerSince<450)return;bannerRegion=r.id;regionBanner.querySelector('strong').textContent=r.name;regionBanner.querySelector('span').textContent=r.levels?'Levels '+r.levels:'';regionBanner.classList.remove('gf-show');void regionBanner.offsetWidth;regionBanner.classList.add('gf-show');}
regionBanner.addEventListener('animationend',()=>regionBanner.classList.remove('gf-show'));
updateRegionMusic(region(x,y));
updateEnvironment(x,y,region(x,y));
const TILE=1024,chunks=new Map(),inflight=new Set(),failed=new Map(),ready=[];let manifest=null,known=new Set(),lastStream=0,frameMs=0,lastHud=0;const textures=new Map();const havenAssetWidths={'haven-sanctuary': 150, 'haven-merchant': 145, 'haven-workshop': 150, 'haven-travel': 145, 'haven-hunt': 145, 'haven-tavern': 155, 'haven-tent': 100, 'haven-cart': 85, 'haven-fire': 55, 'haven-crates': 55, 'haven-barrels': 50, 'haven-signpost': 38,'tree-oak':150,'tree-oak-gold':150,'tree-autumn':150,'tree-dead':150,'tree-pine':150,'tree-snow-pine':150,'tree-willow':150,'tree-oak-wide':150,'rock-small':80,'rock-boulder':80,'rock-moss':80,'rock-moss-wide':80,'rock-spires':80,'rock-tall':80,'rock-cave':80,'rock-arch':80,'foliage-bush':42,'foliage-berry':42,'foliage-white-bush':42,'foliage-pink-bush':42,'foliage-fern':42,'foliage-grass':42,'foliage-reeds':42,'foliage-broadleaf':42,'foliage-purple':42,'foliage-yellow':42,'foliage-white':42,'foliage-mushrooms':42,'nature-stump':42,'nature-hollow-log':75,'nature-fallen-log':75,'nature-woodpile':75,'nature-stump-large':75,'rock-gray':75,'rock-pebble':75,'nature-branch':75,'nature-roots':75,'ruin-wall':75,'ruin-arch':75,'ruin-pillars':75};const names=['haven-sanctuary', 'haven-merchant', 'haven-workshop', 'haven-travel', 'haven-hunt', 'haven-tavern', 'haven-tent', 'haven-cart', 'haven-fire', 'haven-crates', 'haven-barrels', 'haven-signpost','tree-oak','tree-oak-gold','tree-autumn','tree-dead','tree-pine','tree-snow-pine','tree-willow','tree-oak-wide','rock-small','rock-boulder','rock-moss','rock-moss-wide','rock-spires','rock-tall','rock-cave','rock-arch','foliage-bush','foliage-berry','foliage-white-bush','foliage-pink-bush','foliage-fern','foliage-grass','foliage-reeds','foliage-broadleaf','foliage-purple','foliage-yellow','foliage-white','foliage-mushrooms','nature-stump','nature-hollow-log','nature-fallen-log','nature-woodpile','nature-stump-large','rock-gray','rock-pebble','nature-branch','nature-roots','ruin-wall','ruin-arch','ruin-pillars']; 
let resourceRegistry={};const permanentResources=new Map(),resourceState=new Map();
async function imageAt(url){const im=new Image();im.src=url;await im.decode();return im;}
fetch('/world-v3/gathering-registry.json',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('Resource registry unavailable');return r.json();}).then(reg=>{resourceRegistry=reg;return Promise.all([...new Set([...names,...Object.keys(reg),...Object.values(reg).map(q=>q.empty).filter(Boolean)])].map(async n=>{try{const im=await imageAt('/world-v3/assets/'+n+(/\.(png|webp|jpe?g)$/i.test(n)?'':'.png'));const t=PIXI.Texture.from(im);textures.set(n,t);app.renderer.texture.bind(t.baseTexture);}catch(e){console.warn(n,e)}}));}).then(async()=>{const r=await fetch('/world-v3/compiled/manifest.json',{cache:'no-store'});if(!r.ok)throw Error('Compile world first');const v=await r.json();if(v.format!==2)throw Error('Recompile world using 4.0.2 compiler');known=new Set(v.keys);manifest=v;}).catch(e=>note(String(e)));
// Ambient scenery effects: shared soft-light texture and per-object particles.
const soulEffects=new Map();
let soulGlowTexture=null;
function isSoulStone(type){return /soul[-_ ]?stone/i.test(String(type).split('/').pop());}
function soulGlow(){
 if(!soulGlowTexture){const cv=document.createElement('canvas');cv.width=cv.height=128;const ctx=cv.getContext('2d');const g=ctx.createRadialGradient(64,64,0,64,64,64);g.addColorStop(0,'rgba(255,220,125,0.85)');g.addColorStop(.25,'rgba(255,195,65,0.45)');g.addColorStop(.65,'rgba(255,175,35,0.10)');g.addColorStop(1,'rgba(255,175,35,0)');ctx.fillStyle=g;ctx.fillRect(0,0,128,128);soulGlowTexture=PIXI.Texture.from(cv);}
 return soulGlowTexture;
}
function attachSoulEffect(s){
 const view=new PIXI.Container(),halo=new PIXI.Sprite(soulGlow());halo.anchor.set(.5);halo.blendMode=PIXI.BLEND_MODES.ADD;view.addChild(halo);
 const sparks=Array.from({length:9},()=>{const a=new PIXI.Sprite(soulGlow());a.anchor.set(.5);a.blendMode=PIXI.BLEND_MODES.ADD;view.addChild(a);return {a,phase:Math.random(),speed:.16+Math.random()*.12,offset:Math.random()*2-1,drift:Math.random()*6.28,size:4+Math.random()*5};});
 view.visible=false;entities.addChild(view);soulEffects.set(s,{view,halo,sparks,phase:Math.random()*Math.PI*2});
}
function drawSoulEffects(t){
 for(const [s,e] of soulEffects){
  if(s.destroyed){e.view.destroy({children:true});soulEffects.delete(s);continue;}
  e.view.visible=s.renderable&&s.visible&&s.texture.baseTexture.valid;if(!e.view.visible)continue;
  const w=s.width,h=s.height,sec=t/1000,pulse=.5+.5*Math.sin(sec*Math.PI/3+e.phase);
  e.view.position.set(s.x,s.y);e.view.zIndex=s.zIndex+.01;
  e.halo.position.set(0,-h*.58);e.halo.width=w*(1.05+.12*pulse);e.halo.height=h*(.95+.1*pulse);e.halo.alpha=.17+.16*pulse;
  for(const q of e.sparks){const f=(sec*q.speed+q.phase)%1;const a=q.a;a.position.set(w*(q.offset*.37+Math.sin(f*5+q.drift)*.09),-h*(.18+f*.95));a.width=a.height=q.size*Math.max(.6,w/115);a.alpha=Math.sin(Math.PI*f)*(.45+.3*pulse);}
 }
}
function scenery(p){const h=(p.interaction?(havenAssetWidths[p.type]||(/^ore-/.test(p.type)?80:/^herb-/.test(p.type)?42:115)):(havenAssetWidths[p.type]|| (p.type.startsWith('haven-')?115:p.type.startsWith('tree')?150:p.type==='town-entrance'?145:p.type==='rock'?75:p.type.startsWith('world/')?115:48)))*(p.scale||1);const nested=p.type.startsWith('world/');const tex=nested?PIXI.Texture.from('/world-v3/assets/'+p.type.split('/').map(encodeURIComponent).join('/')):textures.get(p.type);const s=new PIXI.Sprite(tex||PIXI.Texture.WHITE);s.anchor.set(.5,1);s.width=h;s.height=(p.interaction||havenAssetWidths[p.type])?h*s.texture.height/Math.max(1,s.texture.width):h;s.position.set(p.x,p.y);s.zIndex=p.renderLayer==='ground'?-1000000000+p.y:p.renderLayer==='foreground'?1000000000+p.y:p.y;s.forgeInteraction=p.interaction;if(nested){const size=()=>{if(s.destroyed)return;s.width=h;s.height=h*s.texture.height/Math.max(1,s.texture.width);};if(tex.baseTexture.valid)size();else tex.baseTexture.once('loaded',size);}else if(!textures.has(p.type))s.tint=0x414735;if(isSoulStone(p.type))attachSoulEffect(s);return s;}
const PLAYER_DISPLAY_SCALE=1.25;
const local=character(0x75694f,player.pclass??player.className??player.class);local.scale.set(PLAYER_DISPLAY_SCALE);entities.addChild(local);const remoteSprites=new Map();
const playerTitles=new Map();let selfTitleId=0;
window.GFTitleFor=id=>playerTitles.get(Number(id))||null;
const titleLooks={common:[0xd6d2c8,0x827e72,0],uncommon:[0xc4efac,0x72ac65,1],rare:[0xd4eaff,0x669ddc,2],epic:[0xf1d9ff,0xb279db,3],legendary:[0xffedb3,0xe6a34d,4],exclusive:[0xfff0c7,0xd7b66c,4]};
function drawPlayerTitle(actor,id,t=performance.now()){
 const title=playerTitles.get(Number(id));let plate=actor.gfTitlePlate;
 if(!title){if(plate)plate.visible=false;return;}
 if(!plate){plate=new PIXI.Container();plate.art=new PIXI.Graphics();plate.spark=new PIXI.Graphics();plate.label=new PIXI.Text('',{fontFamily:'Georgia',fontStyle:'italic',fontSize:13,fill:0xffefcd,stroke:0x171711,strokeThickness:3});plate.label.anchor.set(.5,.5);plate.addChild(plate.art,plate.spark,plate.label);actor.addChild(plate);actor.gfTitlePlate=plate;}
 plate.visible=true;plate.y=-86;
 const key=title.name+'|'+title.rarity, [light,accent,tier]=titleLooks[title.rarity]||titleLooks.common;
 if(plate.key!==key){plate.key=key;const l=plate.label;l.text=title.name;l.style.fill=tier>=2?[light,accent]:light;l.style.fontWeight=tier>=3?'bold':'normal';l.style.dropShadow=tier>=2;l.style.dropShadowColor=accent;l.style.dropShadowBlur=tier>=3?4:2;l.style.dropShadowDistance=0;l.style.dropShadowAlpha=.55;
 const w=l.width/2+9,g=plate.art;plate.half=w;g.clear();if(tier){g.beginFill(0x141512,.82).drawPolygon([-w-8,0,-w,-10,w,-10,w+8,0,w,10,-w,10]).endFill();g.lineStyle(.8,accent,.75).moveTo(-w-8,0).lineTo(-w,-10).lineTo(w,-10).lineTo(w+8,0).lineTo(w,10).lineTo(-w,10).lineTo(-w-8,0);for(const side of [-1,1]){const x=side*(w+8);g.lineStyle(.8,light,.9).beginFill(accent,.85).drawPolygon([x, -3,x+side*3,0,x,3,x-side*3,0]).endFill();if(tier>=3){g.lineStyle(1,accent,.8).moveTo(x,0).lineTo(x+side*8,-5).lineTo(x+side*13,-5);g.moveTo(x,0).lineTo(x+side*8,5).lineTo(x+side*13,5);}}if(tier>=4){g.lineStyle(.7,light,.8).moveTo(-12,-10).lineTo(0,-15).lineTo(12,-10);g.beginFill(light,.95).drawPolygon([0,-17,2,-14,0,-11,-2,-14]).endFill();}}}
 const g=plate.spark;g.clear();if(tier>=3&&!matchMedia('(prefers-reduced-motion: reduce)').matches){const pulse=.55+.35*Math.sin(t/650);for(const side of [-1,1]){const px=side*(plate.half+8),r=2+1.4*pulse;g.lineStyle(1,light,pulse).moveTo(px-r,0).lineTo(px+r,0).moveTo(px,-r).lineTo(px,r);}}
}


// Local visual preview only. No equipment, network or persistence changes.
const resonancePreviewEnabled=['localhost','127.0.0.1','[::1]'].includes(location.hostname)||new URLSearchParams(location.search).get('resonancePreview')==='1';
// Forge FX: optional local bloom, shared quality preference.
let fxQuality='Medium';try{const q=localStorage.getItem('gf-fx-quality');if(['Low','Medium','Ultra'].includes(q))fxQuality=q;}catch(e){}
const fxBloomCache=new WeakMap();
// Explicit matching precision in both stages; avoid deprecated BlurFilter entirely.
const fxVertex=`precision mediump float;
attribute vec2 aVertexPosition;
uniform mat3 projectionMatrix;
uniform vec4 inputSize;
uniform vec4 outputFrame;
varying vec2 vTextureCoord;
void main(){vec2 position=aVertexPosition*max(outputFrame.zw,vec2(0.0))+outputFrame.xy;gl_Position=vec4((projectionMatrix*vec3(position,1.0)).xy,0.0,1.0);vTextureCoord=aVertexPosition*(outputFrame.zw*inputSize.zw);}`;
const fxFragment=`precision mediump float;
varying vec2 vTextureCoord;
uniform sampler2D uSampler;
uniform vec4 inputSize;
uniform float strength;
void main(){vec4 src=texture2D(uSampler,vTextureCoord);vec4 halo=vec4(0.0);for(int i=0;i<12;i++){float a=float(i)*0.5235988;vec2 d=vec2(cos(a),sin(a))*inputSize.zw;halo+=texture2D(uSampler,vTextureCoord+d*3.0)*0.045;halo+=texture2D(uSampler,vTextureCoord+d*8.0)*0.025;}gl_FragColor=src+halo*strength*(1.0-src.a);}`;
let fxShaderOK=false;
function validateFXShader(){const gl=app.renderer.gl;if(!gl||!PIXI.Filter)return false;let vs,fs,p;try{vs=gl.createShader(gl.VERTEX_SHADER);fs=gl.createShader(gl.FRAGMENT_SHADER);for(const [shader,source] of [[vs,fxVertex],[fs,fxFragment]]){gl.shaderSource(shader,source);gl.compileShader(shader);if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(shader));}p=gl.createProgram();gl.attachShader(p,vs);gl.attachShader(p,fs);gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(p));return true;}catch(e){console.warn('Forge FX: shader unavailable; using layered glow.',e);return false;}finally{if(p)gl.deleteProgram(p);if(vs)gl.deleteShader(vs);if(fs)gl.deleteShader(fs);}}
fxShaderOK=validateFXShader();
function fxBloom(g,active=true){
 if(!g||g.destroyed)return;
 const quality=active&&fxShaderOK?fxQuality:'Low';if(fxBloomCache.get(g)===quality)return;fxBloomCache.set(g,quality);
 if(quality==='Low'){if(g._forgeGlow)g.filters=(g.filters||[]).filter(f=>f!==g._forgeGlow);return;}
 try{if(!g._forgeGlow){g._forgeGlow=new PIXI.Filter(fxVertex,fxFragment,{strength:1});g._forgeGlow.padding=12;}
 g._forgeGlow.uniforms.strength=quality==='Ultra'?1.8:1.05;g.filters=[...(g.filters||[]).filter(f=>f!==g._forgeGlow),g._forgeGlow];}catch(e){fxShaderOK=false;console.warn('Forge FX: filter disabled.',e);if(g._forgeGlow)g.filters=(g.filters||[]).filter(f=>f!==g._forgeGlow);}
}
function fxSpark(g,x,y,c,a,r=2){g.lineStyle(0).beginFill(c,a*.13).drawCircle(x,y,r*4).endFill().beginFill(c,a*.55).drawCircle(x,y,r*1.7).endFill().beginFill(0xffffff,a).drawCircle(x,y,r*.65).endFill();}
let resonancePreview=0;
let resonanceColor="#83c9ff";
let elementalPreview='Off';
const recallModes=['Default','Divine Ascension','Infernal Departure','Void Passage','Stormstep','Frozen Departure','Gravebound Recall'];
let recallChoice='Default';
const cosmeticModes={masks:["Off", "Celestial Visage", "Void Visage", "Phantom Mask", "Infernal Mask", "Frost Visage", "Storm Visage", "Arcane Mask", "Bloodmoon Mask", "Astral Visage", "Eclipse Mask"],mounts:['Iron Vanguard','Astral Disc','Divine Ascension','Verdant Glider'],familiars:['Off','Blades of the Eternal','Celestial Constellation','Runes of Ascension','Astral Eclipse'],footprints:['Off','Ember Trail','Frost Trail','Nature Trail','Storm Trail','Void Trail','Divine Trail','Astral Trail','Bloodmoon Trail','Arcane Trail','Soulfire Trail'],halos:['Off','Divine Halo','Void Halo'],wings:['Off','Celestial Wings — Simple','Celestial Wings — Moderate','Celestial Wings — Extravagant','Void Wings — Simple','Void Wings — Moderate','Void Wings — Extravagant','Demonic Wings — Simple','Demonic Wings — Moderate','Demonic Wings — Extravagant']};
const cosmeticChoice={masks:"Off",mounts:'Astral Disc',familiars:'Off',footprints:'Off',halos:'Off',wings:'Off'};
const cosmeticRenderers=new Map(), remoteCosmetics=new Map();
function localCosmetics(){return {tier:resonancePreview,color:resonanceColor,elemental:elementalPreview,...cosmeticChoice,recall:recallChoice};}
function createCosmeticRenderer(actor){
let resonancePreview=0,resonanceColor='#83c9ff',elementalPreview='Off',cosmeticChoice={},x=0,y=0,mounted=false;

function resonanceTint(light=0){const n=parseInt(resonanceColor.slice(1),16);return [16,8,0].reduce((out,shift)=>out | (Math.round(((n>>shift)&255)*(1-light)+255*light)<<shift),0);}
const resonanceCopies=[];
let resonanceParticleLayer=null;
let resonanceParticleTexture=null;
const resonanceParticles=[];
function drawResonanceParticles(source,t,active){
 if(!active){if(resonanceParticleLayer)resonanceParticleLayer.visible=false;return;}
 if(!resonanceParticleTexture){const cv=document.createElement('canvas');cv.width=cv.height=64;const ctx=cv.getContext('2d');const g=ctx.createRadialGradient(32,32,0,32,32,32);g.addColorStop(0,'rgba(255,255,255,1)');g.addColorStop(.15,'rgba(255,255,255,.95)');g.addColorStop(.35,'rgba(255,255,255,.35)');g.addColorStop(1,'rgba(255,255,255,0)');ctx.fillStyle=g;ctx.fillRect(0,0,64,64);resonanceParticleTexture=PIXI.Texture.from(cv);}
 if(!resonanceParticleLayer){resonanceParticleLayer=new PIXI.Container();for(let i=0;i<24;i++){const sprite=new PIXI.Sprite(resonanceParticleTexture);sprite.anchor.set(.5);sprite.blendMode=PIXI.BLEND_MODES.ADD;resonanceParticleLayer.addChild(sprite);resonanceParticles.push({sprite,phase:i/24,speed:.22+Math.random()*.18,angle:i*2.399,offset:Math.random(),size:5+Math.random()*7});}}
 if(resonanceParticleLayer.parent!==source.parent)source.parent.addChild(resonanceParticleLayer);
 resonanceParticleLayer.visible=true;resonanceParticleLayer.zIndex=source.zIndex+.01;
 const w=Math.abs(source.width),h=Math.abs(source.height),sec=t/1000;
 for(const q of resonanceParticles){const f=(sec*q.speed+q.phase)%1,a=q.angle+sec*.45;const r=w*(.23+q.offset*.28);q.sprite.position.set(source.x+w*(.5-source.anchor.x)+Math.cos(a)*r,source.y+h*(1-source.anchor.y)-h*(.08+f*.98)+Math.sin(a)*5);q.sprite.width=q.sprite.height=q.size*(.7+.3*Math.sin(Math.PI*f));q.sprite.tint=resonanceTint(q.offset>.75?.85:.25);q.sprite.alpha=Math.sin(Math.PI*f)*(.55+.25*Math.sin(sec*5+q.angle))*source.alpha;}
}

const elementalBack=new PIXI.Container(), elementalFront=new PIXI.Container();
const elementalArcs=new PIXI.Graphics(), lightningRear=new PIXI.Graphics();elementalFront.addChild(elementalArcs);elementalBack.addChild(lightningRear);
const elementalParticles=[];let elementalTexture=null;
function drawElementalPreview(t){
 const s=actor.warden?.sprite, mode=elementalPreview;
 const active=mode!=='Off'&&!halted&&!mounted&&s?.visible&&s.parent&&s.texture?.baseTexture?.valid;
 elementalBack.visible=elementalFront.visible=!!active;if(!active)return;
 const parent=s.parent;
 if(elementalBack.parent!==parent){parent.addChildAt(elementalBack,parent.getChildIndex(s));parent.addChild(elementalFront);}
 elementalBack.zIndex=s.zIndex;elementalFront.zIndex=s.zIndex+.02;
 if(!elementalParticles.length){
 const cv=document.createElement('canvas');cv.width=cv.height=64;const c=cv.getContext('2d'),g=c.createRadialGradient(32,32,0,32,32,32);g.addColorStop(0,'#fff');g.addColorStop(.18,'rgba(255,255,255,.9)');g.addColorStop(.45,'rgba(255,255,255,.25)');g.addColorStop(1,'rgba(255,255,255,0)');c.fillStyle=g;c.fillRect(0,0,64,64);const tex=elementalTexture=PIXI.Texture.from(cv);
 for(let i=0;i<48;i++){const p=new PIXI.Sprite(tex);p.anchor.set(.5);p.blendMode=PIXI.BLEND_MODES.ADD;(i<16?elementalBack:elementalFront).addChild(p);elementalParticles.push(p);}}
 const w=Math.abs(s.width),h=Math.abs(s.height),cx=s.x+w*(.5-s.anchor.x),cy=s.y+h*(1-s.anchor.y),sec=t/1000;
 elementalArcs.clear();lightningRear.clear();

 if(mode.startsWith('Celestial ')){
 const style=mode.slice(10), idx=["Neon", "Dark Fantasy", "Sacred Geometry", "Clockwork", "Spectral", "Crystalline", "Ink & Shadow", "Cosmic", "Gothic Stained Glass", "Ancient Relic"].indexOf(style), low=fxQuality==='Low', n=low?8:16, gold=0xeac36e, ivory=0xfff3d3, tau=Math.PI*2;
 const point=(a,r=1,y=0)=>[cx+Math.cos(a)*w*.65*r,cy+Math.sin(a)*h*.13*r-y*h];
 const poly=(g,pts,fill,alpha,edge=gold)=>{g.lineStyle(1,edge,alpha);g.beginFill(fill,alpha*.65);g.drawPolygon(pts.flat());g.endFill();};
 const ring=(r,c,a,width=1)=>{for(let k=0;k<48;k++){let u=k*tau/48,v=(k+1)*tau/48,g=Math.sin(u)>0?elementalArcs:lightningRear;g.lineStyle(width,c,a*s.alpha).moveTo(...point(u,r)).lineTo(...point(v,r));}};
 for(const p of elementalParticles)p.visible=false;
 const palette=[gold,0x93816a,gold,0x9c713e,ivory,0xe5c68c,0x37313d,0x7899df,0xc59a52,0x9a8059],c=palette[idx]||gold;
 ring(1,c,.65,idx===0?3:1);if(idx!==4&&idx!==6)ring(.79,c,.4);
 for(let i=0;i<n;i++){
 const a=i*tau/n+sec*(idx===3?.45:.28),f=(sec*.38+i/n)%1,fade=Math.sin(Math.PI*f)*s.alpha,g=Math.sin(a)>0?elementalArcs:lightningRear;
 const [px,py]=point(a,.88+.18*Math.sin(sec+i),.12+.68*f),r=Math.max(2,w*.065);
 if(idx===0){fxSpark(g,px,py,gold,fade,r*.6);g.lineStyle(2,gold,fade*.7).moveTo(...point(a-.45,.95,.12+.68*f-.07)).lineTo(px,py);}
 else if(idx===1){g.lineStyle(0).beginFill(0x5d5146,fade*.6).drawCircle(px,py,r*.55).endFill();g.beginFill(0xc3a16b,fade*.65).drawCircle(px,py,r*.2).endFill();}
 else if(idx===2){const pts=Array.from({length:3},(_,k)=>point(a+k*tau/3,.65));g.lineStyle(1,gold,.45*s.alpha).drawPolygon(pts.flat());fxSpark(g,px,py,ivory,fade,r*.35);}
 else if(idx===3){const [gx,gy]=point(a,1.04,.08+.12*(i%2));const pts=Array.from({length:24},(_,k)=>{let b=k*tau/24+sec*(i%2?1:-1),rr=r*(k%4<2?1.35:1);return [gx+Math.cos(b)*rr,gy+Math.sin(b)*rr*.65];});poly(g,pts,0x8b6135,.9,0xe2bc76);g.beginFill(0x30251e,.9).drawCircle(gx,gy,r*.4).endFill();}
 else if(idx===4||idx===6){const col=idx===4?ivory:0x17131d;for(let k=0;k<7;k++){let q=k/7;g.lineStyle(Math.max(1,r*(1-q)),col,fade*(1-q)*.5).moveTo(px+Math.sin(q*5+sec)*r,py+q*h*.17).lineTo(px+Math.sin((q+.14)*5+sec)*r,py+(q+.14)*h*.17);}}
 else if(idx===5){poly(g,[[px,py-r*2],[px+r,py],[px,py+r*1.5],[px-r,py]],0xc6a36b,fade,ivory);poly(g,[[px,py-r*2],[px+r,py],[px,py+r*1.5]],0xffe7ac,fade*.8);}
 else if(idx===7){fxSpark(g,px,py,i%3?0x7899df:gold,fade,r*.35);if(i%2===0)g.lineStyle(1,gold,fade*.4).moveTo(px,py).lineTo(...point(a+.3,.95,.12+.68*((f+.08)%1)));}
 else if(idx===8){const pts=[point(a,.42),point(a-.12,.94),point(a,1.12),point(a+.12,.94)];poly(g,pts,[0xb88a38,0x42618c,0xe9d8ad][i%3],.85,0x342a24);}
 else if(idx===9){poly(g,[[px-r,py-r],[px+r*.8,py-r*.8],[px+r,py+r],[px-r*.7,py+r*.7]],0x8f7859,fade,0xceb78b);g.lineStyle(1,0x443727,fade).moveTo(px-r*.5,py).lineTo(px+r*.5,py).moveTo(px,py-r*.5).lineTo(px,py+r*.5);}
 }
 return;
 }
 const colors={Fire:[0xff4510,0xffbd45],Lightning:[0x397dff,0xe5faff],Void:[0x7722dd,0xe0a1ff],Blizzard:[0x72bfff,0xffffff],Divine:[0xffd36b,0xfff9df]}[mode];
 for(let i=0;i<48;i++){const p=elementalParticles[i],a=i*2.399+sec*(mode==='Blizzard'?2:mode==='Void'?1.4:.7),f=(sec*(.35+(i%7)*.07)+i/48)%1,fade=Math.sin(Math.PI*f);let px,py,size,alpha;
 if(i<16){px=cx+Math.cos(a)*w*.28;py=cy-h*(.2+.65*(i%5)/4);size=w*(.55+.15*Math.sin(a));alpha=.12+.06*Math.sin(a*2);}
 else if(mode==='Fire'){px=cx+Math.cos(a)*w*(.35+.18*f);py=cy-h*f;size=(8+i%7)*(1.5-f);alpha=fade*.85;}
 else if(mode==='Lightning'){const spin=sec*3.1+f*Math.PI*4.4+(i%2)*Math.PI;px=cx+Math.cos(spin)*w*.57;py=cy-h*(.08+.84*f)+Math.sin(spin)*h*.075;size=4+i%5;alpha=fade*(Math.sin(sec*24+i)>0?.9:.08);}
 else if(mode==='Void'){px=cx+Math.cos(a)*w*(.45+.18*Math.sin(f*6.28));py=cy-h*(.5+.48*Math.sin(a));size=7+i%9;alpha=fade*.65;}
 else if(mode==='Divine'){px=cx+Math.cos(a)*w*(.32+.23*f);py=cy-h*(.05+.95*f);size=6+i%8;alpha=fade*.85;}
 else {px=cx+Math.cos(a)*w*.72;py=cy-h*(1-f);size=5+i%6;alpha=fade*.8;}
 p.position.set(px,py);p.width=size;p.height=mode==='Fire'&&i>=16?size*1.8:size;p.tint=colors[i%4===0?1:0];p.alpha=alpha*s.alpha;p.visible=fxQuality!=='Low'||i%2===0;}
 if(mode==='Fire'||mode==='Void'||mode==='Blizzard'){
 for(let j=0;j<(fxQuality==='Low'?2:5);j++){const a=sec*(mode==='Void'?-2:1.7)+j*1.256;for(let k=0;k<18;k++){const f=k/18,b=a-f*1.5,xx=cx+Math.cos(b)*w*(.48+.12*Math.sin(f*5+sec)),yy=cy-h*(.12+.8*f)+Math.sin(b)*h*.09;fxSpark(elementalArcs,xx,yy,colors[0],Math.sin(Math.PI*f)*.38,1.1);}}
 }
 if(mode==='Lightning'){
 // Discrete electrical channels: coherent between discharges, jagged at multiple scales.
 const epoch=Math.floor(t/76),rotation=sec*2.6,quality=fxQuality;
 const rand=(n)=>{const v=Math.sin(n*127.1+epoch*311.7)*43758.5453;return v-Math.floor(v);};
 const bolt=(points,power)=>{
 const layers=quality==='Low'?[[3,0x438aff,.55],[1,0xf0ffff,1]]:[[9,0x245aff,.12],[4.5,0x398bff,.48],[2.3,0x79cfff,.85],[.95,0xffffff,1]];
 for(const [width,color,alpha] of layers)for(let k=1;k<points.length;k++){
 const p=points[k-1],q=points[k],g=p.depth+q.depth>=0?elementalArcs:lightningRear;
 g.lineStyle(width,color,alpha*power*s.alpha).moveTo(p.x,p.y).lineTo(q.x,q.y);
 }};
 for(let j=0;j<2;j++){
 const points=[],n=quality==='Low'?20:32,seed=j*997;
 const power=.52+.48*rand(seed+2);
 for(let k=0;k<=n;k++){
 const f=k/n,a=rotation+j*Math.PI+f*Math.PI*3.1;
 const envelope=Math.sin(Math.PI*f),zig=(rand(seed+k*3+7)-.5)*2;
 const r=w*(.56+zig*.19*envelope);
 points.push({x:cx+Math.cos(a)*r+(rand(seed+k*3+8)-.5)*w*.16*envelope,y:cy-h*(.06+.91*f)+Math.sin(a)*h*.08+(rand(seed+k*3+9)-.5)*h*.12*envelope,depth:Math.sin(a)});
 }
 bolt(points,power);
 const branches=quality==='Low'?2:quality==='Ultra'?7:4;
 for(let k=0;k<branches;k++){
 const idx=2+Math.floor(rand(seed+100+k)* (n-4)),p=points[idx],side=p.x>=cx?1:-1;
 const length=w*(.18+rand(seed+200+k)*.34),rise=h*(rand(seed+300+k)-.5)*.38;
 const fork=[p];
 for(let m=1;m<=5;m++){const f=m/5;fork.push({x:p.x+side*length*f+(rand(seed+400+k*11+m)-.5)*w*.14,y:p.y+rise*f+(rand(seed+500+k*11+m)-.5)*h*.1,depth:p.depth});}
 bolt(fork,power*(.35+.4*rand(seed+600+k)));
 if(quality!=='Low'&&rand(seed+700+k)>.4){const q=fork[3];bolt([q,{x:q.x+side*length*.22,y:q.y-rise*.3-3,depth:q.depth},{x:q.x+side*length*.45,y:q.y-rise*.5+2,depth:q.depth}],power*.35);}
 }
 }
 // Brief detached sparks, not continuous orbital ribbons.
 if(quality!=='Low')for(let k=0;k<6;k++){
 const a=rotation+k*2.399, f=(t/160+k*.37)%1, x=cx+Math.cos(a)*w*(.55+.35*f),y=cy-h*(.15+.72*rand(2000+k));
 const g=Math.sin(a)>=0?elementalArcs:lightningRear;
 g.lineStyle(1,0xc8f5ff,(1-f)*.8*s.alpha).moveTo(x,y).lineTo(x+Math.cos(a)*4,y-3);
 }
 }
 if(mode==='Divine'){
 const pulse=.8+.2*Math.sin(sec*2);
 for(const [width,color,alpha] of [[8,0xffbd40,.13],[3,0xffd36b,.5],[1,0xfff9df,.9]]){
 for(let k=0;k<64;k++){const a=k*Math.PI/32,b=(k+1)*Math.PI/32,g=Math.sin(a)>=0?elementalArcs:lightningRear;g.lineStyle(width,color,alpha*pulse*s.alpha);g.moveTo(cx+Math.cos(a)*w*.58,cy+Math.sin(a)*h*.12).lineTo(cx+Math.cos(b)*w*.58,cy+Math.sin(b)*h*.12);}}
 for(let i=0;i<8;i++){const a=sec*.8+i*Math.PI/4,g=Math.sin(a)>=0?elementalArcs:lightningRear;g.lineStyle(2,0xfff9df,.8*pulse*s.alpha);g.drawCircle(cx+Math.cos(a)*w*.58,cy+Math.sin(a)*h*.12,2);}
 for(let i=0;i<12;i++){const f=(sec*.3+i/12)%1,a=i*2.399+sec*.4,x=cx+Math.cos(a)*w*.54,y=cy-h*f,r=(2+i%3)*Math.sin(Math.PI*f);elementalArcs.lineStyle(1,0xfff9df,Math.sin(Math.PI*f)*s.alpha);elementalArcs.moveTo(x-r,y).lineTo(x+r,y).moveTo(x,y-r*1.6).lineTo(x,y+r*1.6);}
 for(let i=0;i<5;i++){const a=(i-2)*.22+Math.sin(sec*.5)*.12;lightningRear.lineStyle(3,0xffd36b,.12*pulse*s.alpha);lightningRear.moveTo(cx,cy-h*.25).lineTo(cx+Math.sin(a)*h,cy-h*1.05);}
 }
 if(mode==='Void'){elementalArcs.lineStyle(0);for(let i=0;i<9;i++){const a=sec*1.4+i*2.399;const px=cx+Math.cos(a)*w*.49,py=cy-h*(.5+.43*Math.sin(a));elementalArcs.beginFill(0x170925,.75).drawCircle(px,py,2+i%3).endFill();}}
 if(mode==='Blizzard'){for(let i=0;i<12;i++){const a=sec*2+i*2.399,px=cx+Math.cos(a)*w*.7,py=cy-h*(1-(sec*.45+i/12)%1);elementalArcs.lineStyle(1,0xe4faff,.75);for(let k=0;k<3;k++){const b=a+k*Math.PI/3;elementalArcs.moveTo(px-Math.cos(b)*3,py-Math.sin(b)*3).lineTo(px+Math.cos(b)*3,py+Math.sin(b)*3);}}}
}



const maskGraphics=new PIXI.Graphics();
const trailGraphics=new PIXI.Graphics(),wingGraphics=new PIXI.Graphics(),wingFront=new PIXI.Graphics(),haloGraphics=new PIXI.Graphics();
world.addChildAt(trailGraphics,world.getChildIndex(entities));
const cosmeticSteps=[];let lastCosmeticStep=null,stepSide=1;
const familiarRear=new PIXI.Graphics(),familiarFront=new PIXI.Graphics();
function drawFamiliars(s,cx,cy,w,h,sec){
 const mode=cosmeticChoice.familiars;if(mode==='Off')return;
 const parent=s.parent;if(familiarRear.parent!==parent){parent.addChildAt(familiarRear,parent.getChildIndex(s));parent.addChild(familiarFront);}
 familiarRear.zIndex=s.zIndex;familiarFront.zIndex=s.zIndex+.06;
 const n=mode==='Celestial Constellation'?7:mode==='Runes of Ascension'?4:3;
 const pts=[];
 for(let i=0;i<n;i++){
 const a=sec*.9+i*Math.PI*2/n,px=cx+Math.cos(a)*w*.95,py=cy-h*.52+Math.sin(a)*h*.24,g=Math.sin(a)>0?familiarFront:familiarRear;
 pts.push({x:px,y:py});
 const c=mode==='Blades of the Eternal'?0x79dfff:mode==='Runes of Ascension'?0xa77aff:0xffcf72,core=0xfff9e9;
 for(let k=8;k>0;k--){const b=a-k*.055;g.lineStyle(0);g.beginFill(c,.035*(9-k)).drawCircle(cx+Math.cos(b)*w*.95,cy-h*.52+Math.sin(b)*h*.24,2+k*.3).endFill();}
 g.lineStyle(0);g.beginFill(c,.12).drawCircle(px,py,12).endFill();
 if(mode==='Blades of the Eternal'){
 const ang=a*.3+Math.sin(sec+i)*.35,L=h*.30, X=(u,v)=>px+u*Math.cos(ang)-v*Math.sin(ang),Y=(u,v)=>py+u*Math.sin(ang)+v*Math.cos(ang);
 g.lineStyle(1.5,c,.95).beginFill(core,.8).moveTo(X(0,-L),Y(0,-L)).lineTo(X(4,3),Y(4,3)).lineTo(X(-4,3),Y(-4,3)).closePath().endFill();g.lineStyle(3,c,.95).moveTo(X(-8,4),Y(-8,4)).lineTo(X(8,4),Y(8,4)).moveTo(X(0,4),Y(0,4)).lineTo(X(0,11),Y(0,11));
 }else if(mode==='Runes of Ascension'){
 g.lineStyle(2,c,.9).beginFill(0x251344,.8).moveTo(px,py-10).lineTo(px+7,py-3).lineTo(px+5,py+9).lineTo(px-5,py+9).lineTo(px-7,py-3).closePath().endFill();g.lineStyle(1.5,core,.95).moveTo(px-3,py+4).lineTo(px,py-5).lineTo(px+3,py+4).moveTo(px-4,py).lineTo(px+4,py);
 }else{const r=3+2*Math.sin(sec*3+i);g.lineStyle(1.5,core,.95).moveTo(px-r,py).lineTo(px+r,py).moveTo(px,py-r*1.7).lineTo(px,py+r*1.7);g.beginFill(core,.9).drawCircle(px,py,2).endFill();}
 }
 if(mode==='Celestial Constellation'){familiarRear.lineStyle(1,0xffdf99,.45);for(let i=0;i<pts.length;i++){const a=pts[i],b=pts[(i+2)%pts.length];familiarRear.moveTo(a.x,a.y).lineTo(b.x,b.y);}}
 if(mode==='Astral Eclipse'){const g=familiarFront,px=cx+Math.cos(sec*.45)*w*.85,py=cy-h*.85+Math.sin(sec*.45)*h*.12,r=Math.max(7,w*.19);for(let k=5;k>0;k--)g.lineStyle(k*3,0xffae36,.09).drawCircle(px,py,r+k);g.lineStyle(2,0xffe3a1,.95).beginFill(0x100b20,.98).drawCircle(px,py,r).endFill();}
}
function drawForgeFootprint(g,p,t){
 const u=Math.min(1,Math.max(0,(t-p.t)/1800)),f=(1-u)**1.4, q=fxQuality==='Low'?0:fxQuality==='Ultra'?2:1;
 const colors={'Ember Trail':0xff6725,'Frost Trail':0x80eaff,'Nature Trail':0x71ef75,'Storm Trail':0x439cff,'Void Trail':0xb54aff,'Divine Trail':0xffd46b,'Astral Trail':0x849aff,'Bloodmoon Trail':0xff3159,'Arcane Trail':0xc77aff,'Soulfire Trail':0x29ffd3};
 const c=colors[p.mode]||0xffffff,rand=i=>{const v=Math.sin(p.seed+i*127.1)*43758.5453;return v-Math.floor(v);};
 const P=(r,a,z=0)=>[p.x+Math.cos(a)*r,p.y+Math.sin(a)*r*.55-z];
 const line=(pts,col=c,w=1,alpha=f)=>{g.lineStyle(w,col,alpha);g.moveTo(...pts[0]);for(const v of pts.slice(1))g.lineTo(...v);};
 const glow=(pts)=>{if(q)line(pts,c,5,.12*f);line(pts,c,2,.8*f);line(pts,0xffffff,.7,.8*f);};
 const ring=(r,a=0,span=Math.PI*2)=>Array.from({length:17},(_,i)=>P(r,a+span*i/16));
 g.lineStyle(0).beginFill(c,.12*f).drawEllipse(p.x,p.y,11+u*3,6+u*2).endFill();
 switch(p.mode){
 case 'Ember Trail':case 'Soulfire Trail':{
 for(let i=0;i<3+q;i++){const a=rand(i)*6.28,r=rand(i+8)*6,[x,y]=P(r,a),h=(6+rand(i+19)*9)*(1-u*.6),bend=Math.sin(t*.009+i+p.seed)*2;g.lineStyle(1,c,.8*f).beginFill(c,.38*f).moveTo(x-3,y).quadraticCurveTo(x-5,y-h*.5,x+bend,y-h).quadraticCurveTo(x+5,y-h*.4,x+3,y).closePath().endFill();glow([[x,y],[x+bend*.5,y-h*.55],[x+bend,y-h]]);}break;}
 case 'Frost Trail':for(let i=0;i<5;i++){const a=i*6.28/5+p.seed,r=5+rand(i)*5,base=P(r*.45,a),tip=P(r+u*3,a,4+rand(i+7)*7);g.lineStyle(1,c,.9*f).beginFill(c,.32*f).drawPolygon([base,P(r*.7,a+.35),tip,P(r*.7,a-.35)].flat()).endFill();glow([base,tip]);}break;
 case 'Nature Trail':for(let i=0;i<5;i++){const a=p.seed+i*6.28/5;glow([P(2,a),P(6,a+.35),P(10,a)]);line([P(6,a+.35),P(8,a+.8)],c,1);}break;
 case 'Storm Trail':for(let i=0;i<3+q;i++){const a=p.seed+i*2.1+Math.floor(u*9)*.4;glow([P(0,a),P(3,a+.4),P(6,a-.3),P(11,a+.15)]);line([P(6,a-.3),P(9,a-.8)],c,1);}break;
 case 'Void Trail':g.lineStyle(1,c,.8*f).beginFill(0x10051e,.85*f).drawEllipse(p.x,p.y,7+u*2,3.8).endFill();glow(ring(10,p.seed+u*3,4.5));glow([P(8,p.a),P(2,p.a+.7),P(3,p.a+3),P(8,p.a+3.2)]);break;
 case 'Divine Trail':glow(ring(9));line(ring(6),c,1);for(let i=0;i<4;i++)glow([P(3,i*Math.PI/2),P(10,i*Math.PI/2)]);break;
 case 'Astral Trail':{const pts=Array.from({length:5},(_,i)=>P(4+rand(i)*7,p.seed+i*2.4));line(pts,c,1,.7*f);for(const [x,y] of pts)fxSpark(g,x,y,c,f,1.2);break;}
 case 'Bloodmoon Trail':glow(ring(10,p.a-1.8,3.6));line(ring(6,p.a-1.6,3.2),c,2);break;
 case 'Arcane Trail':glow(ring(10,p.seed+u*2));for(let i=0;i<6;i++){const a=i*Math.PI/3+p.seed+u*2;line([P(6,a-.2),P(9,a),P(6,a+.2)],c,1.5);}break;
 }
 for(let i=0;i<2+q*2;i++){const [x,y]=P(4+rand(i+31)*9,p.seed+i*2.4,u*(5+rand(i+41)*12));fxSpark(g,x,y,c,f*.65, .8+rand(i+51)*.6);}
}
function drawCosmeticPreview(t){
 const s=actor.warden?.sprite,active=!halted&&!mounted&&s?.visible&&s.parent&&s.texture?.baseTexture?.valid;
 maskGraphics.clear();trailGraphics.clear();wingGraphics.clear();wingFront.clear();haloGraphics.clear();familiarRear.clear();familiarFront.clear();
 if(!active){cosmeticSteps.length=0;lastCosmeticStep=null;return;}
 const parent=s.parent;if(wingGraphics.parent!==parent){parent.addChildAt(wingGraphics,parent.getChildIndex(s));parent.addChild(haloGraphics);}
 if(wingFront.parent!==parent)parent.addChild(wingFront);
 const facing=actor.warden?.dir||'south',angle=({east:0,se:Math.PI/4,south:Math.PI/2,sw:3*Math.PI/4,west:Math.PI,nw:5*Math.PI/4,north:3*Math.PI/2,ne:7*Math.PI/4})[facing]??Math.PI/2;
 const fx=Math.cos(angle),fy=Math.sin(angle);
 wingGraphics.zIndex=s.zIndex-.02;wingFront.zIndex=s.zIndex+.02;haloGraphics.zIndex=s.zIndex+.04;
 // Keep ordering correct even when the actor container does not sort children.
 parent.setChildIndex(wingGraphics,parent.getChildIndex(s));
 if(parent.getChildIndex(wingGraphics)>parent.getChildIndex(s))parent.setChildIndex(wingGraphics,parent.getChildIndex(s));
 parent.setChildIndex(wingFront,Math.min(parent.children.length-1,parent.getChildIndex(s)+1));
 if(parent.getChildIndex(wingFront)<parent.getChildIndex(s))parent.setChildIndex(wingFront,parent.getChildIndex(s));
 const w=Math.abs(s.width),h=Math.abs(s.height),cx=s.x+w*(.5-s.anchor.x),cy=s.y+h*(1-s.anchor.y),sec=t/1000;
 drawFamiliars(s,cx,cy,w,h,sec);
 const mask=cosmeticChoice.masks;
 if(mask&&mask!=='Off'&&facing!=='north'&&facing!=='ne'&&facing!=='nw'){
 const g=maskGraphics;if(g.parent!==parent)parent.addChild(g);g.zIndex=s.zIndex+.05;parent.setChildIndex(g,Math.min(parent.children.length-1,parent.getChildIndex(s)+1));
 const palette={'Celestial Visage':[0xffc65a,0xfff8db],'Void Visage':[0xa34cff,0xe9c5ff],'Phantom Mask':[0x29e7c9,0xd5fff5],'Infernal Mask':[0xff431c,0xffe0a0],'Frost Visage':[0x5acaff,0xeaffff],'Storm Visage':[0x218fff,0xffffff],'Arcane Mask':[0xb675ff,0xffe4ff],'Bloodmoon Mask':[0xe91e54,0xffc0cc],'Astral Visage':[0x657cff,0xe1e8ff],'Eclipse Mask':[0x9aa9ce,0xffffff]};
 const [c,core]=palette[mask]||palette['Celestial Visage'];const side=Math.abs(fx),mx=cx+fx*w*.105,my=cy-h*.81,rx=Math.max(3,h*.095)*(1-side*.55),ry=h*.09,pulse=.8+.2*Math.sin(sec*5);
 const P=(a,b)=>[mx+a*rx,my+b*ry];
 const stroke=(pts,alpha=1)=>{for(const [width,col,op] of [[4,c,.15],[2,c,.65],[.8,core,.95]]){g.lineStyle(width,col,op*alpha*pulse);g.moveTo(...P(...pts[0]));for(const q of pts.slice(1))g.lineTo(...P(...q));}};
 const outline=mask==='Phantom Mask'?[[-1,-.55],[-.65,-1],[.65,-1],[1,-.55],[.8,.35],[.45,.45],[.4,1],[-.4,1],[-.45,.45],[-.8,.35],[-1,-.55]]:[[-1,-.7],[0,-1],[1,-.7],[.85,.25],[0,1],[-.85,.25],[-1,-.7]];
 if(mask!=='Arcane Mask'&&mask!=='Storm Visage'){g.lineStyle(0);g.beginFill(mask==='Eclipse Mask'?0x080a15:c,.24);g.drawPolygon(outline.flatMap(q=>P(...q)));g.endFill();stroke(outline);}
 for(const k of [-1,1]){if(side>.9&&k*fx<0)continue;stroke([[k*.15,-.25],[k*.72,-.38],[k*.55,.02],[k*.15,-.25]]);if(mask==='Infernal Mask')stroke([[k*.7,-.6],[k*1.2,-1.2],[k*.95,-1.8]]);if(mask==='Frost Visage')stroke([[k*.25,.65],[k*.95,.05],[k*1.25,-1],[k*.4,-.65]]);if(mask==='Void Visage'||mask==='Storm Visage')stroke([[k*.2,-.9],[k*.55,-.55],[k*.3,-.1],[k*.85,.2],[k*.55,.85]]);if(mask==='Celestial Visage'||mask==='Bloodmoon Mask')stroke([[k*.1,-.85],[k*.55,-.65],[k*.95,-.95]]);}
 if(mask==='Phantom Mask')for(let i=-1;i<=1;i++)stroke([[i*.22,.5],[i*.22,.9]],.8);
 if(mask==='Arcane Mask')for(let i=0;i<6;i++){const a=sec*.8+i*Math.PI/3;const u=Math.cos(a)*1.3,v=Math.sin(a)*1.25;stroke([[u-.15,v],[u,v-.2],[u+.15,v],[u,v+.2],[u-.15,v]]);}
 if(mask==='Astral Visage'||mask==='Infernal Mask'||mask==='Storm Visage')for(let i=0;i<(fxQuality==='Low'?3:7);i++){const f=(sec*.8+i/7)%1;const q=P(Math.sin(i*2.4)*(.6+f),-f*1.6);g.lineStyle(0);g.beginFill(core,(1-f)*.8);g.drawCircle(q[0],q[1],.65);g.endFill();}
 }

 const mode=cosmeticChoice.footprints;
 if(mode==='Off'){cosmeticSteps.length=0;lastCosmeticStep=null;}else{
 if(!lastCosmeticStep)lastCosmeticStep={x,y};
 const dx=x-lastCosmeticStep.x,dy=y-lastCosmeticStep.y,d=Math.hypot(dx,dy),spacing=16;
 if(d>150){lastCosmeticStep={x,y};}else if(d>=spacing){const n=Math.floor(d/spacing),ux=dx/d,uy=dy/d;for(let i=1;i<=n;i++){stepSide*=-1;cosmeticSteps.push({x:lastCosmeticStep.x+ux*i*spacing-uy*4*stepSide,y:lastCosmeticStep.y+uy*i*spacing+ux*4*stepSide,t,mode,a:Math.atan2(dy,dx),seed:Math.random()*1000});}lastCosmeticStep={x:lastCosmeticStep.x+ux*n*spacing,y:lastCosmeticStep.y+uy*n*spacing};}
 const cap=fxQuality==='Low'?12:fxQuality==='Ultra'?32:22;
 while(cosmeticSteps.length&&(t-cosmeticSteps[0].t>1800||cosmeticSteps.length>cap))cosmeticSteps.shift();
 for(const p of cosmeticSteps){if(Math.hypot(p.x-local.x,p.y-local.y)>900)continue;drawForgeFootprint(trailGraphics,p,t);}
 }

 const halo=cosmeticChoice.halos;if(halo!=='Off'){const c=halo==='Divine Halo'?0xffce65:0xa45cff,core=halo==='Divine Halo'?0xfff9df:0xe6baff,hy=cy-h*1.04,rx=w*.37,ry=h*.055,g=haloGraphics;
 for(const [lw,col,a] of [[8,c,.12],[4,c,.4],[1.5,core,.95]])g.lineStyle(lw,col,a).drawEllipse(cx,hy,rx,ry);
 for(let i=0;i<6;i++){const a=sec*1.4+i*Math.PI/3,px=cx+Math.cos(a)*rx,py=hy+Math.sin(a)*ry,r=2+Math.sin(sec*3+i);g.lineStyle(1,core,.9).moveTo(px-r,py).lineTo(px+r,py).moveTo(px,py-r*1.5).lineTo(px,py+r*1.5);}}
 const wings=cosmeticChoice.wings;
 if(wings!=='Off' && cosmeticModes.wings.includes(wings)){
 const family=wings.split(' ')[0],tier=wings.endsWith('Extravagant')?2:wings.endsWith('Moderate')?1:0;
 const celestial=family==='Celestial',voidWing=family==='Void';
 const [dark,c,core]=celestial?[0x695139,0xb99a58,0xffedc6]:voidWing?[0x14121e,0x67508b,0xc8a9e8]:[0x24191b,0x8e302c,0xf6a45c];
 const scale=[.65,1,1.10][tier],by=cy-h*.65;
 for(const side of [-1,1]){
 const g=(fy<-.8||side*fx>.15)?wingFront:wingGraphics;
 const beat=Math.sin(sec*(celestial?2.1:1.7));
 const X=u=>cx-fx*w*.20+w*u*scale*(-side*fy*(.94+.10*beat)-fx*.72);
 const Y=v=>by-fy*h*.075+h*scale*(v+.035*beat)+w*(side*fx*.30-fy*.10)*(.15+Math.abs(v)*.15);
 const path=pts=>{g.moveTo(X(...pts[0]),Y(pts[0][1]));for(const [u,v] of pts.slice(1))g.lineTo(X(u),Y(v));};
 const poly=(pts,col,alpha=1,edge=c,lw=1)=>{g.lineStyle(lw,edge,alpha);g.beginFill(col,alpha);path(pts);g.closePath();g.endFill();};
 const line=(pts,col=core,alpha=.8,lw=1)=>{g.lineStyle(lw,col,alpha);path(pts);};
 const dot=(u,v,r,col=core,alpha=1)=>{g.lineStyle(0);g.beginFill(col,alpha).drawCircle(X(u),Y(v),r).endFill();};
 if(celestial){
 const pairs=tier===2?3:1;
 for(let pair=pairs-1;pair>=0;pair--){const ps=pair===0?1:pair===1?.78:.57,shift=pair===0?0:pair===1?.47:-.43;
 for(let row=0;row<(tier===0?1:pair===0?3:2);row++){const n=tier===0?7:[11,9,7][row];for(let i=0;i<n;i++){
 const f=i/(n-1),sx=(.10+row*.12+f*.18)*ps,sy=(.08-row*.09+f*.13)*ps+shift*.25,ex=(1.82-row*.37)*(1-.54*f)*ps,ey=(-.83+f*1.43+row*.05)*ps+shift,dx=ex-sx,dy=ey-sy,ww=(row===0?.14:.10)*ps;
 g.lineStyle(tier?1.4:.8,c,.85);g.beginFill(row===0?0x9d8055:row===1?0xd8cbb0:0xf4ead4,.9);g.moveTo(X(sx),Y(sy));g.bezierCurveTo(X(sx+dx*.22),Y(sy+dy*.24-ww),X(ex-dx*.25),Y(ey-ww*1.4),X(ex),Y(ey));g.bezierCurveTo(X(ex-dx*.18),Y(ey+ww),X(sx+dx*.28),Y(sy+dy*.35+ww),X(sx),Y(sy));g.closePath();g.endFill();line([[sx,sy],[sx+dx*.58,sy+dy*.58-ww*.2],[ex,ey]],0x8e754c,.65,tier?1.3:.7);
 if(tier>0){line([[sx,sy],[sx+dx*.32,sy+dy*.32-ww*.65],[sx+dx*.65,sy+dy*.65-ww*.4]],core,.65,1);if(tier===2&&i%2===0)poly([[sx,sy],[sx+dx*.28,sy+dy*.28-ww],[sx+dx*.48,sy+dy*.48],[sx+dx*.28,sy+dy*.28+ww]],0x76603b,1,0xd7b66b,.8);} if(tier>0)for(let k=1;k<4;k++){const q=k/5,u=sx+dx*q,v=sy+dy*q;line([[u-.04,v-ww*.5],[u,v],[u+.07,v+ww*.45]],0xb49a72,.55,.7);}
 }}}
 }else if(voidWing){
 const n=[4,7,10][tier];for(let i=0;i<n;i++){const f=i/(n-1),sx=.12+f*.12,sy=.12+f*.08,ex=1.8-f*.85,ey=-.88+f*1.48,dx=ex-sx,dy=ey-sy;
 const mid=[sx+dx*.62,sy+dy*.62],tip=[ex,ey],root=[sx,sy],ww=tier===0?.13:.095;
 poly([root,[mid[0]-.08,mid[1]-ww],tip,[mid[0]+.08,mid[1]+ww]],dark,.94,c,tier===0?1:1.2);poly([root,[mid[0]-.08,mid[1]-ww],tip,mid],0x393044,.9,0x51445f,.6);line([root,mid,tip],0x8b759e,.65,tier?1.4:1);if(tier>0){line([mid,[mid[0]+.13,mid[1]-.09],tip],core,.65);poly([[ex+.07,ey],[ex+.17,ey-.07],[ex+.25,ey+.02],[ex+.14,ey+.07]],dark,.8,c);}
 if(tier===2){const bend=Math.sin(sec*2+i)*.08;line([[.2,.12],[mid[0],mid[1]+.24],[ex+.18,ey+.28+bend]],c,.5,3);}
 }
 if(tier===2){const u=.83,v=-.23;for(let k=0;k<3;k++){g.lineStyle(2,c,.55-k*.12).drawEllipse(X(u),Y(v),8+k*5,12+k*5);}for(let k=0;k<6;k++){const a=sec+k*Math.PI/3;dot(u+Math.cos(a)*.24,v+Math.sin(a)*.25,2,core,.8);}}
 }else{
 const n=[3,5,7][tier],root=[.10,.12],elbow=[.55,-.48],wrist=[.94,-.73];
 for(let i=0;i<n;i++){const f=i/(n-1),tip=[1.78-f*.98,-.93+f*1.53],notch=[tip[0]-.25,tip[1]+.10];
 g.lineStyle(tier?1.6:1,c,.8);g.beginFill(i%2?0x421e23:0x54282c,.94);g.moveTo(X(root[0]),Y(root[1]));g.quadraticCurveTo(X(wrist[0]),Y(wrist[1]),X(tip[0]),Y(tip[1]));g.quadraticCurveTo(X(notch[0]-.16),Y(notch[1]-.18),X(notch[0]),Y(notch[1]));g.lineTo(X(root[0]),Y(root[1]));g.endFill();line([root,elbow,tip],0x17151a,1,tier?6:4);line([root,elbow,tip],0x73504a,.9,tier?2:1);if(tier>0)line([[root[0]+.05,root[1]],[elbow[0]+.06,elbow[1]+.04],[tip[0]-.08,tip[1]+.08]],c,.65,1);
 if(tier>0){line([elbow,[tip[0]*.79,tip[1]*.7],[tip[0]*.91,tip[1]*.86]],core,.65);poly([tip,[tip[0]-.13,tip[1]+.14],[tip[0]-.05,tip[1]-.12]],0x392027,1,c);}
 if(tier===2){poly([root,[elbow[0]-.12,elbow[1]-.1],wrist,[elbow[0]+.15,elbow[1]+.12]],0x321b20,1,0x8b3527,2);line([elbow,[.72,-.35],wrist],core,.8,1.5);line([root,[tip[0]*.68,tip[1]+.28],[tip[0]*.85,tip[1]+.35]],c,.55,2);}
 }
 }
 const count=[2,6,12][tier];for(let i=0;i<count;i++){const f=(sec*(celestial?.32:voidWing?.45:.7)+i/count)%1,u=.25+f*1.4,v=-.45+Math.sin(i*2.399)*.32+(celestial?f*.5:-f*.35),a=Math.sin(f*Math.PI);dot(u,v,1+i%3*.4,core,a*.8);if(tier===2){dot(u,v,3,c,a*.08);if(i%4===0){line([[u-.05,v],[u+.05,v]],core,a);line([[u,v-.06],[u,v+.06]],core,a);}}}
 }
 }


}

function drawResonancePreview(t){
 const source=actor.warden?.sprite;
 const active=resonancePreview>0&&!halted&&!mounted&&source?.visible&&source.texture?.baseTexture?.valid&&source.parent;
 if(!active){for(const copy of resonanceCopies)copy.visible=false;drawResonanceParticles(null,t,false);return;}
 const parent=source.parent, radiant=resonancePreview===10;
 const pulse=.88+.12*Math.sin(t*Math.PI/1500);
 // Additive, densely sampled silhouette layers create bloom instead of a hard outline.
 // Four times the original per-layer alpha budget, distributed across soft layers.
 const layers=radiant?[[2, .48, .75],[4,.32,.42],[7,.22,.18],[11,.13,0],[16,.07,0]]:[[2,.29,.7],[4,.16,.35],[7,.10,0],[10,.05,0]];
 const count=layers.length*16;
 for(let i=0;i<count;i++){
  let copy=resonanceCopies[i];
  if(!copy){copy=new PIXI.Sprite(source.texture);copy.blendMode=PIXI.BLEND_MODES.ADD;resonanceCopies[i]=copy;}
  if(copy.parent!==parent)parent.addChildAt(copy,parent.getChildIndex(source));
  copy.texture=source.texture;copy.anchor.copyFrom(source.anchor);copy.scale.copyFrom(source.scale);copy.rotation=source.rotation;copy.skew.copyFrom(source.skew);copy.pivot.copyFrom(source.pivot);
  const ring=Math.floor(i/16),[radius,alpha,light]=layers[ring],angle=(i%16)*Math.PI/8+ring*Math.PI/16;
  copy.position.set(source.x+Math.cos(angle)*radius*1.5*pulse,source.y+Math.sin(angle)*radius*1.5*pulse);
  copy.tint=resonanceTint(light);copy.alpha=Math.min(1,alpha*pulse*source.alpha);
  copy.zIndex=source.zIndex;copy.visible=true;copy.renderable=true;
 }
 for(let i=count;i<resonanceCopies.length;i++)resonanceCopies[i].visible=false;
 drawResonanceParticles(source,t,radiant);
}

return {draw(t,config,px,py,onMount){
 if(cosmeticChoice.footprints!==config.footprints){cosmeticSteps.length=0;lastCosmeticStep=null;}
 resonancePreview=config.tier;resonanceColor=config.color;elementalPreview=config.elemental;cosmeticChoice=config;x=px;y=py;mounted=onMount;
 drawResonancePreview(t);drawElementalPreview(t);drawCosmeticPreview(t);
 const near=actor===local||Math.hypot(px-local.x,py-local.y)<450;
 fxBloom(elementalArcs,near&&['Celestial Neon','Celestial Sacred Geometry','Celestial Cosmic'].includes(elementalPreview));fxBloom(lightningRear,near&&['Celestial Neon','Celestial Sacred Geometry','Celestial Cosmic'].includes(elementalPreview));fxBloom(wingGraphics,false);fxBloom(wingFront,false);fxBloom(maskGraphics,near&&!!config.masks&&config.masks!=="Off"&&maskGraphics.geometry.graphicsData.length>0);fxBloom(haloGraphics,near&&config.halos!=='Off');fxBloom(familiarFront,near&&config.familiars!=='Off');fxBloom(familiarRear,near&&config.familiars!=='Off');fxBloom(resonanceParticleLayer,near&&config.tier===10);fxBloom(actor.personalDisc,near&&actor.personalDisc?.visible);
},destroy(){for(const g of [maskGraphics,trailGraphics,wingGraphics,wingFront,haloGraphics,familiarRear,familiarFront,elementalBack,elementalFront,resonanceParticleLayer,...resonanceCopies])if(g&&!g.destroyed)g.destroy({children:true});if(resonanceParticleTexture)resonanceParticleTexture.destroy(true);if(elementalTexture)elementalTexture.destroy(true);}};
}
const emptyCosmetics={masks:"Off",tier:0,color:'#83c9ff',elemental:'Off',footprints:'Off',halos:'Off',wings:'Off',familiars:'Off'};
function renderCosmetics(actor,t,config,px,py,mounted){let r=cosmeticRenderers.get(actor);if(!r){if(!config||!Object.keys(emptyCosmetics).some(k=>k!=='color'&&config[k]!==emptyCosmetics[k]))return;r=createCosmeticRenderer(actor);cosmeticRenderers.set(actor,r);}r.draw(t,config||emptyCosmetics,px,py,mounted);}
function removeCosmetics(actor){cosmeticRenderers.get(actor)?.destroy();cosmeticRenderers.delete(actor);}

for(const h of havens){for(const q of h.structures){const g=new PIXI.Container();g.position.set(q.x,q.y);g.zIndex=q.y;const t=PIXI.Texture.from('/world-v3/assets/'+q.asset+'.png');const sprite=new PIXI.Sprite(t);sprite.anchor.set(.5,1);const size=()=>{sprite.width=q.width||115;sprite.height=sprite.width*t.height/Math.max(1,t.width);};if(t.baseTexture.valid)size();else t.baseTexture.once('loaded',size);g.addChild(sprite);if(q.name){const label=new PIXI.Text(q.name,{fontFamily:'Georgia',fontSize:13,fill:0xffe8bb,stroke:0x30251b,strokeThickness:3});label.anchor.set(.5,1);label.y=-125;g.addChild(label);}entities.addChild(g);}}
for(const l of landmarks){if(havens.some(h=>h.name===l.name))continue;const s=scenery({x:l.p[0],y:l.p[1],type:'town-entrance'});entities.addChild(s);const t=new PIXI.Text(l.name,{fontFamily:'Georgia',fontSize:16,fill:0xeee0bd});t.anchor.set(.5,1);t.position.set(l.p[0],l.p[1]-150);t.zIndex=l.p[1];entities.addChild(t);}
function bounds(ox,oy,pad){return [Math.floor(ox/TILE)-pad,Math.floor((ox+vw)/TILE)+pad,Math.floor(oy/TILE)-pad,Math.floor((oy+vh)/TILE)+pad]}
function within(key,b){const [i,j]=key.split(',').map(Number);return i>=b[0]&&i<=b[1]&&j>=b[2]&&j<=b[3];}
async function fetchChunk(key){inflight.add(key);try{const url='/world-v3/compiled/'+manifest.version+'/'+key;const r=await fetch(url+'.json');if(!r.ok)throw Error('chunk '+r.status);const d=await r.json();const im=d.terrain?await imageAt(url+'.webp').catch(e=>{console.warn('Terrain image failed:',url,e);return null;}):null;const grassPages=d.grass||[];ready.push({key,objects:d.objects,im,grassPages});}catch(e){failed.set(key,performance.now());console.warn(e);inflight.delete(key);}}
function stream(ox,oy,t){if(!manifest)return;const keep=bounds(ox,oy,4),want=bounds(ox,oy,2);if(t-lastStream>150){lastStream=t;const candidates=[];for(let i=want[0];i<=want[1];i++)for(let j=want[2];j<=want[3];j++){const key=i+','+j;if(known.has(key)&&!chunks.has(key)&&!inflight.has(key)&&t-(failed.get(key)??-10000)>3000)candidates.push({key,d:Math.hypot(i+.5-x/TILE,j+.5-y/TILE)});}candidates.sort((a,b)=>a.d-b.d);for(const q of candidates){if(inflight.size>=4)break;fetchChunk(q.key);}for(const [key,c] of chunks)if(!within(key,keep)){for(const s of c.sprites){if(s.resourceId)permanentResources.delete(s.resourceId);s.destroy();}if(c.terrain)c.terrain.destroy({texture:true,baseTexture:true});for(const s of c.grassSprites||[])s.destroy({texture:true,baseTexture:false});for(const t of c.grassTextures||[])t.destroy(true);chunks.delete(key);}}
// At most one terrain upload and 24 scenery allocations per frame.
const q=ready[0];if(q){if(!within(q.key,keep)){ready.shift();inflight.delete(q.key);return;}let c=chunks.get(q.key);if(!c){c={sprites:[],terrain:null,grassSprites:[],grassTextures:[],mini:miniScenery(q.key,q.objects)};chunks.set(q.key,c);if(q.im){const tex=PIXI.Texture.from(q.im);app.renderer.texture.bind(tex.baseTexture);const s=new PIXI.Sprite(tex),[i,j]=q.key.split(',').map(Number);s.position.set(i*TILE,j*TILE);ground.addChild(s);c.terrain=s;}c.grassPages=q.grassPages||[];c.grassGeneration=0;q.index=0;}for(let n=0;n<24&&q.index<q.objects.length;n++,q.index++){const s=scenery(q.objects[q.index]);entities.addChild(s);c.sprites.push(s);const p=q.objects[q.index];if(Object.prototype.hasOwnProperty.call(resourceRegistry,p.type)){s.resourceId=`${p.type}:${p.x}:${p.y}`;s.resourceType=p.type;s.objectScale=p.scale||1;permanentResources.set(s.resourceId,s);applyResourceState(s);}}if(q.index>=q.objects.length){ready.shift();inflight.delete(q.key);}}}
// Grass atlases are loaded only near the viewport, independent of terrain prefetch.
let grassLoading=0;
function releaseGrass(c){c.grassGeneration=(c.grassGeneration||0)+1;for(const s of c.grassSprites||[])s.destroy({texture:true,baseTexture:false});for(const t of c.grassTextures||[])t.destroy(true);c.grassSprites=[];c.grassTextures=[];c.grassReady=null;c.grassPending=false;}
function streamGrass(ox,oy,t){let budget=32;const want=[Math.floor((ox-112)/TILE),Math.floor((ox+vw+112)/TILE),Math.floor((oy-112)/TILE),Math.floor((oy+vh+112)/TILE)],keep=bounds(ox,oy,1),candidates=[];
 for(const [key,c] of chunks){if(!c.grassPages?.length)continue;if(!within(key,keep)){if(c.grassPending||c.grassReady||c.grassTextures.length)releaseGrass(c);continue;}if(!within(key,want))continue;if(!c.grassReady&&!c.grassPending&&t>=(c.grassRetry||0))candidates.push([key,c]);if(!c.grassReady)continue;
 while(budget>0&&c.grassReady.length){const q=c.grassReady[0];if(!q.atlas){q.atlas=PIXI.Texture.from(q.im);c.grassTextures.push(q.atlas);}const b=q.bands[q.index++];if(b){const tex=new PIXI.Texture(q.atlas.baseTexture,new PIXI.Rectangle(0,b.ay,b.w,b.h));const sprite=new PIXI.Sprite(tex);sprite.position.set(b.x,b.y);sprite.zIndex=b.depth;sprite.interactive=false;sprite.gfGrassBatch=true;entities.addChild(sprite);c.grassSprites.push(sprite);budget--;}if(q.index>=q.bands.length)c.grassReady.shift();}
 }
 candidates.sort((a,b)=>{const dist=k=>{const [i,j]=k.split(',').map(Number);return Math.hypot((i+.5)*TILE-x,(j+.5)*TILE-y);};return dist(a[0])-dist(b[0]);});
 for(const [key,c] of candidates){if(grassLoading>=2)break;grassLoading++;c.grassPending=true;const gen=++c.grassGeneration;const base='/world-v3/compiled/'+manifest.version+'/';Promise.all(c.grassPages.map(async p=>({im:await imageAt(base+p.file),bands:p.bands,index:0}))).then(pages=>{if(chunks.get(key)===c&&c.grassGeneration===gen)c.grassReady=pages;}).catch(e=>{if(chunks.get(key)===c&&c.grassGeneration===gen)c.grassRetry=performance.now()+5000;console.warn('Grass chunk',key,e);}).finally(()=>{grassLoading--;if(chunks.get(key)===c&&c.grassGeneration===gen)c.grassPending=false;});}
}
// North-up minimap: cached overhead scenery, separate from the game renderer.
let miniSpan=2400,lastMini=-100,miniHeading=0,miniX=x,miniY=y;
const miniDock=document.createElement('aside');miniDock.id='gf-minimap-dock';document.body.append(miniDock);
const miniFrame=document.createElement('div');miniFrame.className='gf-mini-frame';miniDock.append(miniFrame);miniFrame.append(map);
const miniStyle=document.createElement('style');miniStyle.textContent=`
#gf-minimap-dock{position:fixed;right:16px;top:12px;width:216px;z-index:12;display:grid;gap:7px;justify-items:center;pointer-events:none}
#gf-minimap-dock .gf-mini-frame{position:relative;width:216px;height:216px;box-sizing:border-box;padding:8px;border-radius:50%;background:conic-gradient(from 20deg,#5b482e,#c1a46a,#51402a,#a48a55,#5b482e);box-shadow:0 3px 14px #000b,inset 0 0 0 2px #30271c,inset 0 0 0 4px #a38a56;pointer-events:auto}
#gf-minimap-dock #map{position:static!important;inset:auto!important;display:block!important;width:200px!important;height:200px!important;box-sizing:border-box;border:2px solid #241d14!important;border-radius:50%!important;box-shadow:none!important;margin:0!important;transform:none!important}
#gf-minimap-dock .gf-mini-frame:after{content:'';position:absolute;inset:7px;border-radius:50%;box-shadow:inset 0 0 13px #0009;pointer-events:none}
#gf-minimap-dock .gf-mini-controls{display:flex;align-items:center;gap:5px;padding:4px 7px;background:linear-gradient(#292b25,#13191a);border:1px solid #796441;border-radius:4px;box-shadow:0 3px 8px #0008;pointer-events:auto}
#gf-minimap-dock button{margin:0;cursor:pointer;color:#ead3a1;border:1px solid #8b754e;border-radius:3px;background:linear-gradient(#36382f,#151b1d);box-sizing:border-box;padding:0;box-shadow:inset 0 0 5px #0008}
#gf-minimap-dock button:hover:not(:disabled){border-color:#e8c77d;filter:brightness(1.2)}
#gf-minimap-dock .gf-mini-zoom{width:27px;height:27px;font:20px Georgia}
#gf-minimap-dock .gf-mini-label{font:10px Georgia;color:#bfae8b;letter-spacing:1px;padding:0 4px}
#gf-minimap-dock .gf-soul-recall{position:absolute;left:85.35%;top:85.35%;transform:translate(-50%,-50%);z-index:3;width:38px;height:38px;border-radius:50%;border:2px solid #b99a61;overflow:hidden;pointer-events:auto;box-shadow:0 2px 7px #000c,inset 0 0 5px #0008}
#gf-minimap-dock .gf-soul-recall img{width:100%;height:100%;object-fit:cover;border-radius:50%;display:block;pointer-events:none}
#gf-minimap-dock .gf-soul-recall span{position:absolute;inset:0;display:grid;place-items:center;font:bold 11px Arial;color:#fff1ce;text-shadow:0 1px 3px #000;background:#0008;pointer-events:none}
#gf-minimap-dock .gf-soul-recall span:empty{display:none}
#gf-minimap-dock .gf-soul-recall:disabled img{filter:brightness(.55) saturate(.65)}
#gf-minimap-dock .gf-soul-recall:hover:not(:disabled){box-shadow:0 0 10px #e8c77d99,0 2px 7px #000c}
#gf-minimap-dock .gf-soul-recall:focus-visible{outline:2px solid #f4dfb1;outline-offset:2px}
@media(max-width:650px){#gf-minimap-dock{width:156px;right:8px}#gf-minimap-dock .gf-mini-frame{width:156px;height:156px}#gf-minimap-dock #map{width:140px!important;height:140px!important}#gf-minimap-dock .gf-soul-recall{width:32px;height:32px}#gf-minimap-dock .gf-soul-recall span{font-size:9px}}
`;document.head.append(miniStyle);
for(const [label,side] of [['E','right'],['S','bottom'],['W','left']]){const mark=document.createElement('span');mark.textContent=label;mark.style.cssText='position:absolute;'+side+':2px;'+(side==='bottom'?'left:50%;transform:translateX(-50%)':'top:50%;transform:translateY(-50%)')+';font:bold 9px Georgia;color:#f4dfb1;text-shadow:0 1px 3px #000;pointer-events:none;z-index:1';miniFrame.append(mark);}

function miniScenery(key,objects){
 const cv=document.createElement('canvas');cv.width=cv.height=512;const g=cv.getContext('2d');const [i,j]=key.split(',').map(Number);g.scale(.25,.25);g.translate(512-i*TILE,512-j*TILE);
 for(const p of [...objects].sort((a,b)=>(a.renderLayer==='ground'?0:1)-(b.renderLayer==='ground'?0:1)||a.y-b.y))miniObject(g,p);
 return cv;
}
function miniObject(g,p){
 const n=String(p.type||p.asset||'').toLowerCase(),w=(p.width||havenAssetWidths[p.type]||115)*(p.scale||1),r=w/2;
 if(!Number.isFinite(r)||r<=0)return;
 g.save();g.translate(p.x,p.y);
 const ellipse=(x,y,a,b,c)=>{g.beginPath();g.ellipse(x,y,a,b,0,0,Math.PI*2);g.fillStyle=c;g.fill();};
 const rect=(x,y,a,b,c)=>{g.fillStyle=c;g.fillRect(x,y,a,b);};
 if(/soil|farmland|crop|wheat|seedling|plowed|dirt_patch/.test(n)){rect(-r,-r*.65,w,r*1.3,'#746044');for(let k=-.8;k<1;k+=.3)rect(k*r,-r*.58,r*.12,r*1.16,/wheat|crop|seedling/.test(n)?'#a4a05a':'#514731');if(/slime/.test(n))ellipse(0,0,r*.65,r*.4,'#637c3e');}
 else if(/tree|canopy/.test(n)){const snow=/snow|rimewood/.test(n),gold=/gold|autumn/.test(n),dead=/dead/.test(n);ellipse(r*.22,r*.23,r*.9,r*.75,'#17271966');const dark=snow?'#657b78':gold?'#72542d':dead?'#51483a':'#304c32',light=snow?'#c1d2cc':gold?'#b38b42':dead?'#82745d':'#617e43';ellipse(0,0,r*.82,r*.82,dark);for(let k=0;k<5;k++){const a=k*Math.PI*2/5;ellipse(Math.cos(a)*r*.4,Math.sin(a)*r*.4,r*.43,r*.43,light);}ellipse(-r*.15,-r*.2,r*.4,r*.4,light);}
 else if(/house|barn|building|workshop|sanctuary|merchant|tavern|haven-travel|haven-hunt|tent|windmill|shed|town-entrance/.test(n)){rect(-r*.8+8,-r*.55+8,r*1.6,r*1.1,'#191a1666');rect(-r*.8,-r*.6,r*1.6,r*1.2,'#443b2c');rect(-r*.72,-r*.52,r*1.44,r*.52,'#a17b50');rect(-r*.72,0,r*1.44,r*.52,'#745239');rect(-r*.72,-2,r*1.44,4,'#c3a173');}
 else if(/rock|ruin|stone|ore|boulder/.test(n)){ellipse(r*.12,r*.12,r*.72,r*.5,'#252a2566');ellipse(0,0,r*.65,r*.48,'#77796b');ellipse(-r*.15,-r*.15,r*.4,r*.25,'#a2a294');}
 else if(/fence|wall|log|woodpile/.test(n)){rect(-r,-r*.13,w,r*.26,'#66513a');rect(-r,-r*.13,w,r*.07,'#ad9670');}
 else if(/foliage|bush|herb|grass|flower|weed|fern/.test(n)){ellipse(0,0,r*.6,r*.5,'#45633b');ellipse(-r*.12,-r*.12,r*.35,r*.3,'#7b9251');}
 else if(/slime|puddle|residue/.test(n)){ellipse(0,0,r*.65,r*.4,'#73944c');}
 else if(p.renderLayer!=='ground'){ellipse(0,0,r*.25,r*.2,'#827052');}
 g.restore();
}
const miniControls=document.createElement('div');miniControls.className='gf-mini-controls';miniDock.append(miniControls);
for(const [label,factor,title] of [['−',1.4,'Zoom out'],['+',1/1.4,'Zoom in']]){const b=document.createElement('button');b.type='button';b.className='gf-mini-zoom';b.textContent=label;b.title=title;b.setAttribute('aria-label',title);b.onclick=()=>{miniSpan=Math.max(800,Math.min(4800,miniSpan*factor));b.blur();};miniControls.append(b);if(label==='−'){const caption=document.createElement('span');caption.className='gf-mini-label';caption.textContent='ZOOM';miniControls.append(caption);}}
map.addEventListener('wheel',e=>{e.preventDefault();miniSpan=Math.max(800,Math.min(4800,miniSpan*(e.deltaY>0?1.4:1/1.4)));},{passive:false});
function questPoints(){return window.GFQuestPoints||[];}
function partyPoints(){return (window.GFPartyMapMembers||[]).map(p=>{const q=remote.get(Number(p.playerId));return q?{...p,x:q.x,y:q.y}:p;}).filter(p=>Number.isFinite(p.x)&&Number.isFinite(p.y));}
function minimapMarker(ctx,a,b,w,h,color,quest=false){const dx=a-w/2,dy=b-h/2,d=Math.hypot(dx,dy),edge=w/2-12;ctx.save();ctx.fillStyle=color;ctx.strokeStyle='#161914';ctx.lineWidth=2;if(d>edge){const ang=Math.atan2(dy,dx);ctx.translate(w/2+Math.cos(ang)*edge,h/2+Math.sin(ang)*edge);ctx.rotate(ang);ctx.beginPath();ctx.moveTo(8,0);ctx.lineTo(-5,-5);ctx.lineTo(-3,0);ctx.lineTo(-5,5);ctx.closePath();}else{ctx.beginPath();if(quest){ctx.moveTo(a,b-6);ctx.lineTo(a+5,b);ctx.lineTo(a,b+6);ctx.lineTo(a-5,b);ctx.closePath();}else ctx.arc(a,b,4,0,Math.PI*2);}ctx.stroke();ctx.fill();ctx.restore();}
function drawMinimap(){const w=map.width,h=map.height,k=w/miniSpan,left=x-miniSpan/2,top=y-h/k/2;
 m.setTransform(1,0,0,1,0,0);m.clearRect(0,0,w,h);m.save();m.beginPath();m.arc(w/2,h/2,w/2,0,Math.PI*2);m.clip();m.fillStyle='#30494c';m.fillRect(0,0,w,h);m.save();m.setTransform(k,0,0,k,-left*k,-top*k);
 for(const r of R){m.beginPath();r.poly.forEach(([a,b],i)=>i?m.lineTo(a,b):m.moveTo(a,b));m.closePath();m.fillStyle=r.color;m.fill();}
 const visible=[];for(const [key,c] of chunks){const [i,j]=key.split(',').map(Number),cx=i*TILE,cy=j*TILE;if(cx+TILE<left||cy+TILE<top||cx>left+w/k||cy>top+h/k)continue;visible.push([c,cx,cy]);const im=c.terrain?.texture?.baseTexture?.resource?.source;if(im&&im.width&&im.height)m.drawImage(im,cx,cy,TILE,TILE);}
 for(const p of roads){m.beginPath();p.forEach(([a,b],i)=>i?m.lineTo(a,b):m.moveTo(a,b));m.strokeStyle='#93805c';m.lineWidth=66;m.stroke();}
 for(const [c,cx,cy] of visible)if(c.mini)m.drawImage(c.mini,cx-512,cy-512,TILE*2,TILE*2);
 for(const h of havens)for(const q of h.structures)if(Math.abs(q.x-x)<miniSpan&&Math.abs(q.y-y)<miniSpan)miniObject(m,q);
 m.restore();
 function dot(px,py,color,r,label){const a=(px-left)*k,b=(py-top)*k;if(Math.hypot(a-w/2,b-h/2)>w/2-7)return;if(label){m.font='bold 14px Georgia';m.textAlign='center';m.strokeStyle='#252019';m.lineWidth=3;m.strokeText(label,a,b+5);m.fillStyle=color;m.fillText(label,a,b+5);return;}m.beginPath();m.arc(a,b,r,0,Math.PI*2);m.fillStyle=color;m.fill();m.strokeStyle='#18201d';m.lineWidth=1;m.stroke();}
 for(const l of landmarks)dot(l.p[0],l.p[1],'#e6c77b',3);for(const n of npcRows)dot(n.x,n.y,n.questIndicator?'#ffdc55':'#a5df91',2.5,n.questIndicator?(n.questIndicator==='available'?'!':'?'):null);
 if(Math.hypot(x-miniX,y-miniY)>.3)miniHeading=Math.atan2(y-miniY,x-miniX)+Math.PI/2;miniX=x;miniY=y;
 const shade=m.createRadialGradient(w/2,h/2,w*.30,w/2,h/2,w*.5);shade.addColorStop(0,'#0000');shade.addColorStop(1,'#10140d88');m.fillStyle=shade;m.fillRect(0,0,w,h);for(const q of partyPoints())minimapMarker(m,(q.x-left)*k,(q.y-top)*k,w,h,'#70b6ff');for(const q of questPoints())minimapMarker(m,(q.x-left)*k,(q.y-top)*k,w,h,'#ffd45e',true);
 m.save();m.translate(w/2,h/2);m.rotate(miniHeading);m.beginPath();m.moveTo(0,-9);m.lineTo(6,7);m.lineTo(0,3);m.lineTo(-6,7);m.closePath();m.fillStyle='#fff1bb';m.strokeStyle='#302719';m.lineWidth=2;m.stroke();m.fill();m.restore();m.font='bold 12px Georgia';m.textAlign='center';m.fillStyle='#fff0c9';m.strokeStyle='#18201d';m.lineWidth=3;m.strokeText('N',w/2,14);m.fillText('N',w/2,14);m.restore();}


// World map: one complete cartographic overview from the already loaded world design.
const bigMap=document.createElement('dialog');bigMap.id='gf-world-map';bigMap.innerHTML=`<header><strong id="gf-map-title">World Map</strong><button data-map="center">Center on player</button><button data-map="continent">Continent</button><button data-map="out">−</button><button data-map="in">+</button><button data-map="close" aria-label="Close map">✕</button></header><canvas></canvas><footer>Scroll to zoom · Drag to pan · M / Esc to close <span></span></footer>`;document.body.append(bigMap);
const bc=bigMap.querySelector('canvas'),bg=bc.getContext('2d'),mapOverview={image:null,bounds:null};let bx=x,by=y,bk=.04,bd=null,bt=0;
function mapFit(r){const pts=r?r.poly:R.flatMap(q=>q.poly),xs=pts.map(q=>q[0]),ys=pts.map(q=>q[1]);const l=Math.min(...xs),rr=Math.max(...xs),t=Math.min(...ys),b=Math.max(...ys);bx=(l+rr)/2;by=(t+b)/2;bk=Math.min(bc.clientWidth/(rr-l+1000),bc.clientHeight/(b-t+1000));}
function mapCenter(){mapFit(region(x,y));bx=x;by=y;}
function mapZoom(f,px=bc.clientWidth/2,py=bc.clientHeight/2){const old=bk;bk=Math.max(.004,Math.min(.25,bk*f));bx+=(px-bc.clientWidth/2)*(1/old-1/bk);by+=(py-bc.clientHeight/2)*(1/old-1/bk);}
function buildMapOverview(){
 if(mapOverview.image)return mapOverview;
 const design=globalThis.GFWorldDesign;if(!design||!Array.isArray(design.marks))return null;
 const pts=R.flatMap(q=>q.poly);const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);
 const left=Math.floor(Math.min(...xs)-512),top=Math.floor(Math.min(...ys)-512),width=Math.ceil(Math.max(...xs)+512-left),height=Math.ceil(Math.max(...ys)+512-top);
 const scale=4096/Math.max(width,height),cv=document.createElement('canvas');cv.width=Math.ceil(width*scale);cv.height=Math.ceil(height*scale);
 const g=cv.getContext('2d');g.fillStyle='#30494c';g.fillRect(0,0,cv.width,cv.height);g.setTransform(scale,0,0,scale,-left*scale,-top*scale);
 const polygon=r=>{r.poly.forEach(([a,b],i)=>i?g.lineTo(a,b):g.moveTo(a,b));g.closePath();};
 for(const r of R){g.beginPath();polygon(r);g.fillStyle=r.color;g.fill();}
 g.save();g.beginPath();for(const r of R)polygon(r);g.clip();
 const colors={mountain:'#66635c',swamp:'#444b36',forest:'#42462b',grass:'#626b40',plains:'#626b40',road:'#93805c',dirt:'#80694c',sand:'#b7a078',water:'#387080',snow:'#b9c6c7',ice:'#a6adb1',snow_forest:'#839895',snowy_forest:'#839895'};
 function strokeMark(q){const radius=Number(q.radius);if(!(radius>0))return;const pts=Array.isArray(q.path)&&q.path.length?q.path:[[q.x,q.y]];if(!pts.every(p=>Number.isFinite(p[0])&&Number.isFinite(p[1])))return;const color=colors[q.type]||(q.kind==='road'?colors.road:null);if(!color)return;g.beginPath();g.fillStyle=g.strokeStyle=color;g.lineWidth=radius*2;g.lineCap=g.lineJoin='round';if(pts.length===1){g.arc(pts[0][0],pts[0][1],radius,0,Math.PI*2);g.fill();}else{pts.forEach(([a,b],i)=>i?g.lineTo(a,b):g.moveTo(a,b));g.stroke();}}
 for(const q of design.marks)if(q.kind==='terrain'||q.kind==='road')strokeMark(q);
 for(const p of roads){g.beginPath();p.forEach(([a,b],i)=>i?g.lineTo(a,b):g.moveTo(a,b));g.strokeStyle='#93805c';g.lineWidth=66;g.stroke();}
 const objects=design.marks.filter(q=>q.kind==='object'&&Number.isFinite(q.x)&&Number.isFinite(q.y));for(const h of havens)for(const q of h.structures||[])objects.push(q);
 objects.sort((a,b)=>(a.renderLayer==='ground'?0:1)-(b.renderLayer==='ground'?0:1)||a.y-b.y);
 for(const q of objects)miniObject(g,q);g.restore();
 mapOverview.image=cv;mapOverview.bounds={left,top,width:cv.width/scale,height:cv.height/scale};return mapOverview;
}
function drawBigMap(t){if(!bigMap.open||t-bt<100)return;bt=t;const w=bc.clientWidth,h=bc.clientHeight;if(!w||!h)return;if(bc.width!==w||bc.height!==h){bc.width=w;bc.height=h;}const l=bx-w/2/bk,top=by-h/2/bk;bg.setTransform(1,0,0,1,0,0);bg.fillStyle='#30494c';bg.fillRect(0,0,w,h);bg.setTransform(bk,0,0,bk,-l*bk,-top*bk);for(const r of R){bg.beginPath();r.poly.forEach(([a,b],i)=>i?bg.lineTo(a,b):bg.moveTo(a,b));bg.closePath();bg.fillStyle=r.color;bg.fill();}const overview=buildMapOverview();if(overview){const a=overview.bounds;bg.imageSmoothingEnabled=true;bg.drawImage(overview.image,a.left,a.top,a.width,a.height);}for(const r of R){bg.beginPath();r.poly.forEach(([a,b],i)=>i?bg.lineTo(a,b):bg.moveTo(a,b));bg.closePath();bg.strokeStyle='#e0cf9677';bg.lineWidth=1/bk;bg.stroke();}bg.setTransform(1,0,0,1,0,0);function label(text,a,b,size=12){bg.font='bold '+size+'px Georgia';bg.textAlign='center';bg.strokeStyle='#20251d';bg.lineWidth=3;bg.strokeText(text,a,b);bg.fillStyle='#f2dfb3';bg.fillText(text,a,b);}for(const r of R){const a=r.poly.reduce((s,p)=>s+p[0],0)/r.poly.length,b=r.poly.reduce((s,p)=>s+p[1],0)/r.poly.length;label(r.name,(a-l)*bk,(b-top)*bk,13);}for(const q of landmarks){const a=(q.p[0]-l)*bk,b=(q.p[1]-top)*bk;bg.fillStyle='#e6c77b';bg.beginPath();bg.arc(a,b,3,0,Math.PI*2);bg.fill();label(q.name,a,b-8);}for(const q of questPoints()){const a=(q.x-l)*bk,b=(q.y-top)*bk;if(a<0||b<0||a>w||b>h)continue;bg.beginPath();bg.moveTo(a,b-6);bg.lineTo(a+5,b);bg.lineTo(a,b+6);bg.lineTo(a-5,b);bg.closePath();bg.fillStyle='#ffd45e';bg.strokeStyle='#252019';bg.lineWidth=2;bg.stroke();bg.fill();}for(const q of partyPoints()){const a=(q.x-l)*bk,b=(q.y-top)*bk;if(a<0||b<0||a>w||b>h)continue;bg.beginPath();bg.arc(a,b,5,0,Math.PI*2);bg.fillStyle='#70b6ff';bg.fill();bg.strokeStyle='#17232c';bg.lineWidth=2;bg.stroke();label(q.name,a,b-9);}bg.save();bg.translate((x-l)*bk,(y-top)*bk);bg.rotate(miniHeading);bg.beginPath();bg.moveTo(0,-11);bg.lineTo(7,8);bg.lineTo(0,4);bg.lineTo(-7,8);bg.closePath();bg.strokeStyle='#302719';bg.lineWidth=2;bg.stroke();bg.fillStyle='#fff1bb';bg.fill();bg.restore();bigMap.querySelector('footer span').textContent=overview?'':'World overview unavailable';}
bigMap.querySelector('header').onclick=e=>{switch(e.target.dataset.map){case 'center':mapCenter();break;case 'continent':mapFit(null);break;case 'in':mapZoom(1.5);break;case 'out':mapZoom(1/1.5);break;case 'close':bigMap.close();break;}};bc.onwheel=e=>{e.preventDefault();const r=bc.getBoundingClientRect();mapZoom(e.deltaY<0?1.25:.8,e.clientX-r.left,e.clientY-r.top);};bc.onpointerdown=e=>{if(e.button!==0)return;bd=[e.clientX,e.clientY];bc.setPointerCapture(e.pointerId);};bc.onpointermove=e=>{if(!bd)return;bx-=(e.clientX-bd[0])/bk;by-=(e.clientY-bd[1])/bk;bd=[e.clientX,e.clientY];};bc.onpointerup=bc.onpointercancel=()=>bd=null;bigMap.addEventListener('close',()=>{bd=null;keys={};});bigMap.addEventListener('keydown',e=>{if(e.key.toLowerCase()==='m'){e.preventDefault();bigMap.close();}e.stopPropagation();});

let sentinelStatus={iron:0,aegis:0,shield:0};const statusLayer=new PIXI.Graphics();world.addChild(statusLayer);const areaLayer=new PIXI.Graphics();world.addChild(areaLayer);const areaRows=new Map();function areaMode(s){return ({'Bramble Strike':['cone',100],'Rootsnare':['burst',100],'Guardian Grove':['zone',100],'Volley':['zone',100],'Tranquility':['burst',100],'Harmony of the Wild':['zone',160]})[s.name];}function drawShape(g,kind,x,y,r,a,color,alpha){g.lineStyle(2,color,alpha).beginFill(color,alpha*.15);if(kind==='cone'){g.moveTo(x,y).arc(x,y,r,a-Math.PI/4,a+Math.PI/4).lineTo(x,y);}else g.drawCircle(x,y,r);g.endFill();}
const spellFX=createSpellEffects(PIXI,world);
const projectileLayer=new PIXI.Graphics();world.addChild(projectileLayer);const projectileRows=new Map();function directionalSpell(s){return [61,62,63,65,66].includes(Number(s.id))||['Quick Shot','Poison Arrow','Aimed Shot','Piercing Arrow','Deadeye'].includes(s.name);}
const npcSprites=new Map();let npcRows=[];let activeNPC=null;let npcRequest=0;
const npcPanel=document.createElement('section');npcPanel.id='gf-npc-panel';npcPanel.className='gf-npc-panel';npcPanel.style.display='none';document.body.append(npcPanel);
const npcCSS=document.createElement('link');npcCSS.rel='stylesheet';npcCSS.href='/world-v3/css/npc.css?v=431';document.head.append(npcCSS);const questCSS=document.createElement('link');questCSS.rel='stylesheet';questCSS.href='/world-v3/css/quest-dialogue.css?v=531';document.head.append(questCSS);
function closeNPC(){shopBusy=false;window.GFMerchantSell=null;shopKey='';npcRequest++;activeNPC=null;npcPanel.style.display='none';}
function npcEl(parent,tag,text,cls){const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;parent.append(e);return e;}
function npcButton(label,fn,disabled=false,parent=npcPanel,cls=''){const b=npcEl(parent,'button',label,'gf-npc-button '+cls);b.type='button';b.disabled=disabled;b.onclick=fn;return b;}
function npcFrame(n,title,sub){shopBusy=false;window.GFMerchantSell=null;activeNPC=n;shopKey='';npcPanel.replaceChildren();npcPanel.className='gf-npc-panel';Object.assign(npcPanel.style,{display:'block',width:'min(520px,92vw)',top:'50%',transform:'translate(-50%,-50%)',maxHeight:'85vh',overflowY:'auto',boxSizing:'border-box'});const head=npcEl(npcPanel,'header',null,'gf-npc-head');const identity=npcEl(head,'div',null,'gf-npc-identity');npcEl(identity,'h2',title);if(sub)npcEl(identity,'div',sub,'gf-npc-sub');const close=npcButton('×',closeNPC,false,head,'gf-npc-close');close.setAttribute('aria-label','Close dialogue');return npcPanel;}
function renderNPCDialogue(n,data){const root=npcFrame(n,data.npc.name,data.npc.title);if(data.npc.dialogue)npcEl(root,'p',data.npc.dialogue,'gf-npc-dialogue');root.classList.add('gf-quest-dialogue');if(data.beginDefense)npcButton(data.defenseLabel||'Begin Examination',()=>interactNPC(n,undefined,{beginDefense:true}),false,root,'gf-npc-primary');const quests=(data.quests||[]).filter(q=>q.canAccept||q.canTurnIn||['active','completed'].includes(q.status));for(const [label,filter] of [['Ready to turn in',q=>q.canTurnIn],['Available quests',q=>q.canAccept&&!q.canTurnIn],['In progress',q=>!q.canAccept&&!q.canTurnIn]]){const rows=quests.filter(filter);if(!rows.length)continue;npcEl(root,'h3',label);for(const q of rows){const b=npcButton('',()=>renderNPCQuests(n,q.serviceId,{quests:[q]},q.id),false,root,'gf-npc-choice');npcEl(b,'span',q.canTurnIn?'?':q.canAccept?'!':'?',q.canTurnIn?'gf-npc-ready':q.canAccept?'gf-npc-gold':'gf-npc-muted');const info=npcEl(b,'span',null,'gf-npc-choice-info');npcEl(info,'span',q.title);npcEl(info,'small',q.canTurnIn?'Ready to turn in':q.canAccept?'Available':q.locked?'Requirements not met':'Quest in progress');npcEl(b,'span','›','gf-npc-muted');}}if(data.services?.length){npcEl(root,'h3','Services');for(const q of data.services)npcButton(q.label+(q.ready?'':' · Unavailable'),()=>interactNPC(n,q.id),!q.ready,root,'gf-npc-service');}npcButton('Farewell',closeNPC,false,root,'gf-npc-farewell');}
let personalMount=false,mountPending=false;let caravanMounted=false;const horseTexture=PIXI.Texture.from('/world-v3/assets/caravan/horse.png');
function showMount(c,on){if(on&&horseTexture.baseTexture.valid){if(!c.horse){c.horse=new PIXI.Sprite(horseTexture);c.horse.anchor.set(.5,.95);c.horse.height=100;c.horse.scale.x=c.horse.scale.y;c.addChild(c.horse);}c.horse.visible=true;c.warden.sprite.visible=false;}else{if(c.horse)c.horse.visible=false;c.warden.sprite.visible=true;}}
function renderCaravan(n,id,r){if(r.departed){caravanMounted=true;keys={};target=null;closeNPC();return;}const p=npcFrame(n,'Travel by Caravan',n.name);if(!r.destinations.length)npcEl(p,'p','No connected destinations available.');for(const d of r.destinations)npcButton(d.name+' — '+d.price+' gold',()=>{interactNPC(n,id,{action:'depart',destination:d.id});},false,p);}
let trainerTab='',trainerSpell=null;
function trainerIconPath(icon){
 const raw=String(icon??'').trim();
 if(!raw||raw==='default.png')return '/icons/spells/default.png';
 if(/^https?:\/\//i.test(raw)||raw.startsWith('/icons/')||raw.startsWith('/images/'))return raw;
 if(raw.startsWith('icons/')||raw.startsWith('images/'))return '/'+raw;
 return '/icons/spells/'+raw.replace(/^\/+/, '');
}
function renderTrainer(n,id,d){
 const root=npcFrame(n,'Spell Training',n.name+' · '+d.points+' Skill Points');root.style.width='min(720px,94vw)';
 if(d.message){npcEl(root,'p',d.message,'gf-npc-notice');window.dispatchEvent(new CustomEvent('guildforge:player-updated',{detail:{reason:'trainer'}}));window.GFCharacterPanels?.c?.refresh?.();}
 if(d.error)npcEl(root,'p',d.error,'gf-npc-notice');
 const tabs=[...new Set(d.spells.map(s=>s.discipline))];if(!tabs.includes(trainerTab))trainerTab=tabs[0];
 const redraw=()=>renderTrainer(n,id,{...d,message:null,error:null});
 const bar=npcEl(root,'div');bar.style.cssText='display:flex;gap:6px;margin:12px 0';for(const tab of tabs){const b=npcButton(tab,()=>{trainerTab=tab;trainerSpell=null;redraw();},false,bar);b.style.cssText='flex:1;'+(tab===trainerTab?'background:#655032;border-color:#d7b56d;color:#ffe3a4':'');b.setAttribute('aria-pressed',String(tab===trainerTab));}
 const rows=d.spells.filter(s=>s.discipline===trainerTab);if(!rows.some(s=>s.id===trainerSpell))trainerSpell=rows[0]?.id;
 const grid=npcEl(root,'div');grid.style.cssText='display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;margin-bottom:14px';
 for(const s of rows){const b=npcButton('',()=>{trainerSpell=s.id;redraw();},false,grid);b.style.cssText='display:flex;align-items:center;text-align:left;gap:10px;min-width:0;min-height:62px;padding:7px;border:1px solid '+(s.id===trainerSpell?'#d7b56d':'#514a37')+';background:'+(s.id===trainerSpell?'#403724':'#171d23');b.setAttribute('aria-pressed',String(s.id===trainerSpell));const holder=npcEl(b,'span','?');holder.style.cssText='position:relative;display:grid;place-items:center;flex:0 0 44px;height:44px;border:1px solid #776344;background:#101410';const im=npcEl(holder,'img');im.src=trainerIconPath(s.icon);im.alt='';im.style.cssText='position:absolute;inset:0;width:100%;height:100%;object-fit:contain';im.onerror=()=>{if(im.dataset.fallback){im.remove();return;}im.dataset.fallback='1';im.src='/icons/default.png';};const info=npcEl(b,'span');info.style.cssText='min-width:0;overflow-wrap:anywhere';npcEl(info,'strong',s.name);const sub=npcEl(info,'small',`Rank ${s.rank}/3${s.reason&&s.rank<3?' · '+s.reason:''}`);sub.style.cssText='display:block;color:#aaa;font-size:11px';}
 const s=rows.find(s=>s.id===trainerSpell);const send=(action,idValue)=>{for(const b of root.querySelectorAll('button'))b.disabled=true;interactNPC(n,id,{action,id:idValue});};
 if(s){const detail=npcEl(root,'section');detail.style.cssText='border-top:1px solid #776344;padding-top:12px';npcEl(detail,'h3',s.name+' · Rank '+s.rank+'/3');npcEl(detail,'p',s.description||'');const ranks=npcEl(detail,'div');ranks.style.cssText='display:flex;flex-wrap:wrap;gap:8px';for(const r of [...s.ranks].sort((a,b)=>a.spell_rank-b.spell_rank)){const box=npcEl(ranks,'small',`Rank ${r.spell_rank} · Lv ${r.required_level} · ${r.skill_point_cost} SP`);box.style.cssText='padding:5px;border:1px solid #514a37;color:'+(s.rank>=r.spell_rank?'#9bd58a':'#bbb');}npcButton(s.reason||(s.rank?'Upgrade':'Learn')+' · '+(s.next?.skill_point_cost||0)+' SP',()=>send('train',s.id),!!s.reason,detail,'gf-npc-primary');
 npcEl(detail,'h3','Spell Talents').style.margin='10px 0 5px';if(!s.talents.length)npcEl(detail,'small','No talents available for this ability.','gf-npc-muted');
 if(s.talents.length){
 const tiers=[...new Set(s.talents.map(t=>Number(t.tier)))].sort((a,b)=>a-b);
 const tree=npcEl(detail,'div');tree.style.cssText='position:relative;width:100%;max-width:420px;margin:4px auto 12px;background:#10151b;border-radius:6px';
 const positions=new Map();const ordered=[...s.talents].sort((a,b)=>Number(a.tier)-Number(b.tier)||Number(a.position)-Number(b.position)||Number(a.id)-Number(b.id));
 for(const [i,tier] of tiers.entries()){const row=ordered.filter(t=>Number(t.tier)===tier);for(const [j,t] of row.entries())positions.set(Number(t.id),{x:100*(j+.5)/row.length,y:36+i*86});}
 const height=tiers.length*86-14;tree.style.height=height+'px';
 const ns='http://www.w3.org/2000/svg';const svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox',`0 0 400 ${height}`);svg.setAttribute('preserveAspectRatio','none');svg.setAttribute('aria-hidden','true');svg.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none';tree.append(svg);
 for(const t of ordered){const p=positions.get(Number(t.prerequisite_talent_id)),q=positions.get(Number(t.id));if(!p||!q)continue;const line=document.createElementNS(ns,'line');line.setAttribute('x1',String(p.x*4));line.setAttribute('y1',String(p.y));line.setAttribute('x2',String(q.x*4));line.setAttribute('y2',String(q.y));line.setAttribute('stroke','#48525d');line.setAttribute('stroke-width','1.7');svg.append(line);}
 for(const t of ordered){const p=positions.get(Number(t.id));const learned=!!Number(t.selected),locked=!!t.reason&&!learned;const pre=ordered.find(u=>Number(u.id)===Number(t.prerequisite_talent_id));const tooltip=[t.name,t.description,`Level ${t.required_level} · Spell rank ${t.required_spell_rank} · ${t.skill_point_cost} SP`,pre?'Requires '+pre.name:'',learned?'Learned':t.reason||'Available'].filter(Boolean).join('\n');
 const btn=npcButton(learned?'✓':locked?'🔒':'+',()=>{if(locked||learned)return;sanctuaryConfirm('Confirm Talent',t.name+' · '+t.skill_point_cost+' SP','This choice may lock alternative talents.','Learn Talent',()=>send('talent',t.id));},false,tree);Object.assign(btn.dataset,{tooltip:'talent',name:String(t.name||'Talent'),sub:`Level ${t.required_level} · Spell rank ${t.required_spell_rank} · ${t.skill_point_cost} SP`,desc:[t.description,pre?'Requires '+pre.name:'',learned?'Learned':t.reason||'Available'].filter(Boolean).join(' · ')});btn.setAttribute('aria-label',tooltip);btn.setAttribute('aria-disabled',String(locked||learned));const size=Number(t.tier)===tiers[0]?58:48;btn.style.cssText=`position:absolute;left:${p.x}%;top:${p.y}px;transform:translate(-50%,-50%);width:${size}px;height:${size}px;min-width:0;min-height:0;box-sizing:border-box;border-radius:50%;margin:0;padding:0;display:grid;place-items:center;font-size:16px;background:#141a20;border:1px solid ${learned?'#80b879':locked?'#424951':'#ad8b42'};color:${learned?'#a9d99a':locked?'#827969':'#bfc5cc'};cursor:${locked||learned?'help':'pointer'};box-shadow:${learned?'0 0 0 3px #357e5555,0 0 16px #43a86b55':'none'}`;
 }
 }}

 npcButton('‹ Back to dialogue',()=>interactNPC(n),false,root);
}
function interactNPC(n,serviceId,action={}){target=null;keys={};const token=++npcRequest;socket.timeout(5000).emit('world:v3:npc-interact',{npcId:n.id,serviceId,...action},(err,data)=>{if(token!==npcRequest||halted)return;if(err||!data?.ok){note(data?.error||'NPC unavailable');if(action.action){alert(data?.error||'Shop request failed');interactNPC(n,serviceId);}return;}if(data.defenseStarted){closeNPC();window.dispatchEvent(new Event('gf:quest-changed'));return;}if(data.result?.kind==='trainer'){renderTrainer(n,serviceId,data.result);return;}if(data.result?.kind==='caravan'){renderCaravan(n,serviceId,data.result);return;}if(data.result?.kind==='quest'){if(action.action){for(const event of ['gf:quest-changed','gf:quests-changed','gf:inventory-changed','guildforge:player-updated'])window.dispatchEvent(new Event(event));}renderNPCQuests(n,serviceId,data.result,action.questId);return;}if(data.result?.kind==='sanctuary'){renderSanctuary(n,serviceId,data.result);return;}if(data.result?.kind==='merchant'){renderShop(n,serviceId,data.result);if(data.result.purchased)revealPurchasedEquipment(data.result.purchased);return;}if(data.result){const p=document.createElement('p');p.textContent=data.result.text||'Service complete';npcPanel.append(p);return;}window.dispatchEvent(new Event('gf:quest-changed'));renderNPCDialogue(n,data);});}
function sanctuaryConfirm(title,message,warning,label,yes){
 const modal=document.createElement('dialog');modal.setAttribute('aria-label',title);Object.assign(modal.style,{width:'min(380px,88vw)',boxSizing:'border-box',padding:'24px',background:'#211e19',color:'#eee4d0',border:'1px solid #806638',borderRadius:'8px',boxShadow:'0 12px 50px #000b'});
 const style=document.createElement('style');style.textContent='dialog.gf-sanctuary-confirm::backdrop{background:rgba(0,0,0,.65)}';modal.className='gf-sanctuary-confirm';modal.append(style);npcEl(modal,'h2',title);npcEl(modal,'p',message);npcEl(modal,'p',warning,'gf-npc-muted');const buttons=npcEl(modal,'div');Object.assign(buttons.style,{display:'flex',gap:'10px',justifyContent:'flex-end',marginTop:'20px'});const cancel=npcButton('Cancel',()=>modal.close(),false,buttons);const request=npcRequest;let accepted=false;npcButton(label,()=>{if(accepted)return;accepted=true;modal.close();if(activeNPC&&npcRequest===request)yes();},false,buttons,'gf-npc-primary');modal.addEventListener('close',()=>modal.remove(),{once:true});modal.addEventListener('keydown',e=>{e.stopPropagation();});modal.addEventListener('keyup',e=>e.stopPropagation());keys={};target=null;document.body.append(modal);modal.showModal();cancel.focus();
}
function renderSanctuary(n,id,d){
 const root=npcFrame(n,'Sanctuary',n.name+' · '+n.title);const s=d.status;
 if(d.message){npcEl(root,'p',d.message,'gf-npc-notice');window.dispatchEvent(new Event('gf:inventory-changed'));}
 npcEl(root,'h3',s.rank.name+' · '+s.favor+' Favor');npcEl(root,'p',s.nextRank?`${s.nextRank.min_divinity-s.favor} Favor until ${s.nextRank.name}`:'Highest rank attained');const track=npcEl(root,'div',null,'gf-npc-progress');npcEl(track,'div').style.width=s.progress+'%';
 const act=(action,extra={},question='')=>{const send=()=>{for(const b of root.querySelectorAll('button'))b.disabled=true;interactNPC(n,id,{action,...extra});};if(question){sanctuaryConfirm(action==='donate'?'Confirm Relic Donation':'Confirm Respecialization',question,action==='donate'?'Donated relics will be permanently removed from your inventory.':'Your allocated points will be reset.',action==='donate'?'Confirm Donation':'Confirm Reset',send);}else send();};
 npcEl(root,'h3','Restoration');npcEl(root,'p',`Health ${d.hp}/${d.maxhp} · Mana ${d.mp}/${d.maxmp}`);npcButton('Restore health and mana · Free',()=>act('heal'),d.hp>=d.maxhp&&d.mp>=d.maxmp,root,'gf-npc-primary');
 npcEl(root,'h3','Relic donations');const relics=d.relics.filter(r=>r.owned>0);if(!relics.length)npcEl(root,'p','No sacred relics in your inventory.');for(const r of relics){const row=npcEl(root,'div',null,'gf-npc-objective');npcEl(row,'span',`${r.name} ×${r.owned} · ${r.favor_per_item} Favor each`);const q=npcEl(row,'input');q.type='number';q.min=1;q.max=Math.min(9999,r.owned);q.value=1;q.style.width='65px';npcButton('Donate',()=>{const quantity=Number(q.value);if(!Number.isInteger(quantity)||quantity<1||quantity>Number(q.max))return;act('donate',{itemId:r.item_id,quantity},`Donate ${quantity} × ${r.name} for ${(quantity*Number(r.favor_per_item)).toLocaleString()} Favor?`);},false,row);}
 npcEl(root,'h3','Respecialization');npcEl(root,'p',`Gold: ${d.gold.toLocaleString()}${s.rank.rank_level<3?' · Disciple rank required':''}`);for(const [kind,label,cost] of [['stat','Reset attributes',d.statCost],['skill','Reset skills',d.skillCost]])npcButton(label+' · '+(cost?cost.toLocaleString()+' gold':'Free'),()=>act(kind,{},label+'? '+(cost?cost+' gold':'Free')+'.'),s.rank.rank_level<3||d.gold<cost,root,'gf-npc-service');npcButton('‹ Back to dialogue',()=>interactNPC(n),false,root,'gf-npc-farewell');
}
function renderNPCQuests(n,serviceId,data,questId){
 const q=(data.quests||[]).find(q=>Number(q.id)===Number(questId));
 const root=npcFrame(n,q?.title||'Quest',n.name+(q?.min_level?' · Level '+q.min_level:''));root.classList.add('gf-quest-dialogue','gf-quest-detail');root.style.width='min(640px,94vw)';root.scrollTop=0;
 if(data.message){npcEl(root,'p',data.message,'gf-quest-result');note(data.message);}
 if(q){
 const done=q.status==='completed', ready=q.canTurnIn;
 npcEl(root,'div',ready?'Ready to turn in':q.canAccept?'Available quest':done?'Objectives complete':'Quest in progress','gf-quest-kicker');
 const dialogue=done?q.dialog_complete||q.description:q.dialog_intro||q.description;
 if(dialogue)npcEl(root,'p',dialogue,'gf-quest-story');
 npcEl(root,'h3','Objectives');const objectives=npcEl(root,'div',null,'gf-quest-objectives');
 const all=q.objectives||[],pending=all.filter(o=>!Number(o.complete)&&!Number(o.is_optional)),step=Math.min(...pending.map(o=>Number(o.step_order)));
 for(const o of all.filter(o=>done||Number(o.step_order)<=step)){
 const complete=!!Number(o.complete),max=Math.max(1,Number(o.required_count)||1),count=Math.min(max,Math.max(0,Number(o.progress)||0));
 const row=npcEl(objectives,'div',null,'gf-quest-objective'+(complete?' complete':''));npcEl(row,'span',complete?'✓':'○','gf-quest-mark');const body=npcEl(row,'div',null,'gf-quest-objective-body');npcEl(body,'div',(o.objective_text||o.type)+(Number(o.is_optional)?' (optional)':''));if(max>1){const track=npcEl(body,'div',null,'gf-quest-progress');npcEl(track,'i').style.width=count/max*100+'%';npcEl(row,'small',count+' / '+max);}}
 npcEl(root,'h3','Rewards');const rewards=npcEl(root,'div',null,'gf-quest-currencies');for(const [symbol,label,value] of [['✦','Experience',q.xp],['●','Gold',q.gold]]){const card=npcEl(rewards,'div');npcEl(card,'span',symbol,'gf-quest-currency-symbol');const info=npcEl(card,'div');npcEl(info,'small',label);npcEl(info,'strong',Number(value||0).toLocaleString()+(label==='Experience'?' XP':' g'));}
 const items=npcEl(root,'div',null,'gf-quest-items');for(const item of q.rewardItems||[]){const rarity=['base','dormant','awakened','empowered','transcendent'].includes(item.rarity)?item.rarity:'base';const row=npcEl(items,'div',null,'gf-quest-item '+rarity);const icon=npcEl(row,'div','✦','gf-quest-item-icon');const s=String(item.icon||'').replace(/^\/+/, '');if(s&&!s.includes(':')&&!s.includes('..')){const img=npcEl(icon,'img');img.alt='';img.onerror=()=>img.remove();img.src='/'+(s.includes('/')?s:'icons/'+s);}const info=npcEl(row,'div');npcEl(info,'strong',item.name);npcEl(info,'small',item.itemLevel?'Item level '+item.itemLevel+' · '+rarity:'Quantity: '+item.quantity);if(Number(item.quantity)>1)npcEl(row,'b','×'+item.quantity);}
 const actions=npcEl(root,'div',null,'gf-quest-actions');if(q.canAccept||ready){const b=npcButton(ready?(done?'Complete Quest':'Deliver Items'):'Accept Quest',()=>{b.disabled=true;interactNPC(n,serviceId,{action:ready?'turnin':'accept',questId:q.id});},false,actions,'gf-npc-primary');}else npcEl(actions,'p',done?'Return to the quest contact to claim your rewards.':'Quest in progress','gf-npc-muted');
 }else if(!data.message)npcEl(root,'p','Quest no longer available.');
 npcButton('‹ Back to dialogue',()=>interactNPC(n),false,root,'gf-npc-farewell');
}
let shopTab='buy',shopPage=0,shopKey='',shopSearch='',shopBusy=false;
window.GFMerchantSell=null;
const shopCSS=document.createElement('link');shopCSS.rel='stylesheet';shopCSS.href='/world-v3/css/merchant.css?v=432a';document.head.append(shopCSS);
function revealPurchasedEquipment(item){
 const modal=document.createElement('dialog');modal.className='gf-sanctuary-confirm';Object.assign(modal.style,{width:'min(380px,88vw)',padding:'24px',background:'#211e19',color:'#eee4d0',border:'1px solid #806638',borderRadius:'8px'});const style=document.createElement('style');style.textContent='dialog.gf-sanctuary-confirm::backdrop{background:rgba(0,0,0,.65)}';modal.append(style);npcEl(modal,'h2','Equipment Acquired');const colors={base:'#ddd',dormant:'#72d66a',awakened:'#69aaff',empowered:'#bd8af2',transcendent:'#f3bd55'};npcEl(modal,'h3',item.name).style.color=colors[item.rarity]||'#ddd';npcEl(modal,'p','Item level '+item.itemLevel+' · '+item.rarity);if(item.baseAttack)npcEl(modal,'p','Attack +'+item.baseAttack);if(item.baseDefense)npcEl(modal,'p','Defense +'+item.baseDefense);for(const a of item.affixes||[])npcEl(modal,'p',a.label+' +'+a.value+(a.isPercent?'%':'')+(a.resonant?' · Resonant':''));npcButton('Continue',()=>modal.close(),false,modal);modal.addEventListener('close',()=>modal.remove(),{once:true});modal.addEventListener('keydown',e=>e.stopPropagation());modal.addEventListener('keyup',e=>e.stopPropagation());keys={};target=null;document.body.append(modal);modal.showModal();
}
function renderShop(n,serviceId,data){
 const key=n.id+':'+serviceId;if(shopKey!==key){shopKey=key;shopTab='buy';shopPage=0;shopSearch='';}
 activeNPC=n;npcPanel.className='gf-npc-panel gf-npc-shop';npcPanel.replaceChildren();npcPanel.style.display='block';npcPanel.style.width='min(560px,92vw)';npcPanel.style.top='50%';npcPanel.style.transform='translate(-50%,-50%)';npcPanel.style.maxHeight='90vh';npcPanel.style.overflowY='auto';npcPanel.style.boxSizing='border-box';
 const el=(tag,text,style,parent=npcPanel)=>{const e=document.createElement(tag);if(text!==null)e.textContent=text;Object.assign(e.style,style||{});parent.append(e);return e;};
 const button=(text,fn,parent,disabled=false)=>{const b=el('button',text,{background:'#343a2e',color:'#ead9b6',border:'1px solid #756346',borderRadius:'3px',padding:'5px 10px',cursor:disabled?'default':'pointer'},parent);b.disabled=disabled;b.onclick=fn;return b;};
 const head=el('div',null,{display:'flex',justifyContent:'space-between',alignItems:'center',gap:'8px'});el('h2',data.name,{margin:'0',fontSize:'20px'},head);el('span',Number(data.gold).toLocaleString()+' Gold',{color:'#f0c66a',whiteSpace:'nowrap'},head);button('×',closeNPC,head);
 const tabs=el('div','Right-click to buy · Right-click backpack items to sell',{color:'#9aa3af',fontSize:'12px',margin:'10px 0'});const backpack=button('Backpack',()=>window.dispatchEvent(new Event('gf:open-backpack')),tabs);backpack.style.marginLeft='8px';/*for(const tab of ['buy','sell']){const b=button(tab==='buy'?'Buy':'Sell',()=>{shopTab=tab;shopPage=0;renderShop(n,serviceId,data);},tabs);if(tab===shopTab)b.style.background='#756346';}*/
 shopBusy=false;const transact=(action,item)=>{if(shopBusy||!shopKey||npcPanel.style.display==='none')return;shopBusy=true;interactNPC(n,serviceId,{action,itemId:item.id,kind:item.kind,qty:1});};window.GFMerchantSell=(id)=>{if(!shopKey||npcPanel.style.display==='none')return false;const item=(data.sell||[]).find(i=>Number(i.id)===Number(id));if(!item||Number(item.price)<=0){note('Item cannot be sold');return true;}transact('sell',item);return true;};
 const search=el('input',null,{},npcPanel);search.className='gf-shop-search';search.type='search';search.placeholder='Search items…';search.setAttribute('aria-label','Search merchandise');search.value=shopSearch;search.oninput=()=>{shopSearch=search.value;shopPage=0;renderShop(n,serviceId,data);const next=npcPanel.querySelector('.gf-shop-search');next.focus();};
 const items=(data[shopTab]||[]).filter(i=>String(i.name||'').toLowerCase().includes(shopSearch.toLowerCase())),pages=Math.max(1,Math.ceil(items.length/16));shopPage=Math.min(shopPage,pages-1);
 const grid=el('div',null,{display:'grid',gridTemplateColumns:'repeat(2,minmax(0,1fr))',gridTemplateRows:'repeat(8,48px)',gap:'5px'});
 const colors={base:'#ddd',common:'#ddd',dormant:'#72d66a',uncommon:'#72d66a',awakened:'#69aaff',rare:'#69aaff',empowered:'#bd8af2',epic:'#bd8af2',transcendent:'#f3bd55',legendary:'#f3bd55',relic:'#ef6969'};
 if(!items.length)el('p','No matching items.',{color:'#9aa3af'},grid);
 for(let i=0;i<16;i++){const item=items[shopPage*16+i];const row=el('div',null,{display:'flex',alignItems:'center',gap:'7px',minWidth:'0',padding:'4px',border:'1px solid #514a37',background:'#141a22',borderRadius:'3px'},grid);if(!item){row.style.opacity='.35';continue;}
 const rarity=colors[String(item.rarity||'base').toLowerCase()]||'#ddd';const icon=el('div','?',{flex:'0 0 40px',height:'40px',position:'relative',display:'grid',placeItems:'center',border:'1px solid '+rarity,background:'#101410',color:'#8d826b'},row);const raw=String(item.icon||'').trim().replace(/^\/+/, '');if(/^(icons|images)\/[a-zA-Z0-9_./ -]+\.(png|webp|jpg|jpeg|gif)$/i.test(raw)&&!raw.includes('..')){const img=el('img',null,{position:'absolute',inset:'0',width:'100%',height:'100%',objectFit:'contain',background:'#101410'},icon);img.alt=item.name;img.onerror=()=>img.remove();img.src='/'+raw;}
 const info=el('div',null,{flex:'1',minWidth:'0'},row);el('div',item.name,{color:rarity,fontSize:'14px',overflowWrap:'anywhere'},info);el('div',Number(item.price).toLocaleString()+' g · '+(shopTab==='sell'?'×'+item.quantity:item.kind==='base'?'Equipment':'Stock '+item.stock),{fontSize:'11px',color:'#d7b56d'},info);row.dataset.rarity=item.rarity||'base';row.title=[item.name,item.rarity,item.description,item.itemLevel?'Item level '+item.itemLevel:'',item.baseAttack?'Attack +'+item.baseAttack:'',item.baseDefense?'Defense +'+item.baseDefense:'',item.kind==='base'?'Rarity and affixes revealed on purchase':''].filter(Boolean).join('\n');
 row.className='gf-shop-item';row.style.cursor='context-menu';row.title+='\n'+Number(item.price).toLocaleString()+' Gold · Right-click to buy';row.oncontextmenu=e=>{e.preventDefault();if(Number(item.stock)<1&&item.kind!=='base'){note('Out of stock');return;}if(Number(item.price)>Number(data.gold)){note('Not enough gold');return;}transact('buy',item);};row.tabIndex=0;row.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();row.oncontextmenu(e);}};}

 const foot=el('div',null,{display:'flex',justifyContent:'space-between',alignItems:'center',marginTop:'10px',gap:'8px'});button('Back',()=>interactNPC(n),foot);const nav=el('div',null,{display:'flex',alignItems:'center',gap:'10px'},foot);button('‹',()=>{shopPage--;renderShop(n,serviceId,data);},nav,shopPage===0);el('span','Page '+(shopPage+1)+' / '+pages,{fontSize:'12px'},nav);button('›',()=>{shopPage++;renderShop(n,serviceId,data);},nav,shopPage>=pages-1);button('Close',closeNPC,foot);
 window.GFCharacterPanels?.b?.refresh?.();window.dispatchEvent(new CustomEvent('guildforge:player-updated',{detail:{reason:'shop'}}));
}
// Default NPC sprite height in world pixels. Override in animation.json.
const NPC_DISPLAY_HEIGHT = 96;
const npcArtCache=new Map();
function loadNPCArt(url){
 if(!npcArtCache.has(url))npcArtCache.set(url,(async()=>{
  const im=await imageAt(url),texture=PIXI.Texture.from(im);
  if(!url.includes('/npcs/'))return {frames:[texture],fps:1};
  const metadataURL=url.slice(0,url.lastIndexOf('/')+1)+'animation.json';
  const response=await fetch(metadataURL,{cache:'no-store'});
  if(response.status===404 && !/idle-/i.test(url) && im.width===im.height)return {frames:[texture],fps:1};
  if(!response.ok)throw Error(`NPC metadata ${metadataURL}: HTTP ${response.status}`);
  const raw=await response.json();
  const cfg=raw.animations?.['idle-south']??raw.animations?.idleSouth??raw.animations?.idle?.south??raw.animations?.idle??raw['idle-south']??raw.idle??raw;
  // Guildforge default: 5 columns by 5 rows, row-major playback.
  const explicitW=cfg.frameWidth??cfg.frame_width??raw.frameWidth??raw.frame_width;
  const explicitH=cfg.frameHeight??cfg.frame_height??raw.frameHeight??raw.frame_height;
  const cols=Number(cfg.columns??raw.columns??(explicitW!=null?im.width/Number(explicitW):5));
  const rows=Number(cfg.rows??raw.rows??(explicitH!=null?im.height/Number(explicitH):5));
  const w=Number(explicitW??im.width/cols),h=Number(explicitH??im.height/rows);
  const n=Number(cfg.frameCount??cfg.frame_count??cfg.frames??raw.frameCount??raw.frames??cols*rows);
  const fps=Number(cfg.fps??raw.fps??12);
  if(![w,h,n,cols,rows].every(v=>Number.isInteger(v)&&v>0)||n>64||!Number.isFinite(fps)||fps<=0||fps>30||w*cols!==im.width||h*rows!==im.height||n>cols*rows)throw Error(`Invalid NPC sheet ${url}: image ${im.width}x${im.height}, grid ${cols}x${rows}, frame ${w}x${h}, count ${n}, fps ${fps}. Metadata: ${JSON.stringify(raw)}`);
  return {frames:Array.from({length:n},(_,i)=>new PIXI.Texture(texture.baseTexture,new PIXI.Rectangle((i%cols)*w,Math.floor(i/cols)*h,w,h))),fps,displayHeight: Number(cfg.displayHeight??raw.displayHeight??NPC_DISPLAY_HEIGHT)};
 })().catch(e=>{npcArtCache.delete(url);throw e;}));
 return npcArtCache.get(url);
}
// Keep NPC titles below names and quest markers above both.
function positionNPCLabels(c, height) {
    c.npcDisplayHeight = height;
    c.titleLabel.y = -height - 6;
    const titleOffset = c.titleLabel.visible ? c.titleLabel.height + 2 : 0;
    c.nameLabel.y = -height - 6 - titleOffset;
    c.questMarker.y = c.nameLabel.y - 17;
}
function updateNPCTitle(c, n) {
    const title = String(n.title ?? '').trim();
    if (c.titleLabel.text !== title) c.titleLabel.text = title;
    c.titleLabel.visible = Boolean(title);
    positionNPCLabels(c, c.npcDisplayHeight || 64);
}
function refreshNPCArt(c,n){
 const raw=typeof n.image==='string'?n.image.trim():'';
 const url=raw?'/'+raw.replace(/^\/+/, '').replace(/^public\//,''):'';
 if(c.artURL!==url||c.npcScale!==(n.scale||1)){c.npcScale=n.scale||1;c.artURL=url;c.idle=null;c.art.visible=false;c.primitive.visible=true;c.artRetry=0;c.artPending=false;positionNPCLabels(c,64);}
 if(c.idle||c.artPending||performance.now()<(c.artRetry||0))return;
 if(!/^\/world-v3\/assets\/[a-zA-Z0-9_./-]+\.png$/i.test(url)||url.includes('..')){c.artRetry=performance.now()+5000;console.warn('NPC invalid image path',n.name,raw);return;}
 c.artPending=true;
 loadNPCArt(url).then(data=>{if(c.destroyed||c.artURL!==url)return;c.art.texture=data.frames[0];
    const baseHeight = Number.isFinite(data.displayHeight) && data.displayHeight > 0 ? data.displayHeight : NPC_DISPLAY_HEIGHT;
    const height = (n.scale||1) * baseHeight * (String(n.name).trim().toLowerCase() === "garrick" ? 1.15 : 1);
    c.art.height = height;
    c.art.width = height * c.art.texture.width / Math.max(1, c.art.texture.height);
    positionNPCLabels(c,height);
    c.art.visible=true;c.primitive.visible=false;c.idle={art:c.art,...data,phase:Math.random()*data.frames.length};}).catch(e=>{if(!c.destroyed&&c.artURL===url){c.artRetry=performance.now()+5000;console.warn('NPC art failed',n.name,url,e);}}).finally(()=>{if(!c.destroyed&&c.artURL===url)c.artPending=false;});
}
function animateNPCs(t){for(const c of npcSprites.values()){const a=c.idle;if(!a||a.frames.length<2||!c.renderable)continue;const f=a.frames[Math.floor(t*a.fps/1000+a.phase)%a.frames.length];if(a.art.texture!==f)a.art.texture=f;}}
let permanentNPCs=[],escortNPC=null;function updateNPCs(rows){permanentNPCs=rows;renderNPCSnapshot();}function renderNPCSnapshot(){const rows=escortNPC?[...permanentNPCs.filter(n=>!((escortNPC.defenseNpcId!=null||escortNPC.title==='Examining the ruins')&&n.name===escortNPC.name&&Math.hypot(n.x-escortNPC.x,n.y-escortNPC.y)<10)),escortNPC]:permanentNPCs;npcRows=rows.filter(n=>n!==escortNPC);const seen=new Set();for(const n of rows){seen.add(n.id);let c=npcSprites.get(n.id);if(!c){c=new PIXI.Container();const g=new PIXI.Graphics();g.beginFill(0x6e7755).drawRoundedRect(-15,-48,30,48,8).endFill().beginFill(0xd3b58a).drawCircle(0,-52,11).endFill();c.addChild(g);c.primitive=g;c.art=new PIXI.Sprite(PIXI.Texture.EMPTY);c.art.anchor.set(.5,1);c.art.visible=false;c.addChild(c.art);const label=new PIXI.Text(n.name,{fontSize:13,fill:0xb9e5a0,stroke:0x181818,strokeThickness:3});label.anchor.set(.5,1);label.y=-70;c.addChild(label);c.nameLabel=label;const titleLabel=new PIXI.Text('',{fontSize:11,fill:0xaaaaaa,stroke:0x181818,strokeThickness:3});titleLabel.anchor.set(.5,1);titleLabel.visible=false;c.addChild(titleLabel);c.titleLabel=titleLabel;const marker=new PIXI.Text('',{fontSize:28,fontWeight:'bold',fill:0xffd34e,stroke:0x30291d,strokeThickness:4});marker.anchor.set(.5,1);marker.y=-87;marker.visible=false;c.addChild(marker);c.questMarker=marker;entities.addChild(c);npcSprites.set(n.id,c);}updateNPCTitle(c,n);refreshNPCArt(c,n);const state=n.questIndicator;const marker=c.questMarker;marker.visible=!!state;marker.text=state==='ready'||state==='active'?'?':'!';marker.style.fill=state==='ready'||state==='available'?0xffd34e:0x999999;c.position.set(n.x,n.y);c.zIndex=n.y;}for(const [id,c] of npcSprites)if(!seen.has(id)){c.destroy({children:true});npcSprites.delete(id);}}
const mobs=new Map();let selectedMob=null;const floats=[];let aim=null,mouse=null;const indicator=new PIXI.Graphics();world.addChild(indicator);window.GFPrepareAbility=(slot,spell)=>{if(escapeMenu.open)return;aim={slot,spell};};window.GFCancelAbility=()=>{aim=null;indicator.clear();};canvas.addEventListener("mousemove",e=>{mouse=[e.clientX,e.clientY];});canvas.addEventListener("mouseleave",()=>{mouse=null;});
const loot=new Map(),lootColors={common:0xdddddd,uncommon:0x65cb60,rare:0x519af5,epic:0xb16bea,legendary:0xefa83e,base:0xdddddd,dormant:0x65cb60,awakened:0x519af5,empowered:0xb16bea,transcendent:0xefa83e,relic:0xed5c55};
let showLoot=false;const lootNotice=document.createElement('div');Object.assign(lootNotice.style,{position:'fixed',top:'22%',left:'50%',transform:'translateX(-50%)',color:'#f3d59a',background:'#171b18dd',padding:'6px 12px',borderRadius:'4px',pointerEvents:'none',zIndex:45,display:'none'});document.body.append(lootNotice);let lootTimer;
function removeLoot(id){const d=loot.get(id);if(d){d.sprite.destroy({children:true});loot.delete(id);}}
const lootFXTiers={gold:0,common:0,base:0,uncommon:1,dormant:1,rare:2,awakened:2,epic:3,empowered:3,legendary:4,transcendent:4,relic:5};
// Reuse item artwork textures across ground drops; missing artwork retains the FX marker.
const lootArtCache=new Map();
function syncLootArt(d,p){
 const raw=String(p.icon||p.itemIcon||p.item_icon||p.image||p.item?.icon||'').trim().replace(/^\/+/, '');
 const url=/^(icons|images)\/[a-zA-Z0-9_./ -]+\.(png|webp|jpg|jpeg|gif)$/i.test(raw)&&!raw.includes('..')?'/'+raw:'';
 if(d.artUrl===url)return;d.artUrl=url;d.art.visible=false;
 if(!url)return;
 if(!lootArtCache.has(url))lootArtCache.set(url,imageAt(url).then(im=>PIXI.Texture.from(im)).catch(()=>null));
 lootArtCache.get(url).then(texture=>{
  if(!texture||loot.get(p.id)!==d||d.artUrl!==url)return;
  const category=String(p.category||p.type||p.item?.type||'').toLowerCase();
  const size=/weapon|sword|staff|bow|axe|mace|dagger/.test(category)?48:/armor|shield|relic/.test(category)?40:/material|potion|gold|consumable/.test(category)?28:36;
  d.art.texture=texture;d.art.scale.set(size/Math.max(1,texture.width,texture.height));d.art.visible=true;
 });
}
function updateLoot(rows){const seen=new Set();for(const p of rows){seen.add(p.id);let d=loot.get(p.id);if(!d){const c=new PIXI.Container(),g=new PIXI.Graphics(),color=(p.rarity==='gold'?0xffd45c:lootColors[p.rarity])||0xdddddd; c.addChild(g);const art=new PIXI.Sprite(PIXI.Texture.EMPTY);art.anchor.set(.5,1);art.rotation=-.18;art.visible=false;c.addChild(art);const label=new PIXI.Text('',{fontSize:11,fill:color,stroke:0x111111,strokeThickness:3});label.anchor.set(.5,1);label.y=22;label.visible=false;c.addChild(label);c.position.set(p.x,p.y);c.zIndex=p.y;entities.addChild(c);d={sprite:c,label,art,fx:g,fxBorn:performance.now(),fxSeed:Math.random()*6.28};loot.set(p.id,d);}Object.assign(d,p);syncLootArt(d,p);d.sprite.position.set(p.x,p.y);d.sprite.zIndex=p.y;d.sprite.alpha=p.allowed?1:.55;}for(const id of loot.keys())if(!seen.has(id))removeLoot(id);}
function animateLootFX(d,t){
 const g=d.fx,k=lootFXTiers[d.rarity]??0,c=d.rarity==='gold'?0xffd45c:(lootColors[d.rarity]||0xdddddd),age=Math.max(0,(t-d.fxBorn)/1000),u=t/1000+d.fxSeed,r=13+k*4,h=20+k*24,pulse=.85+.15*Math.sin(u*2.8);
 g.clear();g.lineStyle(0);
 for(let j=8;j>=1;j--){const f=j/8;g.beginFill(c,.032*pulse).drawEllipse(0,0,r*f*1.8,r*f*.65).endFill();}
 if(k>0){for(let j=0;j<24;j++){const f=j/24,w=(2+k*1.2)*(1-f*.65);g.beginFill(c,.24*Math.pow(1-f,1.5)*pulse).drawRect(-w,-h*(j+1)/24,w*2,h/24+.5).endFill();g.beginFill(0xfff5df,.18*(1-f)*pulse).drawRect(-.8,-h*(j+1)/24,1.6,h/24+.5).endFill();}}
 for(let j=0;j<(k>=3?2:1);j++){const f=(u*.55+j*.5)%1;g.lineStyle(1,c,(1-f)*.65).drawEllipse(0,0,r*(.5+f),r*(.19+f*.38));}
 if(k>=3){g.lineStyle(1,c,.6*pulse).drawEllipse(0,0,r,r*.38);for(let j=0;j<8;j++){const a=u*.55+j*Math.PI/4;g.moveTo(Math.cos(a)*r*.8,Math.sin(a)*r*.3).lineTo(Math.cos(a)*r*1.13,Math.sin(a)*r*.43);}}
 g.lineStyle(0);const count=5+k*5;for(let j=0;j<count;j++){const f=(u*(.38+(j%5)*.07)+j*.618)%1,a=j*2.399+u*(k>=3?1.5:.55),rr=r*(.35+(j%7)*.09)*(1-f*.65),px=Math.cos(a)*rr,py=Math.sin(a)*rr*.38-f*h,alpha=Math.sin(f*Math.PI)*.85;g.beginFill(c,alpha*.18).drawCircle(px,py,3).endFill();g.beginFill(c,alpha).drawCircle(px,py,.8+(j%3)*.35).endFill();if(k>=3&&j%7===0){g.lineStyle(1,c,alpha).moveTo(px-3,py).lineTo(px+3,py).moveTo(px,py-4).lineTo(px,py+4);g.lineStyle(0);}}
 const bounce=age<.65?Math.abs(Math.sin(age*13))*(1-age/.65)*19:Math.sin(u*2.5)*1.2;
 if(d.art.visible){g.beginFill(0x101510,.6).drawEllipse(0,3,Math.max(8,d.art.width*.35),5).endFill();d.art.position.set(0,2-bounce);}else{
 g.beginFill(0x101510,.6).drawEllipse(0,3,7,3).endFill();g.beginFill(c,.2).drawCircle(0,-4-bounce,7).endFill();g.beginFill(c,.95).drawPolygon([0,-10-bounce,5,-4-bounce,0,2-bounce,-5,-4-bounce]).endFill();g.beginFill(0xffffff,.8).drawPolygon([0,-10-bounce,2,-4-bounce,-3,-4-bounce]).endFill();
 }
 if(age<.65){const f=age/.65;g.lineStyle(2,c,(1-f)*.8).drawEllipse(0,0,r*(.5+f*1.5),r*(.2+f*.6));g.lineStyle(0);}
}
function lootAt(wx,wy){let best=null,dist=Infinity;for(const d of loot.values()){const n=Math.hypot(wx-d.x,wy-d.y+12);if((n<28||(d.art.visible&&Math.abs(wx-d.x)<d.art.width/2+8&&wy>=d.y-d.art.height-22&&wy<=d.y+8))&&n<dist){best=d;dist=n;}}return best;}
// Use the same hit tests as world interaction; update only when the cursor changes.
let gfLastCursor='';
function updateWorldCursor(){
 let next=gfCursorDefault;
 if(mouse&&!halted&&!combat&&!escapeMenu.open && !bigMap.open && !window.GFTradeOpen){
  if(aim)next='crosshair';
  else {const wx=x+mouse[0]-vw/2,wy=y+mouse[1]-vh/2;
   if(npcRows.some(n=>Math.hypot(wx-n.x,wy-n.y+30)<36)||playerAt(wx,wy)||treasureRows.some(c=>chestHit(c,wx,wy))||lootAt(wx,wy)||[...mobs.values()].some(m=>!m.dead&&Math.hypot(wx-m.sprite.x,wy-m.sprite.y+30)<36)||gatherRows.some(r=>!r.empty&&permanentResources.has(r.id)&&!resourceState.has(r.id)&&Math.abs(wx-r.x)<(r.width||80)/2&&wy>=r.y-(permanentResources.get(r.id)?.height||r.width||80)&&wy<=r.y))next=gfCursorPointer;
  }
 }
 if(next!==gfLastCursor){gfLastCursor=next;canvas.style.setProperty('--gf-world-cursor',next);}
}
function drawLoot(t){const hover=mouse&&lootAt(x+mouse[0]-vw/2,y+mouse[1]-vh/2);for(const d of loot.values()){if(d.sprite.renderable)animateLootFX(d,t);d.label.visible=showLoot||hover===d;if(d.label.visible){const seconds=Math.max(0,Math.ceil((d.reservedUntil-Date.now())/1000));const text=d.name+' ×'+d.qty+(seconds?' • '+(d.allowed?'Yours':'Reserved')+' '+seconds+'s':' • Public');if(d.label.text!==text)d.label.text=text;}}}
addEventListener('keydown',e=>{if(e.key==='Alt'){showLoot=true;e.preventDefault();}});addEventListener('keyup',e=>{if(e.key==='Alt')showLoot=false;});addEventListener('blur',()=>showLoot=false);
function clearMobs(){for(const m of mobs.values())m.sprite.destroy({children:true});mobs.clear();}
const creatureAnimations={11:{frames:Array.from({length:6},(_,i)=>PIXI.Texture.from('/world-v3/assets/slime/'+i+'.png'))}};
function animateCreature(m,dt){if(m.rig){animateSpiderRig(m.rig,m,dt);return;}if(!m.animation)return;const a=m.art,frames=m.animation.frames,now=performance.now();let frame=0,scaleX=1,scaleY=1,offset=0,alpha=1;m.clock=(m.clock||0)+dt;const moving=Math.hypot(m.tx-m.sprite.x,m.ty-m.sprite.y)>1.5;m.moveBlend=(m.moveBlend||0)+((moving?1:0)-(m.moveBlend||0))*(1-Math.exp(-dt*10));m.hopPhase=((m.hopPhase||0)+dt*2.2)%1;if(m.dead){const t=(now-m.deathStart)/1000;frame=t<.25?4:5;alpha=Math.max(0,1-Math.max(0,t-.45)/.5);}else if(now<m.attackEnd){const t=(now-m.attackStart)/1000;frame=t<.12?1:t<.32?3:0;}else{const hop=Math.sin(Math.PI*m.hopPhase),pulse=Math.cos(2*Math.PI*m.hopPhase),blend=m.moveBlend;scaleX=1+blend*.12*pulse-(1-blend)*Math.sin(m.clock*3)*.025;scaleY=1-blend*.16*pulse+(1-blend)*Math.sin(m.clock*3)*.045;offset=-hop*hop*7*blend;}if(frames[frame].baseTexture.valid){a.texture=frames[frame];a.width=64*scaleX;a.height=64*scaleY;}a.y=offset;a.alpha=alpha;}

function affixColor(s){return /^#[0-9a-f]{6}$/i.test(s||'')?parseInt(s.slice(1),16):0xffffff;}
function updateVariantFX(m,p){const v=p.variant,key=JSON.stringify(v);if(m.variantKey===key)return;m.variantKey=key;m.variant=v;if(!m.variantFx&&v){m.variantFx=new PIXI.Graphics();m.sprite.addChildAt(m.variantFx,m.sprite.getChildIndex(m.label));}m.variantFx?.clear();m.sprite.scale.set(v?.scale||1);m.art.tint=affixColor(v?.tint);m.label.style.fill=v?affixColor(v.color):0xffe1b5;m.label.text=p.name+' · '+p.level;}
function animateVariantFX(m){
 const v=m.variant,g=m.variantFx;if(!g)return;g.clear();if(!v||v.effect==='none'||m.targetData?.hp<=0||!m.sprite.renderable)return;
 const t=performance.now()/1000+(Number(m.targetData?.id)||0)*.173,c=affixColor(v.color),k=Math.max(0,Math.min(2,Number(v.intensity??1))),A=a=>Math.max(0,Math.min(1,a*k));if(!k)return;
 const id=Number(v.id),moving=Math.hypot(m.tx-m.sprite.x,m.ty-m.sprite.y)>1.5;
 const line=(w,col,a)=>g.lineStyle(w,col,A(a));const fill=(col,a)=>g.lineStyle(0).beginFill(col,A(a));
 const spark=(x,y,col,a,r)=>fxSpark(g,x,y,col,A(a),r);
 for(let i=0;i<4;i++)fill(c,.035).drawEllipse(0,-3,33-i*5,12-i*1.5).endFill();
 if(v.effect==='pulse'){
  if(id===1){for(let i=0;i<3;i++){const f=(t*.8+i/3)%1;line(1.8,c,(1-f)*(moving?.65:.23)).drawEllipse(0,-2,22+f*28,8+f*12);}for(let i=0;i<8;i++){const f=(t*.8+i/8)%1,a=i*2.4;fill(c,(1-f)*(moving?.35:.1)).drawCircle(Math.cos(a)*(20+f*24),-3+Math.sin(a)*9-f*9,2+f*4).endFill();}}
  else {for(let i=0;i<4;i++){const a=t*.9+i*Math.PI/2,x=Math.cos(a)*32,y=-28+Math.sin(a)*17;line(3,c,.65).moveTo(x-7,y+9).lineTo(x+1,y-4).lineTo(x+5,y-12);line(1,0xffb6a0,.8).moveTo(x-7,y+9).lineTo(x+5,y-12);}line(2,c,.55+.2*Math.sin(t*5)).drawEllipse(0,-3,31,12);}
 }else if(v.effect==='embers'){
  for(let i=0;i<15;i++){const f=(t*.9+i/15)%1,a=i*2.399,x=Math.cos(a+t*.4)*(29-f*9),y=-8-f*68;fill(c,Math.sin(f*Math.PI)*.48).drawPolygon([x-3,y+5,x-4,y-2,x+1,y-10,x+4,y-1,x+2,y+5]).endFill();spark(x,y,c,Math.sin(f*Math.PI)*.85,1.7);}
 }else if(v.effect==='shield'){
  for(let i=0;i<5;i++){const a=t*.7+i*Math.PI*2/5,x=Math.cos(a)*35,y=-31+Math.sin(a)*13;const pts=[x,y-13,x+9,y-7,x+8,y+7,x,y+13,x-8,y+7,x-9,y-7];g.lineStyle(1.5,c,A(.8)).beginFill(c,A(.15)).drawPolygon(pts).endFill();line(1,0xffffff,.35).moveTo(x,y-10).lineTo(x+6,y-5);}
 }else if(v.effect==='wind'){
  for(let i=0;i<9;i++){const f=(t*1.6+i/9)%1,a=i*2.4+t*.7,x=Math.cos(a)*36,y=-10-f*48;line(1.8,c,Math.sin(f*Math.PI)*(moving?.9:.5)).moveTo(x-19,y+4).quadraticCurveTo(x-6,y-4,x+8,y);}
 }else if(v.effect==='mist'){
  for(let i=0;i<10;i++){const f=(t*.55+i/10)%1,a=i*2.399+t,x=Math.cos(a)*30,y=-8-f*52;fill(c,Math.sin(f*Math.PI)*.12).drawCircle(x,y,5+f*8).endFill();if(id===6){line(2,c,Math.sin(f*Math.PI)*.85).moveTo(x-4,y).lineTo(x+4,y).moveTo(x,y-4).lineTo(x,y+4);}else{fill(c,Math.sin(f*Math.PI)*.85).drawPolygon([x,y-7,x+4,y,x+3,y+4,x-3,y+4,x-4,y]).endFill();}}
 }else if(v.effect==='runes'){
  line(2,c,.75).drawEllipse(0,-72,24,7);line(1,0xffffff,.45).drawEllipse(0,-72,19,5);for(let i=0;i<5;i++){const a=t*.7+i*Math.PI*2/5,x=Math.cos(a)*36,y=-30+Math.sin(a)*20;line(1.5,c,.85).drawPolygon([x,y-7,x+5,y,x,y+7,x-5,y]);line(1,c,.7).moveTo(x-3,y).lineTo(x+3,y);spark(x,y,c,.4,1);}
 }else if(v.effect==='sparkle'){
  for(let i=0;i<12;i++){const f=(t*.55+i/12)%1,a=i*2.399+t*.6,x=Math.cos(a)*36,y=-5-f*70;if(id===10&&i%2===0){g.lineStyle(1,0xffdc75,A(.8)).beginFill(0xc99737,A(Math.sin(f*Math.PI)*.85)).drawEllipse(x,y,4,5).endFill();line(1,0xffe5a0,.7).moveTo(x,y-3).lineTo(x,y+3);}else{spark(x,y,c,Math.sin(f*Math.PI)*.95,2.5);line(1,c,Math.sin(f*Math.PI)*.8).moveTo(x-5,y).lineTo(x+5,y).moveTo(x,y-5).lineTo(x,y+5);}}
 }else{for(let i=0;i<8;i++){const f=(t*.5+i/8)%1;spark(Math.cos(i*2.4+t)*28,-f*60,c,Math.sin(f*Math.PI)*.7,1.5);}}
 g.lineStyle(0);
}
function updateMobs(rows){const seen=new Set();for(const p of rows){seen.add(p.id);let m=mobs.get(p.id);if(!m){const c=new PIXI.Container();const image=typeof p.image==='string'&&/^\/?images\//.test(p.image)?'/'+p.image.replace(/^\//,''):'/images/default_creature.png';const sprite=PIXI.Sprite.from(image);sprite.anchor.set(.5,1);sprite.width=64;sprite.height=64;c.addChild(sprite);const label=new PIXI.Text(p.name+' · '+p.level,{fontSize:11,fill:0xffe1b5,stroke:0x191919,strokeThickness:3});label.anchor.set(.5,1);label.y=-70;c.addChild(label);const hp=new PIXI.Graphics();hp.beginFill(0x241c1c).drawRect(-23,-68,46,4).endFill().beginFill(0xb74638).drawRect(-22,-67,44,2).endFill();c.addChild(hp);c.position.set(p.x,p.y);entities.addChild(c);const ring=new PIXI.Graphics();ring.lineStyle(2,0xffd27a).drawEllipse(0,-3,24,10);c.addChildAt(ring,0);m={sprite:c,art:sprite,label,animation:creatureAnimations[p.speciesId],tx:p.x,ty:p.y,hp,ring,attackEnd:0};if(Number(p.speciesId)===13)m.rig=createSpiderRig(PIXI,sprite);mobs.set(p.id,m);}if(m.animation||m.rig){const now=performance.now();if(p.hp<=0){if(!m.dead)m.deathStart=now-(p.deathAge||0);m.dead=true;}else{m.dead=false;if(p.attackAge<550){const start=now-p.attackAge;if(!m.attackStart||start>m.attackStart+200){m.attackStart=start;m.attackEnd=start+550;}}}m.label.visible=!m.dead;m.hp.visible=!m.dead;if(m.dead&&selectedMob===p.id)selectedMob=null;}if(p.effect==='violet_corruption'){m.art.width=m.art.height=106;m.art.tint=0xc18aff;m.label.y=-112;m.label.style.fill=0xe2b4ff;m.label.text='◆ '+p.name+' · '+p.level;if(!m.corruption){m.corruption=new PIXI.Graphics();m.sprite.addChildAt(m.corruption,0);}}if(p.effect!=='violet_corruption')updateVariantFX(m,p);m.targetData=p;m.tx=p.x;m.ty=p.y;m.rooted=p.rooted;m.slowed=p.slowed;m.hp.clear().beginFill(0x241c1c).drawRect(-23,-68,46,4).endFill().beginFill(0xb74638).drawRect(-22,-67,44*Math.max(0,Math.min(1,p.hp/p.maxhp)),2).endFill();if(m.corruption){m.hp.y=-42;}m.ring.visible=!m.dead&&p.id===selectedMob;if(!m.debuff){m.debuff=new PIXI.Text('',{fontSize:10,fill:0xa5e98c,stroke:0x111111,strokeThickness:3});m.debuff.anchor.set(.5,1);m.debuff.y=-85;m.sprite.addChild(m.debuff);}const status=[p.poisonMs>0?'Poison '+Math.ceil(p.poisonMs/1000)+'s':'',p.armorMs>0?'Armor ↓ '+Math.ceil(p.armorMs/1000)+'s':''].filter(Boolean).join(' · ');if(m.debuff.text!==status)m.debuff.text=status;m.debuff.visible=!m.dead;}for(const [id,m] of mobs)if(!seen.has(id)){m.sprite.destroy({children:true});mobs.delete(id);if(selectedMob===id)selectedMob=null;}}
function animateMobs(dt){for(let i=floats.length-1;i>=0;i--){const f=floats[i];f.life-=dt;f.s.y-=dt*35;f.s.alpha=Math.min(1,f.life*2);if(f.life<=0){f.s.destroy();floats.splice(i,1);}}const a=1-Math.exp(-dt*12);for(const m of mobs.values()){const s=m.sprite;s.x+=(m.tx-s.x)*a;s.y+=(m.ty-s.y)*a;s.zIndex=s.y;animateCreature(m,dt);animateVariantFX(m);if(m.corruption){const g=m.corruption,p=m.targetData,t=performance.now()/1000,enrage=p.hp/p.maxhp<.3;g.clear();g.lineStyle(2,0xb45cff,.65).beginFill(0x6920a8,.18).drawEllipse(0,-4,43,18).endFill();for(let i=0;i<12;i++){const f=(t*.5+i/12)%1,a=i*2.399+t;fxSpark(g,Math.cos(a)*43,-f*90+Math.sin(a)*12,0xc060ff,Math.sin(f*Math.PI)*(enrage?1:.65),2);}const a=p.ability;if(a){const X=a.x-s.x,Y=a.y-s.y,c=0xe64d91;g.lineStyle(2,c,.9).beginFill(c,.22);if(a.kind===2)g.drawCircle(X,Y,120);else if(a.kind===0)g.moveTo(X,Y).arc(X,Y,145,a.angle-Math.PI/4,a.angle+Math.PI/4).lineTo(X,Y);else{const dx=Math.cos(a.angle),dy=Math.sin(a.angle);g.drawPolygon([X-dy*55,Y+dx*55,X+dx*320-dy*55,Y+dy*320+dx*55,X+dx*320+dy*55,Y+dy*320-dx*55,X+dy*55,Y-dx*55]);}g.endFill();}}}}
const fireLayer=new PIXI.Graphics();world.addChild(fireLayer);let fireRows=[];function drawFires(t){fireLayer.clear();for(const f of fireRows){if(Number(f.expiresAt)<=Date.now())continue;fireLayer.lineStyle(1,0xe6a44b,.25).drawCircle(f.x,f.y,100);fireLayer.lineStyle(0).beginFill(0xffa52b,.12).drawCircle(f.x,f.y,35).endFill();fireLayer.lineStyle(5,0x65452c).moveTo(f.x-12,f.y+4).lineTo(f.x+12,f.y-4).moveTo(f.x-12,f.y-4).lineTo(f.x+12,f.y+4);fireLayer.lineStyle(0).beginFill(0xff7925).drawEllipse(f.x,f.y-12,9,15+3*Math.sin(t/100)).endFill().beginFill(0xffdc69).drawEllipse(f.x,f.y-8,5,9).endFill();}}
let gatherRows=[],gatherProgress=null;
function applyResourceState(s){const config=resourceRegistry[s.resourceType];const empty=resourceState.has(s.resourceId);const type=empty?config.empty:s.resourceType;const texture=type&&textures.get(type);s.visible=!!type;s.texture=texture||PIXI.Texture.WHITE;s.tint=texture?0xffffff:0x414735;s.width=(empty?config.emptyWidth:config.width)*(s.objectScale||1);s.height=s.width*s.texture.height/Math.max(1,s.texture.width);}
function updateResourceState(rows){resourceState.clear();for(const [id,until] of rows)resourceState.set(id,until);for(const s of permanentResources.values())applyResourceState(s);}
function updateGather(rows){gatherRows=rows;}
const gatherBar=new PIXI.Graphics();world.addChild(gatherBar);function drawGather(){gatherBar.clear();if(!gatherProgress)return;const f=Math.min(1,(performance.now()-gatherProgress.start)/gatherProgress.ms);gatherBar.beginFill(0x181818).drawRect(x-45,y-80,90,9).endFill().beginFill(0xc8a34b).drawRect(x-44,y-79,88*f,7).endFill();}
const treasureLayer=new PIXI.Graphics();world.addChild(treasureLayer);
let treasureRows=[];const chestSprites=new Map(),openingChests=new Map();
const chestTextures={};for(const name of ['common','common_open'])imageAt('/images/chests/'+name+'.png').then(im=>{chestTextures[name]=PIXI.Texture.from(im);}).catch(e=>console.warn('Chest texture',name,e));
function chestHit(c,wx,wy){const tex=chestTextures.common;const h=tex?72*tex.height/Math.max(1,tex.width):45;return Math.abs(wx-c.x)<=36&&wy>=c.y-h&&wy<=c.y+3.75;}
function drawTreasure(t){treasureLayer.clear();const active=new Map(treasureRows.map(c=>[c.id,c]));for(const [id,c] of openingChests){if(t-c.start>=1800){openingChests.delete(id);continue;}active.set(id,c);}for(const [id,s] of chestSprites)if(!active.has(id)){s.destroy();chestSprites.delete(id);}for(const [id,c] of active){const fx=openingChests.get(id),age=fx?Math.max(0,t-fx.start):0,opened=!!fx&&age>=450,tex=chestTextures[opened?'common_open':'common'];let s=chestSprites.get(id);if(!s){s=new PIXI.Sprite();s.anchor.set(.5,1);entities.addChild(s);chestSprites.set(id,s);}s.visible=!!tex;s.position.set(c.x+(fx&&age<450?Math.sin(age*.09)*4.5:0),c.y);s.zIndex=c.y;s.alpha=fx?Math.max(0,1-Math.max(0,age-1250)/550):1;if(tex){s.texture=tex;s.width=72*(fx&&age<450?1+.05*Math.sin(age/450*Math.PI):1);s.height=72*tex.height/Math.max(1,tex.width)*(fx&&age<450?1-.09*Math.sin(age/450*Math.PI):1);}else{treasureLayer.lineStyle(2,0x302219,s.alpha).beginFill(0x795033,s.alpha).drawRoundedRect(c.x-27,c.y-45,54,45,6).endFill();}if(opened){const f=Math.min(1,(age-450)/1200),alpha=(1-f)*s.alpha;treasureLayer.lineStyle(0);for(let i=0;i<4;i++)treasureLayer.beginFill(0xffd46a,alpha*.045).drawCircle(c.x,c.y-36,27+i*15).endFill();for(let i=0;i<18;i++){const a=i*2.399;treasureLayer.beginFill(i%2?0xffdf85:0xfff4cf,alpha).drawCircle(c.x+Math.cos(a)*(12+52.5*f),c.y-33-(30+67.5*Math.abs(Math.sin(a)))*f,2.25).endFill();}}}}

// Overhead chat is a presentation-only layer, independent of combat and movement.
const speechLayer=new PIXI.Container();world.addChild(speechLayer);
const speech=new Map();
function removeSpeech(id){const b=speech.get(id);if(b){b.view.destroy({children:true});speech.delete(id);}}
function clearSpeech(){for(const id of speech.keys())removeSpeech(id);}
function showSpeech(p){if(halted)return;const id=Number(p.playerId),self=id===Number(player.id??player.playerId??player.player_id),q=self?{x,y}:remote.get(id);if(!q||Math.hypot(q.x-x,q.y-y)>500)return;const message=String(p.message||'').trim().slice(0,240);if(!message)return;removeSpeech(id);const view=new PIXI.Container(),text=new PIXI.Text(message,{fontFamily:'Arial',fontSize:13,fill:0xffeed2,wordWrap:true,wordWrapWidth:210,breakWords:true,align:'center',lineHeight:17});text.anchor.set(.5,1);text.y=-8;const w=text.width+20,h=text.height+16;const bg=new PIXI.Graphics();bg.lineStyle(1,0xb69a6b,.9).beginFill(0x171b18,.94).drawRoundedRect(-w/2,-h,w,h,7).endFill();bg.beginFill(0x171b18,.94).drawPolygon([-6,0,6,0,0,7]).endFill();view.addChild(bg,text);speechLayer.addChild(view);speech.set(id,{view,self,until:performance.now()+Math.min(12000,6000+message.length*25)});view.position.set(q.x,q.y-100);}
function drawSpeech(t){for(const [id,b] of speech){const q=b.self?{x,y}:remote.get(id);if(t>=b.until||!q||Math.hypot(q.x-x,q.y-y)>500){removeSpeech(id);continue;}b.view.position.set(q.x,q.y-100);b.view.alpha=Math.min(1,(b.until-t)/400);}}
await import('/world-v3/lighting.js?v=1');
const lightCanvas=document.createElement('canvas'),lightCtx=lightCanvas.getContext('2d');const lightTexture=PIXI.Texture.from(lightCanvas);const lightSprite=new PIXI.Sprite(lightTexture);lightSprite.interactive=false;app.stage.addChild(lightSprite);let lastLight=-100;let authoredLights=[];fetch('/world-v3/world-design.json',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('Lighting design unavailable');return r.json();}).then(d=>{authoredLights=(d.marks||[]).filter(q=>q.light);}).catch(console.warn);function drawEnvironmentalLighting(t,ox,oy){if(t-lastLight<33)return;lastLight=t;const w=Math.max(1,Math.ceil(vw/2)),h=Math.max(1,Math.ceil(vh/2));if(lightCanvas.width!==w||lightCanvas.height!==h){lightCanvas.width=w;lightCanvas.height=h;}const lights=authoredLights.map(q=>({...q.light,x:(q.x+q.light.dx-ox)/2,y:(q.y+q.light.dy-oy)/2,r:q.light.radius/2,seed:q.x}));GFLighting.draw(lightCtx,w,h,lights,.22,t);lightTexture.baseTexture.update();lightSprite.width=vw;lightSprite.height=vh;}
const questSparkLayer=new PIXI.Graphics();questSparkLayer.zIndex=2000000000;entities.addChild(questSparkLayer);
// Screen-space overlay: never culled or sorted behind scenery.
const outlineLayer=new PIXI.Container();outlineLayer.interactiveChildren=false;app.stage.addChild(outlineLayer);
const outlineViews=new Map(),outlineTextures=new Map();
function outlineTexture(src){
 const tex=src.texture,base=tex.baseTexture,f=tex.frame,orig=tex.orig||f,trim=tex.trim;
 const image=base.resource?.source;if(!image||!f.width||!f.height||tex.rotate)return null;
 const key=[base.uid,f.x,f.y,f.width,f.height,orig.width,orig.height,trim?.x||0,trim?.y||0].join(':');
 if(outlineTextures.has(key))return outlineTextures.get(key);
 // Draw the current atlas frame, not the entire spritesheet. Normalize to a
 // small mask so the outline is stable across different sprite resolutions.
 const ratio=Math.min(1,128/Math.max(orig.width,orig.height)),w=Math.max(1,Math.ceil(orig.width*ratio)),h=Math.max(1,Math.ceil(orig.height*ratio)),pad=5;
 const mask=document.createElement('canvas');mask.width=w;mask.height=h;const mc=mask.getContext('2d');const res=base.resolution||1;
 mc.drawImage(image,f.x*res,f.y*res,f.width*res,f.height*res,(trim?.x||0)*ratio,(trim?.y||0)*ratio,(trim?.width||orig.width)*ratio,(trim?.height||orig.height)*ratio);
 mc.globalCompositeOperation='source-in';mc.fillStyle='#fff0a0';mc.fillRect(0,0,w,h);
 const cv=document.createElement('canvas');cv.width=w+2*pad;cv.height=h+2*pad;const ctx=cv.getContext('2d');
 for(let i=0;i<16;i++){const a=i*Math.PI/8;ctx.drawImage(mask,pad+Math.cos(a)*3,pad+Math.sin(a)*3);}
 ctx.globalCompositeOperation='destination-out';ctx.drawImage(mask,pad,pad);ctx.globalCompositeOperation='source-over';
 const out={texture:PIXI.Texture.from(cv),w,h,pad};outlineTextures.set(key,out);return out;
}
// Cache small alpha masks per texture/frame; transparent padding does not occlude.
const occlusionMasks=new WeakMap();
function occlusionMask(tex){
 if(!tex?.baseTexture?.valid||tex===PIXI.Texture.WHITE||tex.rotate)return null;
 const f=tex.frame,o=tex.orig||f,tr=tex.trim,b=tex.baseTexture,img=b.resource?.source;
 if(!img||!o.width||!o.height)return null;
 const key=[b.uid,f.x,f.y,f.width,f.height,o.width,o.height,tr?.x,tr?.y,tr?.width,tr?.height].join(':');
 const cached=occlusionMasks.get(tex);if(cached?.key===key)return cached.mask;
 try{const ratio=Math.min(1,96/Math.max(o.width,o.height)),w=Math.max(1,Math.ceil(o.width*ratio)),h=Math.max(1,Math.ceil(o.height*ratio));
 const cv=document.createElement('canvas');cv.width=w;cv.height=h;const ctx=cv.getContext('2d',{willReadFrequently:true}),res=b.resolution||1;
 ctx.drawImage(img,f.x*res,f.y*res,f.width*res,f.height*res,(tr?.x||0)*w/o.width,(tr?.y||0)*h/o.height,(tr?.width||o.width)*w/o.width,(tr?.height||o.height)*h/o.height);
 const rgba=ctx.getImageData(0,0,w,h).data,alpha=new Uint8Array(w*h);for(let i=0;i<alpha.length;i++)alpha[i]=rgba[i*4+3];
 const mask={w,h,alpha};occlusionMasks.set(tex,{key,mask});return mask;
 }catch(e){occlusionMasks.set(tex,{key,mask:null});return null;}
}
function actualOcclusion(actor,src,r,scenery){
 const candidates=[];for(const s of scenery){if(s.parent!==entities||s.zIndex<=actor.zIndex||s.alpha<.5)continue;
 const left=s.x-s.width*s.anchor.x+world.x,top=s.y-s.height*s.anchor.y+world.y;if(!s.rotation&&(r.x>=left+s.width||r.x+r.width<=left||r.y>=top+s.height||r.y+r.height<=top))continue;
 const q=s.getBounds();if(r.x>=q.x+q.width||r.x+r.width<=q.x||r.y>=q.y+q.height||r.y+r.height<=q.y)continue;
 const mask=occlusionMask(s.texture);if(mask)candidates.push({s,q,mask});}
 if(!candidates.length)return false;
 const a=occlusionMask(src.texture);if(!a)return false;
 const flip=src.worldTransform.a<0;let solid=0,covered=0;
 // Sample actual body pixels, not the rectangular sprite frame.
 for(let iy=0;iy<a.h;iy+=2)for(let ix=0;ix<a.w;ix+=2){if(a.alpha[iy*a.w+ix]<100)continue;solid++;
 const px=r.x+(flip?1-(ix+.5)/a.w:(ix+.5)/a.w)*r.width,py=r.y+(iy+.5)/a.h*r.height;
 for(const {s,q,mask} of candidates){if(px<q.x||px>=q.x+q.width||py<q.y||py>=q.y+q.height)continue;
 const u=(px-q.x)/q.width,v=(py-q.y)/q.height,mx=Math.min(mask.w-1,Math.floor((s.worldTransform.a<0?1-u:u)*mask.w)),my=Math.min(mask.h-1,Math.floor((s.worldTransform.d<0?1-v:v)*mask.h));
 if(mask.alpha[my*mask.w+mx]*s.alpha>=140){covered++;break;}}
 }
 return covered>=3&&covered/Math.max(1,solid)>=.06;
}
function drawPolishFX(t,ox,oy){questSparkLayer.renderable=outlineLayer.renderable=true;questSparkLayer.clear();const wanted=new Set(questPoints().map(q=>q.key).filter(Boolean));const scenery=[];for(const c of chunks.values())for(const s of c.sprites){if(s.destroyed||!s.visible||!s.renderable||s.x<ox-300||s.x>ox+vw+300||s.y<oy-300||s.y>oy+vh+600)continue;if(s.forgeInteraction&&wanted.has(s.forgeInteraction.key)){for(let i=0;i<7;i++){const f=(t/1500+i/7)%1,a=Math.sin(Math.PI*f),px=s.x+Math.sin(i*2.4+f*3)*Math.min(28,s.width*.35),py=s.y-8-f*Math.min(65,s.height);fxSpark(questSparkLayer,px,py,0xffd879,a,1.6);}}if(s.zIndex>=0&&s.height>25)scenery.push(s);}
const actors=[local,...remoteSprites.values()],active=new Set(actors);
for(const [actor,v] of outlineViews)if(!active.has(actor)){v.destroy();outlineViews.delete(actor);}
// Bounds are in screen coordinates; depth still uses the authored world ordering.
for(const actor of actors){let v=outlineViews.get(actor);if(v)v.visible=false;
 const src=actor.warden?.sprite;if(!src?.visible||!src.texture?.baseTexture?.valid||!actor.visible||actor.alpha<.5)continue;
 const r=src.getBounds();if(r.width<=0||r.height<=0||r.x+r.width<0||r.x>vw||r.y+r.height<0||r.y>vh)continue;
 const blocked=actualOcclusion(actor,src,r,scenery);
 if(!blocked)continue;
 try{const frame=outlineTexture(src);if(!frame)continue;if(!v){v=new PIXI.Sprite(frame.texture);outlineLayer.addChild(v);outlineViews.set(actor,v);}v.texture=frame.texture;const sx=r.width/frame.w,sy=r.height/frame.h;const flip=src.worldTransform.a<0;v.scale.set((flip?-1:1)*sx,sy);v.position.set(flip?r.x+r.width+frame.pad*sx:r.x-frame.pad*sx,r.y-frame.pad*sy);v.alpha=.95;v.visible=true;v.renderable=true;}catch(e){if(v)v.visible=false;if(!actor.gfOutlineError){actor.gfOutlineError=true;console.warn('Character outline unavailable',e);}}
}

}
let targetSignature="";function draw(t){const selected=mobs.get(selectedMob),p=selected?.targetData;const data=p&&p.hp>0?{id:p.id,name:p.name,level:p.level,image:p.image,hp:p.hp,maxhp:p.maxhp,status:[selected.debuff?.text,p.rooted?"Rooted":"",p.slowed?"Slowed":""].filter(Boolean).join(" · ")}:null;const signature=JSON.stringify(data);if(signature!==targetSignature){targetSignature=signature;window.dispatchEvent(new CustomEvent("gf:hostile-target",{detail:data}));}if(activeNPC&&Math.hypot(x-activeNPC.x,y-activeNPC.y)>100)closeNPC();drawFires(t);drawTreasure(t);drawGather();const ox=x-vw/2,oy=y-vh/2;stream(ox,oy,t);streamGrass(ox,oy,t);updateWater(ox,oy,t);world.position.set(-ox,-oy);animatePlayer(local,x,y,t,!!keys.shift,!!personalMount&&!caravanMounted);showMount(local,caravanMounted);showPersonalMount(local,personalMount&&!caravanMounted,t,cosmeticChoice.mounts);renderCosmetics(local,t,localCosmetics(),x,y,caravanMounted);local.alpha=1;local.position.set(x,y);local.zIndex=y;drawPlayerTitle(local,selfTitleId,t);for(const [id,s] of remoteSprites)if(!remote.has(id)){removeCosmetics(s);s.destroy({children:true});remoteSprites.delete(id);}for(const [id,p] of remote){let s=remoteSprites.get(id);if(!s){s=character(0x435c70,p.pclass??p.className??p.class);s.scale.set(PLAYER_DISPLAY_SCALE);const label=new PIXI.Text(p.name+' • Lv '+p.level,{fontFamily:'Georgia',fontSize:14,fill:0xeee0bd});label.anchor.set(.5,1);label.y=-55;s.addChild(label);entities.addChild(s);remoteSprites.set(id,s);}animatePlayer(s,p.x,p.y,t,p.sprinting,!!p.personalMount&&!p.mounted);showMount(s,p.mounted);showPersonalMount(s,p.personalMount&&!p.mounted,t,remoteCosmetics.get(Number(id))?.mounts);renderCosmetics(s,t,remoteCosmetics.get(Number(id)),p.x,p.y,p.mounted);s.alpha=1;s.position.set(p.x,p.y);s.zIndex=p.y;drawPlayerTitle(s,id,t);}for(const s of entities.children)s.renderable=s.gfGrassBatch?(s.x+s.width>=ox&&s.x<=ox+vw&&s.y+s.height>=oy&&s.y<=oy+vh):(s.x>=ox-600&&s.x<=ox+vw+600&&s.y>=oy-600&&s.y<=oy+vh+600);animateNPCs(t);drawSoulEffects(t);indicator.clear();const friendly=remote.get(friendlyTarget);if(friendly)indicator.lineStyle(2,0x8de275,.95).drawEllipse(friendly.x,friendly.y+8,23,11);if(aim&&mouse){const ax=ox+mouse[0],ay=oy+mouse[1],area=aim.spell.target_type==="all_enemies",hostile=area||aim.spell.target_type==="enemy";const cx=hostile?ax:x,cy=hostile?ay:y;const color=!hostile||Math.hypot(ax-x,ay-y)<=(directionalSpell(aim.spell)?400:300)?0xe8c477:0xe05252;const am=areaMode(aim.spell);if(am){const cone=am[0]==='cone';drawShape(indicator,am[0],cone?x:ax,cone?y:ay,am[1],Math.atan2(ay-y,ax-x),cone||Math.hypot(ax-x,ay-y)<=350?0xe8c477:0xe05252,.9);}else if([67,68,69].includes(aim.spell.id)){indicator.lineStyle(2,0x80d68b,.9).drawCircle(ax,ay,35);}else if(directionalSpell(aim.spell)){indicator.lineStyle(2,color,.8).moveTo(x,y-25).lineTo(ax,ay-25);}else indicator.lineStyle(2,color,.9).beginFill(color,.12).drawCircle(cx,cy,area?100:35).endFill();}areaLayer.clear();for(const [id,q] of areaRows){const age=t-q.started;if(age>=q.duration){areaRows.delete(id);continue;}drawShape(areaLayer,q.kind,q.x,q.y,q.radius,q.angle,q.effect==='damage'?0xe9b85c:0x80d68b,.65+.15*Math.sin(age/130));}projectileLayer.clear();for(const [id,q] of projectileRows){const elapsed=t-q.started;const distance=Math.min(q.range,Math.max(0,elapsed)*.65);const end=q.end;const px=end?end.x:q.x+q.dx*distance,py=end?end.y:q.y+q.dy*distance;const age=end?t-end.at:0;if((end&&age>110)||elapsed>q.range/.65+350){projectileRows.delete(id);continue;}const alpha=end?Math.max(0,1-age/110):1;if(spellFX.rangerProjectile?.(projectileLayer,q,px,py,t,alpha))continue;if(spellFX.elementalProjectile?.(projectileLayer,q,px,py,t,alpha))continue;const color=spellFX.color(q.spellId)??(q.kind==='poison'?0x79dc55:q.kind==='deadeye'?0xff6655:q.kind==='aimed'?0xfff4cc:q.piercing?0x8ceaff:0xffdb83);projectileLayer.lineStyle(7,0x201b13,alpha*.65).moveTo(px-q.dx*30,py-q.dy*30-25).lineTo(px,py-25);projectileLayer.lineStyle(3,color,alpha).moveTo(px-q.dx*30,py-q.dy*30-25).lineTo(px,py-25);projectileLayer.beginFill(color,alpha).drawCircle(px,py-25,4).endFill();}statusLayer.clear();const now=performance.now();if(sentinelStatus.iron>now)statusLayer.lineStyle(3,0xa78b59,.9).drawEllipse(x,y-18,22,28);if(sentinelStatus.aegis>now)statusLayer.lineStyle(3,0x8ce8a2,.9).beginFill(0x8ce8a2,.12).drawEllipse(x,y-22,30,36).endFill();for(const m of mobs.values()){if(m.rooted||m.slowed){const sx=m.sprite.x,sy=m.sprite.y;statusLayer.lineStyle(3,m.rooted?0x9c7543:0x78a85a,.9).drawEllipse(sx,sy,24,9);if(m.rooted)for(let i=-2;i<=2;i++)statusLayer.moveTo(sx+i*9,sy+5).lineTo(sx+i*5,sy-17);}}spellFX.draw(t,ox,oy,vw,vh,id=>Number(id)===Number(player.id??player.playerId??player.player_id)?{x,y}:remote.get(Number(id)));drawLoot(t);updateWorldCursor();drawSpeech(t);drawRecallFX(t);drawPolishFX(t,ox,oy);drawEnvironmentalLighting(t,ox,oy);app.render();if(t-lastMini>=33){lastMini=t;drawMinimap();}drawBigMap(t);if(t-lastHud>250){lastHud=t;const r=region(x,y);updateRegionBanner(r,t);updateRegionMusic(r);updateEnvironment(x,y,r);$('region').textContent=havenAt(x,y)?havenAt(x,y).name+' • Safe Haven':r?`${r.name} • Lv ${r.levels}`:'Ocean';$('stats').textContent=`${player.name} • Lv ${player.level} • ${Math.round(x)}, ${Math.round(y)} • ${Math.round(1000/Math.max(1,frameMs))} FPS • ${chunks.size} chunks`;}}
function frame(t){frameMs=frameMs*.9+(t-last)*.1;let dt=Math.min(.05,(t-last)/1000);last=t;animateMobs(dt);for(const p of remote.values()){const a=1-Math.exp(-dt*14);p.x+=(p.tx-p.x)*a;p.y+=(p.ty-p.y)*a;}if(manifest && t>=recallTransitionUntil && !caravanMounted && !mountPending && !combat && !halted && Math.hypot(x-confirmed[0],y-confirmed[1])<120 && !escapeMenu.open && !window.GFTradeOpen && !window.GFChatTyping && !document.querySelector("dialog[open]") && !document.activeElement?.matches?.("input,textarea,select,[contenteditable=true]")){let dx=(keys.d||keys.arrowright?1:0)-(keys.a||keys.arrowleft?1:0),dy=(keys.s||keys.arrowdown?1:0)-(keys.w||keys.arrowup?1:0);if(dx||dy)target=null;else if(target){dx=target[0]-x;dy=target[1]-y;if(Math.hypot(dx,dy)<8){target=null;dx=dy=0}}let len=Math.hypot(dx,dy);if(len){let step=Math.min((personalMount?320:keys.shift?240:160)*dt,target?len:Infinity,Math.max(0,120-Math.hypot(x-confirmed[0],y-confirmed[1]))),ax=dx/len*step,ay=dy/len*step,oldX=x,oldY=y;if(playerSegmentValid(x,y,x+ax,y))x+=ax;if(playerSegmentValid(x,y,x,y+ay))y+=ay;let moved=Math.hypot(x-oldX,y-oldY);walk+=moved/9;dist+=moved;}}draw(t);requestAnimationFrame(frame)}
// Escape menu: native modal keeps world input isolated without pausing the server.
const escapeMenu=document.createElement('dialog');escapeMenu.id='gf-escape-menu';escapeMenu.setAttribute('aria-labelledby','gf-escape-title');document.body.append(escapeMenu);
let escapePage='main',logoutPending=false;
function escapeButton(label,fn){const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=fn;escapeMenu.append(b);return b;}
function escapeRender(page='main'){
 escapePage=page;escapeMenu.replaceChildren();const h=document.createElement('h2');h.id='gf-escape-title';h.textContent=page==='recall'?'Soul Recall Animation':page==='cosmetics'?'Cosmetic Previews':cosmeticModes[page]?page[0].toUpperCase()+page.slice(1)+' Preview':page==='elemental'?'Celestial Aura Preview':page==='resonance'?'Equipment Glow Preview':page==='audio'?'Audio Settings':page==='logout'?'Leave Guildforge?':'Guildforge';escapeMenu.append(h);
 if(page==='main'){escapeButton('Resume Game',()=>escapeMenu.close());escapeButton('Audio Settings',()=>escapeRender('audio'));escapeButton('FX Quality: '+fxQuality,()=>escapeRender('fxquality'));if(resonancePreviewEnabled)escapeButton('Glow Preview: '+(resonancePreview?'+'+resonancePreview:'Off'),()=>escapeRender('resonance'));if(resonancePreviewEnabled)escapeButton('Celestial Aura: '+elementalPreview,()=>escapeRender('elemental'));if(resonancePreviewEnabled)escapeButton('Cosmetic Previews',()=>escapeRender('cosmetics'));escapeButton('Logout',()=>escapeRender('logout'));}
 if(page==='fxquality'){for(const q of ['Low','Medium','Ultra'])escapeButton(q+(q===fxQuality?' (Active)':''),()=>{fxQuality=q;try{localStorage.setItem('gf-fx-quality',q);}catch(e){}escapeRender('fxquality');});escapeButton('Back',()=>escapeRender());}
 if(page==='cosmetics'){escapeButton('Soul Recall: '+recallChoice,()=>escapeRender('recall'));for(const key of Object.keys(cosmeticModes))escapeButton(key[0].toUpperCase()+key.slice(1)+': '+cosmeticChoice[key],()=>escapeRender(key));escapeButton('Back',()=>escapeRender());}
 if(page==='recall'){for(const mode of recallModes)escapeButton(mode+(mode===recallChoice?' (Active)':''),()=>{recallChoice=mode;syncCosmetics();escapeRender('recall');});escapeButton('Preview Animation',()=>{escapeMenu.close();startRecallPreview();});escapeButton('Back',()=>escapeRender('cosmetics'));}
 if(cosmeticModes[page]){for(const mode of cosmeticModes[page]){const b=escapeButton(mode+(cosmeticChoice[page]===mode?' (Active)':''),()=>{cosmeticChoice[page]=mode;escapeMenu.close();});b.setAttribute('aria-pressed',String(cosmeticChoice[page]===mode));}escapeButton('Back',()=>escapeRender('cosmetics'));}
 if(page==='elemental'){for(const mode of ["Off", "Celestial Neon", "Celestial Dark Fantasy", "Celestial Sacred Geometry", "Celestial Clockwork", "Celestial Spectral", "Celestial Crystalline", "Celestial Ink & Shadow", "Celestial Cosmic", "Celestial Gothic Stained Glass", "Celestial Ancient Relic"]){const b=escapeButton(mode+(elementalPreview===mode?' (Active)':''),()=>{elementalPreview=mode;escapeMenu.close();});b.setAttribute('aria-pressed',String(elementalPreview===mode));}escapeButton('Back',()=>escapeRender());}
 if(page==='resonance'){
 const p=document.createElement('p');p.textContent='Temporary multiplayer visual simulation. Select a tier to return to the world.';escapeMenu.append(p);
 const colorRow=document.createElement('label');colorRow.className='gf-escape-volume';const colorName=document.createElement('span');colorName.textContent='Glow Color';const picker=document.createElement('input');picker.type='color';picker.value=resonanceColor;picker.setAttribute('aria-label','Glow color');const hex=document.createElement('output');hex.textContent=resonanceColor.toUpperCase();picker.oninput=()=>{resonanceColor=picker.value;hex.textContent=resonanceColor.toUpperCase();};colorRow.append(colorName,hex,picker);escapeMenu.append(colorRow);
 escapeButton('Reset Color',()=>{resonanceColor='#83c9ff';picker.value=resonanceColor;hex.textContent=resonanceColor.toUpperCase();});
 for(const [tier,label] of [[0,'Off'],[5,'+5 Ascended'],[10,'+10 Radiant']]){const b=escapeButton(label+(resonancePreview===tier?' (Active)':''),()=>{resonancePreview=tier;escapeMenu.close();});b.setAttribute('aria-pressed',String(resonancePreview===tier));}
 escapeButton('Back',()=>escapeRender());
 }
 if(page==='audio'){
 const audio=window.GFAudio;if(!audio){const p=document.createElement('p');p.textContent='Audio manager unavailable. Try again shortly.';escapeMenu.append(p);}else{
 const settings=audio.getState().settings;
 for(const [label,key,setter] of [['Master Volume','masterVolume','setMasterVolume'],['Music','musicVolume','setMusicVolume'],['Ambience','ambienceVolume','setAmbienceVolume'],['Sound Effects','sfxVolume','setSfxVolume']]){const row=document.createElement('label');row.className='gf-escape-volume';const name=document.createElement('span');name.textContent=label;const input=document.createElement('input');input.type='range';input.min='0';input.max='100';input.value=String(Math.round(settings[key]*100));const out=document.createElement('output');out.textContent=input.value+'%';input.oninput=()=>{audio[setter](Number(input.value)/100);out.textContent=input.value+'%';};row.append(name,out,input);escapeMenu.append(row);}
 const mute=document.createElement('label');mute.className='gf-escape-mute';const cb=document.createElement('input');cb.type='checkbox';cb.checked=settings.muted;cb.onchange=()=>audio.setMuted(cb.checked);mute.append(cb,document.createTextNode('Mute all audio'));escapeMenu.append(mute);
 }escapeButton('Back',()=>escapeRender());}
 if(page==='logout'){const p=document.createElement('p');p.textContent='Are you sure you wish to log out?';escapeMenu.append(p);const b=escapeButton('Logout',async()=>{if(logoutPending)return;logoutPending=true;for(const el of escapeMenu.querySelectorAll('button'))el.disabled=true;try{const response=await fetch('/api/logout',{method:'POST',credentials:'same-origin'});const data=await response.json();if(!response.ok||!data.success)throw new Error(data.error||'Logout failed');socket.disconnect();location.replace('/login.html');}catch(e){logoutPending=false;p.textContent=e.message||'Logout failed. Please try again.';for(const el of escapeMenu.querySelectorAll('button'))el.disabled=false;}});escapeButton('Cancel',()=>escapeRender());}
 escapeMenu.querySelector('button')?.focus();
}
escapeMenu.addEventListener('cancel',e=>{e.preventDefault();if(logoutPending)return;if(escapePage!=='main')escapeRender();else escapeMenu.close();});
escapeMenu.addEventListener('close',()=>{keys={};target=null;});
window.addEventListener('keydown',e=>{if(e.key!=='Escape'||e.repeat||e.defaultPrevented)return;if(escapeMenu.open){e.preventDefault();e.stopImmediatePropagation();if(!logoutPending){if(escapePage==='main')escapeMenu.close();else escapeRender();}return;}if(document.querySelector('dialog[open]')||(window.GFMenuOpen||window.GFTradeOpen)||window.GFChatTyping||e.target.closest?.('input,textarea,select,[contenteditable]'))return;if(aim){window.GFCancelAbility();return;}if(activeNPC){e.preventDefault();e.stopImmediatePropagation();closeNPC();return;}e.preventDefault();e.stopImmediatePropagation();keys={};target=null;escapeRender();escapeMenu.showModal();escapeMenu.querySelector('button')?.focus();},true);
escapeMenu.addEventListener('keydown',e=>e.stopPropagation());escapeMenu.addEventListener('keyup',e=>e.stopPropagation());
addEventListener('gf:menu-open',()=>{target=null;});addEventListener('focusin',e=>{if(e.target.closest?.('input,textarea,select,[contenteditable]')){keys={};target=null;}});addEventListener('gf:chat-focus',()=>{keys={};target=null;});addEventListener('keydown',e=>{if(e.defaultPrevented||escapeMenu.open||window.GFTradeOpen||document.querySelector("dialog[open]")||e.target.closest?.('input,textarea,select,[contenteditable]'))return;let k=e.key.toLowerCase();if(['w','a','s','d','arrowup','arrowdown','arrowleft','arrowright','shift'].includes(k)){if(e.target.tagName==='SELECT')return;e.preventDefault();keys[k]=true}if(k==='v'&&!e.repeat&&!window.GFChatTyping&&!halted&&!mountPending&&!pending){e.preventDefault();keys={};target=null;x=confirmed[0];y=confirmed[1];mountPending=true;socket.timeout(3000).emit('world:v3:mount-toggle',(err,r)=>{mountPending=false;if(err||!r?.ok)note(r?.reason||'Mount unavailable');});}if(k==='m'&&!e.repeat)toggle();if(k==='f'){const n=npcRows.filter(n=>Math.hypot(x-n.x,y-n.y)<=100).sort((a,b)=>Math.hypot(x-a.x,y-a.y)-Math.hypot(x-b.x,y-b.y))[0];if(n){interactNPC(n);return;}let l=landmarks.find(l=>Math.hypot(x-l.p[0],y-l.p[1])<200);note(l?l.name+' — preview landmark; entrance not connected':'No nearby landmark')}});addEventListener('keyup',e=>keys[e.key.toLowerCase()]=false);addEventListener('blur',()=>keys={});function playerAt(wx,wy){return [...remote.values()].filter(p=>Math.hypot(wx-p.x,wy-p.y+25)<38).sort((a,b)=>Math.hypot(wx-a.x,wy-a.y+25)-Math.hypot(wx-b.x,wy-b.y+25))[0];}canvas.addEventListener("contextmenu",e=>{e.preventDefault();if(halted||combat||escapeMenu.open||window.GFTradeOpen||document.querySelector("dialog[open]"))return;const q=playerAt(x+e.clientX-vw/2,y+e.clientY-vh/2);if(q){window.GFPlayerMenu?.(q,e.clientX,e.clientY);return;}const r=gatherRows.find(r=>!r.empty&&permanentResources.has(r.id)&&!resourceState.has(r.id)&&Math.abs(x+e.clientX-vw/2-r.x)<(r.width||80)/2&&y+e.clientY-vh/2>=r.y-(permanentResources.get(r.id)?.height||r.width||80)&&y+e.clientY-vh/2<=r.y);if(r){target=null;socket.emit("world:v3:gather",r.id); }});canvas.onclick=e=>{if(escapeMenu.open||window.GFTradeOpen||document.querySelector("dialog[open]")||combat||halted)return;const wx=x+e.clientX-vw/2,wy=y+e.clientY-vh/2;let best=null,dist=Infinity;for(const [id,m] of mobs){if(m.dead||m.targetData?.hp<=0)continue;const w=Math.max(64,m.art.width||64),h=Math.max(64,m.art.height||64),top=m.sprite.y+(m.art.y||0)-h;const d=Math.hypot(wx-m.sprite.x,wy-(top+h/2));if(Math.abs(wx-m.sprite.x)<=w/2+8&&wy>=top-8&&wy<=m.sprite.y+8&&d<dist){best=id;dist=d;}}if(aim){const a=aim;const mob=best&&mobs.get(best);if([67,68,69].includes(a.spell.id)){const candidates=[{x,y},...remote.values()];const q=candidates.filter(p=>Math.hypot(wx-p.x,wy-(p.y-25))<42).sort((a,b)=>Math.hypot(wx-a.x,wy-a.y+25)-Math.hypot(wx-b.x,wy-b.y+25))[0];socket.emit('world:v3:cast',{slot:a.slot,x:q?q.x:wx,y:q?q.y:wy});return;}socket.emit('world:v3:cast',{slot:a.slot,x:mob?mob.tx:wx,y:mob?mob.ty:wy});return;}if(best){friendlyTarget=null;notifyFriendly();selectedMob=best;target=null;socket.emit('world:v3:target',best);return;}const npc=npcRows.find(n=>Math.hypot(wx-n.x,wy-n.y+30)<36);if(npc){interactNPC(npc);return;}const friend=playerAt(wx,wy);if(friend){selectFriendly(friend.id);return;}const chest=treasureRows.find(c=>chestHit(c,wx,wy));if(chest){socket.emit("world:v3:treasure-open",chest.id);return;}const drop=lootAt(wx,wy);if(drop){socket.emit('world:v3:pickup',drop.id);return;}const object=forgeObjectAt(wx,wy);if(object){interactForgeObject(object);return;}target=[wx,wy];};addEventListener('keydown',e=>{if(e.key==='Escape'){if(bigMap.open)return;if(activeNPC){closeNPC();return;}if(aim){window.GFCancelAbility();window.dispatchEvent(new Event('gf:cast-cancel'));return;}friendlyTarget=null;notifyFriendly();selectedMob=null;socket.emit('world:v3:target',null);}});function toggle(){if(bigMap.open){bigMap.close();return;}keys={};target=null;bigMap.showModal();mapCenter();bigMap.querySelector('#gf-map-title').textContent=region(x,y)?.name||'Western Continent';}$('mapbtn').onclick=toggle;map.addEventListener('dblclick',toggle);let pending=false,halted=true,confirmed=[x,y];
const socket=io({transports:['websocket']});window.GFSocket=socket;
socket.on('titles:update',r=>{if(r.title)playerTitles.set(Number(r.playerId),r.title);else playerTitles.delete(Number(r.playerId));window.dispatchEvent(new CustomEvent('gf:title-updated',{detail:r}));});
socket.on('connect',()=>{playerTitles.clear();socket.emit('titles:snapshot',r=>{selfTitleId=Number(r.playerId);for(const row of r.rows)if(row.title)playerTitles.set(Number(row.playerId),row.title);});});
import('/world-v3/title-panel.js?v=1').then(m=>m.init(socket)).catch(console.error);
import("/world-v3/trade-ui.js?v=trade2").then(m=>m.init(socket)).catch(console.error);let lastCosmeticPayload='';function syncCosmetics(){if(!socket.connected||!resonancePreviewEnabled)return;const config=localCosmetics(),key=JSON.stringify(config);if(key===lastCosmeticPayload)return;lastCosmeticPayload=key;socket.emit('world:cosmetics:set',config);}socket.on('world:cosmetics:snapshot',rows=>{remoteCosmetics.clear();for(const row of rows)remoteCosmetics.set(Number(row.playerId),row.config);});socket.on('world:cosmetics:update',row=>{if(row.config)remoteCosmetics.set(Number(row.playerId),row.config);else remoteCosmetics.delete(Number(row.playerId));});socket.on('connect',()=>{lastCosmeticPayload='';syncCosmetics();});setInterval(syncCosmetics,250);socket.on('world:v3:quest-location',r=>{if(r?.updatedObjectives?.length){window.dispatchEvent(new Event('gf:quest-changed'));for(const o of r.updatedObjectives)note(o.objectiveText||'Location discovered');}});socket.on('world:v3:resources',rows=>{if(Array.isArray(rows))updateGather(rows);});socket.on('world:v3:resource-state',rows=>{if(Array.isArray(rows))updateResourceState(rows);});socket.on('world:v3:gather-state',r=>{gatherProgress=r.ms?{start:performance.now(),ms:r.ms}:null;note(r.message||'');if(r.success)window.dispatchEvent(new Event('gf:inventory-changed'));});socket.on("world:chat-bubble",showSpeech);import("/world-v3/world-chat.js?v=425").then(m=>m.start(socket)).catch(console.error);const defensePanel=document.createElement('div');Object.assign(defensePanel.style,{position:'fixed',top:'100px',left:'50%',transform:'translateX(-50%)',background:'#171b19ee',color:'#f1e5c9',padding:'12px 20px',border:'1px solid #89744c',borderRadius:'6px',zIndex:'100',pointerEvents:'none',display:'none',textAlign:'center'});document.body.appendChild(defensePanel);socket.on('world:v3:defense',d=>{defensePanel.style.display=d?'block':'none';if(d){defensePanel.textContent=`Protect ${d.name} | HP ${d.hp}/${d.maxhp} | ${d.seconds}s | Wave ${d.wave}/${d.total} | Attackers ${d.remaining}`;}escortNPC=d?d.npc:null;renderNPCSnapshot();});socket.on('world:v3:defense-note',note);socket.on('world:v3:defense-complete',()=>window.dispatchEvent(new Event('gf:quest-changed')));socket.on("world:v3:escort",row=>{escortNPC=row;renderNPCSnapshot();});socket.on("world:v3:escort-note",message=>note(message));socket.on("world:v3:escort-complete",()=>window.dispatchEvent(new Event("gf:quest-changed")));socket.on("world:v3:npcs",rows=>{if(Array.isArray(rows))updateNPCs(rows);});socket.on("world:v3:treasure-opening",c=>{if(!halted&&c&&Number.isFinite(c.x)&&Number.isFinite(c.y)){openingChests.set(c.id,{...c,start:performance.now()});treasureRows=treasureRows.filter(q=>q.id!==c.id);}});socket.on("world:v3:treasure",rows=>{if(!halted&&Array.isArray(rows))treasureRows=rows.filter(c=>!openingChests.has(c.id));});socket.on("world:v3:fires",rows=>{fireRows=Array.isArray(rows)?rows:[];});
socket.on('world:v3:player-attack',p=>{console.info('[world] Attack event',p);if(halted)return;const c=p.self?local:remoteSprites.get(Number(p.playerId));if(c)playAttack(c,p);});
socket.on('world:v3:status',p=>{const now=performance.now();sentinelStatus={iron:now+p.iron,aegis:now+p.aegis,shield:p.shield};window.dispatchEvent(new CustomEvent('gf:sentinel-status',{detail:p}));});
socket.on('world:v3:cast-result',p=>{
  if(p.ok){
    const name=typeof p.message==='string' ? p.message : '';
    const key=name.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
    if(key)regionAudioReady.then(audio=>audio.playSpellSfx(key)).catch(e=>console.warn('[World V3 spell audio]',e));
    window.GFCancelAbility();
  }
  window.dispatchEvent(new CustomEvent('gf:cast-result',{detail:p}));
});
socket.on('world:v3:hit',p=>{if(halted)return;const s=new PIXI.Text(p.healing?'+'+p.damage:p.dodged?'Dodge':String(p.damage),{fontSize:p.crit?22:16,fill:p.healing?(p.crit?0x36b956:0x80ef8b):p.crit?0xffcf66:0xffffff,stroke:0x181818,strokeThickness:3});s.anchor.set(.5);s.position.set(p.x,p.y-75);s.zIndex=p.y+1000;entities.addChild(s);floats.push({s,life:1});});
socket.on('world:v3:vitals',p=>{const mp=document.querySelector('#gf-vitals .mp');if(mp&&p.mp!==undefined){mp.querySelector('i').style.width=Math.max(0,Math.min(100,p.mp/p.maxmp*100))+'%';mp.querySelector('span').textContent=p.mp+' / '+p.maxmp;}const bar=document.querySelector('#gf-vitals .hp');if(bar){bar.querySelector('i').style.width=Math.max(0,Math.min(100,p.hp/p.maxhp*100))+'%';bar.querySelector('span').textContent=p.hp+' / '+p.maxhp;}});
let deathDialog=null;
function showDeath(){
 stop('Defeated');window.GFCancelAbility?.();
 if(deathDialog?.isConnected)return;
 const d=document.createElement('dialog');deathDialog=d;d.id='gf-death-dialog';
 d.setAttribute('aria-labelledby','gf-death-title');
 Object.assign(d.style,{background:'linear-gradient(145deg,#251b1b,#111015)',color:'#e8dfd0',border:'1px solid #85574a',borderRadius:'8px',padding:'32px',width:'min(420px,85vw)',textAlign:'center',boxShadow:'0 12px 80px #000'});
 const style=document.createElement('style');style.textContent='#gf-death-dialog::backdrop{background:rgba(12,5,9,.72);backdrop-filter:grayscale(.8)}';d.append(style);
 const icon=document.createElement('div');icon.textContent='☠';Object.assign(icon.style,{fontSize:'48px',color:'#b96d63'});d.append(icon);
 const h=document.createElement('h2');h.id='gf-death-title';h.textContent='You Have Died';Object.assign(h.style,{fontSize:'28px',color:'#d9a28e',margin:'8px 0 14px'});d.append(h);
 const msg=document.createElement('p');msg.textContent='Your journey is not over. Return to your bound Soul Stone, or to Port Haven if none is available.';d.append(msg);
 const btn=document.createElement('button');btn.textContent='Respawn';Object.assign(btn.style,{background:'#50352a',color:'#f4e5ca',border:'1px solid #a67b50',padding:'12px 32px',borderRadius:'4px',fontWeight:'bold',cursor:'pointer'});d.append(btn);
 const status=document.createElement('p');status.setAttribute('role','status');status.style.minHeight='1.2em';d.append(status);
 d.addEventListener('cancel',e=>e.preventDefault());
 btn.addEventListener('click',()=>{if(btn.disabled)return;btn.disabled=true;status.textContent='Returning to safety…';socket.timeout(15000).emit('world:v3:respawn',(err,r)=>{if(!err&&r?.ok){location.replace('/world/v3');return;}status.textContent=r?.error||'Connection interrupted. Retry or reload the world.';btn.disabled=false;});});
 document.body.append(d);d.showModal();
}
socket.on('world:v3:death',showDeath);
function beginEncounter(enemy){combat=true;target=null;keys={};if(enemy)window.openCombatModal(enemy).catch(console.error);}
window.addEventListener('guildforge:player-updated',e=>{if(e.detail?.reason!=='combat-ended')return;socket.timeout(5000).emit('world:v3:combat-ended',(err,data)=>{if(!err&&data?.ok){combat=false;player.level=data.level;keys={};target=null;}else note('Combat state unavailable; reload to resume.');});});
socket.on('world:v3:combat-check',()=>{combat=true;note('Encounter state uncertain; reload to resume.');});
let generation=0;
function stop(message){updateGather([]);gatherProgress=null;clearSpeech();closeNPC();updateNPCs([]);treasureRows=[];openingChests.clear();fireRows=[];sentinelStatus={iron:0,aegis:0,shield:0};window.dispatchEvent(new CustomEvent('gf:sentinel-status',{detail:{iron:0,aegis:0,shield:0}}));areaRows.clear();projectileRows.clear();spellFX.clear();for(const id of loot.keys())removeLoot(id);clearMobs();remote.clear();generation++;pending=false;halted=true;[x,y]=confirmed;target=null;keys={};note(message);}
socket.on('world:v3:reward',p=>{lootNotice.textContent=p.levelUp?`Level up! +${p.xp} XP`:`+${p.xp} XP`;lootNotice.style.display='block';clearTimeout(lootTimer);lootTimer=setTimeout(()=>lootNotice.style.display='none',2500);window.dispatchEvent(new CustomEvent('guildforge:player-updated',{detail:{reason:'experience'}}));});
socket.on('world:v3:loot',rows=>{if(!halted&&Array.isArray(rows))updateLoot(rows);});socket.on('world:v3:loot-removed',removeLoot);socket.on('world:v3:loot-result',p=>{lootNotice.textContent=p.message;lootNotice.style.display='block';clearTimeout(lootTimer);lootTimer=setTimeout(()=>lootNotice.style.display='none',2500);if(p.ok){window.GFCharacterPanels?.b?.refresh?.();window.dispatchEvent(new CustomEvent('guildforge:player-updated',{detail:{reason:'loot'}}));}});
socket.on('world:v3:spell-fx',q=>{if(!halted)spellFX.add(q);});
socket.on('world:v3:area',q=>{if(!halted){if(q.spellId)spellFX.add(q);else areaRows.set(q.id,{...q,started:performance.now()});}});
socket.on('world:v3:projectile-start',q=>{if(!halted)projectileRows.set(q.id,{...q,started:performance.now()});});socket.on('world:v3:projectile-end',q=>{const p=projectileRows.get(q.id);if(p){p.end={x:q.x,y:q.y,at:performance.now()};if(p.spellId&&!halted)spellFX.add({...q,spellId:p.spellId,impact:true,angle:Math.atan2(p.dy,p.dx)});}});
socket.on('world:v3:creatures',rows=>{if(!halted&&Array.isArray(rows))updateMobs(rows);});
socket.on('world:v3:mount-state',on=>{personalMount=!!on;note(on?'Horse summoned':'Dismounted');});
socket.on('world:v3:caravan-position',p=>{generation++;pending=false;caravanMounted=!!p.mounted;personalMount=false;x=p.x;y=p.y;confirmed=[x,y];keys={};target=null;});
socket.on('world:v3:nearby',data=>{if(halted)return;for(const id of data.removed)remote.delete(id);for(const p of data.upserts){const old=remote.get(p.id);remote.set(p.id,{...p,x:old?.x??p.x,y:old?.y??p.y,tx:p.x,ty:p.y});}});
socket.on('world:v3:replaced',()=>stop('World opened in another tab. Reload to resume.'));
socket.on('connect',()=>{remote.clear();const token=++generation;socket.timeout(5000).emit('world:v3:join',(err,data)=>{if(token!==generation)return;if(err||!data?.ok)return stop('World connection unavailable. Reload to retry.');x=data.x;y=data.y;confirmed=[x,y];pending=false;halted=false;combat=!!data.combat;caravanMounted=!!data.mounted;personalMount=false;mountPending=false;if(data.dead){showDeath();return;}if(deathDialog?.isConnected){location.replace('/world/v3');return;}note('World connected');});});
socket.on('disconnect',()=>stop('Disconnected — reconnecting…'));
socket.on('connect_error',()=>stop('World connection unavailable — reconnecting…'));
// Predict locally while a single authoritative position update is in flight.
let movementRTT=0;
window.GFMovementDiagnostics=()=>({rttMs:Math.round(movementRTT),predictionUnits:Math.hypot(x-confirmed[0],y-confirmed[1]),pending,halted});
function sync(){
 if(caravanMounted||combat||pending||halted||!socket.connected||Math.hypot(x-confirmed[0],y-confirmed[1])<0.01)return;
 pending=true;const token=generation,sentX=x,sentY=y,sentAt=performance.now();
 socket.timeout(3000).emit('world:v3:move',{x:sentX,y:sentY,sprinting:!!keys.shift},(err,data)=>{
  if(token!==generation)return;pending=false;
  movementRTT=performance.now()-sentAt;
  if(err||!data?.ok){stop(data?.reason||'Movement connection interrupted. Reload to resume.');return;}
  confirmed=[data.x,data.y];
  if(data.enemy){x=data.x;y=data.y;beginEncounter(data.enemy);return;}
  if(!data.accepted){
   // A transient rate rejection does not invalidate the predicted position.
   if(data.reason==='Rate limit')return;
   x=data.x;y=data.y;target=null;note(data.reason||'Movement corrected');return;
  }
  // Do not rewind movement performed after this packet was sent.
  if(Math.hypot(data.x-sentX,data.y-sentY)>.01){x=data.x;y=data.y;target=null;}
  note('World connected');
 });
}
setInterval(sync,60);requestAnimationFrame(frame);

function forgeObjectAt(wx,wy){return entities.children.filter(s=>s.forgeInteraction&&wx>=s.x-s.width/2&&wx<=s.x+s.width/2&&wy>=s.y-s.height&&wy<=s.y).sort((a,b)=>b.zIndex-a.zIndex)[0];}
let forgeHover=null;canvas.addEventListener('mousemove',e=>{const q=forgeObjectAt(x+e.clientX-vw/2,y+e.clientY-vh/2);if(forgeHover&&!forgeHover.destroyed)forgeHover.tint=0xffffff;forgeHover=q;if(q)q.tint=0xffe3a0;});canvas.addEventListener('mouseleave',()=>{if(forgeHover&&!forgeHover.destroyed)forgeHover.tint=0xffffff;forgeHover=null;});
let soulState=null,soulCastUntil=0;
const recallFX=new Map();
function startRecallPreview(){if(recallFX.has('self'))return;recallFX.set('preview',{phase:'channel',start:performance.now(),mode:recallChoice,preview:true});}
function customRecall(g,mode,x,y,t,f,phase){
 if(mode==='Gravebound Recall'){
 const open=phase==='channel'?Math.min(1,f*4):phase==='arrive'?1-f:1-f*f;
 const reach=phase==='channel'?Math.min(1,Math.max(0,(f-.15)*2)):phase==='arrive'?1-f:1-f;
 g.lineStyle(0).beginFill(0x211913,.9*open).drawEllipse(x,y,43*open,16*open).endFill().beginFill(0x080609,.95*open).drawEllipse(x,y,27*open,10*open).endFill();
 for(let i=0;i<12;i++){const a=i*2.399,dx=Math.cos(a),dy=Math.sin(a)*.38;g.lineStyle(3,0x38251b,open).moveTo(x+dx*12,y+dy*12).lineTo(x+dx*30-4,y+dy*30+3).lineTo(x+dx*55*open,y+dy*55*open);g.lineStyle(1,0x9a7451,open*.8).lineTo(x+dx*63*open,y+dy*63*open);}
 for(let i=0;i<7;i++){const a=i*2.399, bx=x+Math.cos(a)*35,by=y+Math.sin(a)*10, h=(25+i%3*9)*reach, hx=bx+(x-bx)*.65*reach,hy=by-h;const bone=0xc6b99b;g.lineStyle(8,0x382d27,open).moveTo(bx,by).lineTo(bx+(hx-bx)*.35,by-h*.48).lineTo(hx,hy);g.lineStyle(4,bone,open).moveTo(bx,by).lineTo(bx+(hx-bx)*.35,by-h*.48).lineTo(hx,hy);g.lineStyle(0).beginFill(bone,open).drawEllipse(hx,hy,5,7*reach).endFill();for(let j=0;j<5;j++){const fx=hx+(j-2)*3,fy=hy-(9-Math.abs(j-2)*2)*reach;g.lineStyle(3,0x44382e,open).moveTo(hx,hy).lineTo(fx,fy).lineTo(fx+(x-hx)*.12,fy+4*reach);g.lineStyle(1.7,bone,open).moveTo(hx,hy).lineTo(fx,fy).lineTo(fx+(x-hx)*.12,fy+4*reach);}}
 for(let i=0;i<30;i++){const k=(t*.001+i/30)%1,a=i*2.399,px=x+Math.cos(a)*(15+k*45),py=y+Math.sin(a)*12-k*35;g.lineStyle(0).beginFill(i%3?0x79563b:0x73518c,open*(1-k)*.65).drawCircle(px,py,2+i%4).endFill();}return;
 }
 const colors={'Divine Ascension':[0xffd66b,0xfff8dc],'Infernal Departure':[0xff5518,0xffcf55],'Void Passage':[0x7938ce,0xe1aaff],'Stormstep':[0x54baff,0xffffff],'Frozen Departure':[0x83dcff,0xffffff]};
 const [c,w]=colors[mode];const a=phase==='channel'?.65:Math.sin(Math.PI*f)*.9;const r=30+f*20;
 if(fxQuality!=='Low'){const pulse=(t*.0015)%1;g.lineStyle(2,c,a*(1-pulse)).drawEllipse(x,y,25+pulse*55,8+pulse*20);for(let j=0;j<12;j++){const b=j*Math.PI/6+t*.0005;fxSpark(g,x+Math.cos(b)*r,y+Math.sin(b)*r*.32,c,a*.8,1.8);}}
 for(let j=0;j<3;j++){g.lineStyle(5-j*2,c,a*(.15+j*.18)).drawEllipse(x,y,r+j*5,10+j*2);}
 for(let i=0;i<32;i++){const k=(t*.0007+i/32)%1,ang=i*2.399+t*.002*(mode==='Void Passage'?-1:1),rr=r*(mode==='Void Passage'?1-k*.8:.65+.35*Math.sin(i*4.1)**2),h=k*(75+f*65),px=x+Math.cos(ang)*rr,py=y-h+Math.sin(ang)*9,opacity=a*Math.sin(k*Math.PI);g.lineStyle(0).beginFill(c,opacity*.23).drawCircle(px,py,7).endFill().beginFill(i%3?w:c,opacity).drawCircle(px,py,1.5+i%3).endFill();
 if(mode==='Stormstep'&&i%5===0){g.lineStyle(5,c,opacity*.3).moveTo(px,py).lineTo(px+8,py-12).lineTo(px-4,py-20);g.lineStyle(1.5,w,opacity).moveTo(px,py).lineTo(px+8,py-12).lineTo(px-4,py-20);}
 if(mode==='Frozen Departure'&&i%4===0){g.lineStyle(1,w,opacity).moveTo(px-5,py).lineTo(px+5,py).moveTo(px,py-5).lineTo(px,py+5);}
 if(mode==='Infernal Departure'&&i%3===0){g.lineStyle(0).beginFill(c,opacity*.55).drawPolygon([px-5,py+8,px+5,py+8,px+3,py-4,px,py-15,px-2,py-3]).endFill();}}
 if(mode==='Divine Ascension'){for(let i=0;i<5;i++)g.lineStyle(9-i*1.5,c,a*.09).moveTo(x+(i-2)*12,y).lineTo(x+(i-2)*20,y-145);}
 if(mode==='Void Passage'){for(let i=0;i<3;i++)g.lineStyle(3,c,a*.45).drawEllipse(x,y-8-i*9,r-i*7,12);}
 g.lineStyle(0);
}
const recallLayer=new PIXI.Graphics();world.addChild(recallLayer);
const recallBar=new PIXI.Graphics();world.addChild(recallBar);recallBar.zIndex=1000000;
const recallLabel=new PIXI.Text("Soul Recall",{fontSize:12,fill:0xffe4a0,stroke:0x17130e,strokeThickness:3});recallLabel.anchor.set(.5,1);recallBar.addChild(recallLabel);recallLabel.visible=false;
let recallTransitionUntil=0;
socket.on('world:v3:soul-fx',q=>{const id=q.self?'self':Number(q.id);if(q.phase==='cancel'){recallFX.delete(id);return;}recallFX.set(id,{...q,mode:q.self?recallChoice:remoteCosmetics.get(id)?.recall,start:performance.now()});if(q.self&&q.phase==='depart')recallTransitionUntil=performance.now()+4000;if(q.self&&q.phase==='arrive')recallTransitionUntil=performance.now()+850;});
function drawRecallFX(t){fxBloom(recallLayer,recallFX.size>0);recallLayer.clear();recallBar.clear();recallLabel.visible=false;world.x=Math.round(world.x);world.y=Math.round(world.y);for(const [id,q] of recallFX){const age=t-q.start,duration=q.preview?(q.phase==='channel'?2400:850):q.phase==='channel'?10000:850,f=Math.max(0,Math.min(1,age/duration));const s=id==='self'||q.preview?local:remoteSprites.get(id);if(age>=duration){if(q.preview&&q.phase==='channel'){recallFX.set(id,{...q,phase:'depart',start:t});continue;}if(q.preview&&q.mode==='Gravebound Recall'&&q.phase==='depart'){recallFX.set(id,{...q,phase:'arrive',start:t});continue;}recallFX.delete(id);continue;}const px=s?.x??q.x,py=s?.y??q.y;if(q.preview){if(q.mode==='Gravebound Recall'&&s){const sink=q.phase==='depart'?f:q.phase==='arrive'?1-f:0;s.y+=65*sink;s.alpha=1-sink;}if(q.mode==='Default')customRecall(recallLayer,'Divine Ascension',px,py,t,f,q.phase);else customRecall(recallLayer,q.mode,px,py,t,f,q.phase);continue;}if(q.phase==='channel'){const bx=px-48,by=py-100;recallBar.lineStyle(1,0xb89a60,1).beginFill(0x17130e,.95).drawRoundedRect(bx,by,96,9,2).endFill().lineStyle(0).beginFill(0xeac46d,1).drawRect(bx+2,by+2,92*f,5).endFill();if(id==='self'){recallLabel.visible=true;recallLabel.text='Soul Recall · '+Math.max(0,(10-age/1000)).toFixed(1)+'s';recallLabel.position.set(px,by-3);}}const rise=q.phase==='depart'?180*f*f:q.phase==='arrive'?180*(1-f)*(1-f):0;const jitter=Math.sin(t*.11)*Math.sin(t*.037)*(q.phase==='channel'?5+8*f:12);if(s){s.x+=jitter;s.y+=q.mode==='Gravebound Recall'?rise*.4:-rise;s.alpha=q.phase==='depart'?1-f:q.phase==='arrive'?Math.min(1,f*3):.8+.2*Math.sin(t*.08);}
if(q.mode&&q.mode!=='Default'&&recallModes.includes(q.mode)){customRecall(recallLayer,q.mode,px,py,t,f,q.phase);continue;}for(let i=0;i<15;i++){const a=i*2.399+t*.001,r=18+(i%5)*5,h=(age*.065+i*13)%95;recallLayer.beginFill(i%3?0xeac46d:0xfff3cf,.65*(1-h/110)).drawRect(px+Math.cos(a)*r,py-rise-h,2+i%4,2).endFill();}for(let i=0;i<7;i++){const h=(i*11+Math.floor(t/65)*7)%68;recallLayer.beginFill(0xffdb82,.32).drawRect(px-24+Math.sin(i+t*.04)*18,py-rise-h,12+i*4,2).endFill();}recallLayer.lineStyle(2,0xe9c46a,.55).drawEllipse(px,py,25+f*12,9);recallLayer.lineStyle(0);if(id==='self'&&q.phase==='arrive'){world.x+=Math.sin(t*.12)*14*(1-f);world.y+=Math.cos(t*.09)*5*(1-f);}}}

const soulButton=document.createElement('button');soulButton.type='button';soulButton.className='gf-soul-recall';soulButton.setAttribute('aria-label','Soul Recall');const soulIcon=document.createElement('img');soulIcon.src='/icons/ui/soulrecall.png';soulIcon.alt='Soul Recall';const soulCountdown=document.createElement('span');soulButton.append(soulIcon,soulCountdown);miniFrame.append(soulButton);
soulIcon.onerror=()=>{soulIcon.hidden=true;soulIcon.style.display='none';soulButton.style.background='#302719';soulButton.dataset.missingIcon='true';soulCountdown.textContent='SR';};
let soulPending=false;
function refreshSoul(){if(!socket.connected)return;socket.timeout(5000).emit('world:v3:soul-status',(err,r)=>{if(!err&&r?.ok){if(soulState&&!soulState.unlocked&&r.unlocked)note('Soul Recall learned!');soulState=r;}});}
setInterval(refreshSoul,15000);socket.on('connect',()=>setTimeout(refreshSoul,1000));refreshSoul();
setInterval(()=>{const remaining=Math.max(0,Math.ceil(((soulState?.readyAt||0)-Date.now())/1000));const casting=Math.max(0,Math.ceil((soulCastUntil-Date.now())/1000));soulButton.disabled=soulPending||remaining>0||casting>0;soulCountdown.textContent=casting?String(casting):remaining?Math.floor(remaining/60)+':'+String(remaining%60).padStart(2,'0'):soulButton.dataset.missingIcon?'SR':'';soulButton.title=!soulState?.unlocked?'Requires Divinity Level 2':soulState?.bound?.name||'Bind at a Soulstone';},200);
soulButton.onclick=e=>{e.preventDefault();e.stopPropagation();if(soulPending||soulCastUntil>Date.now())return;if(!socket.connected)return note('World disconnected');soulPending=true;keys={};target=null;socket.timeout(5000).emit('world:v3:soul-recall',(err,r)=>{soulPending=false;if(err||!r?.ok){refreshSoul();return note(r?.error||'Soul Recall request timed out');}soulCastUntil=Date.now()+r.duration;if(!recallFX.has('self'))recallFX.set('self',{phase:'channel',start:performance.now(),x,y});note('Channeling Soul Recall…');});};
socket.on('disconnect',()=>{soulPending=false;soulCastUntil=0;recallFX.clear();recallTransitionUntil=0;});
socket.on('world:v3:soul-cancel',message=>{soulCastUntil=0;recallTransitionUntil=0;recallFX.delete('self');note(message);});socket.on('world:v3:soul-arrive',p=>{generation++;pending=false;x=p.x;y=p.y;confirmed=[x,y];keys={};target=null;soulCastUntil=0;if(soulState)soulState.readyAt=p.readyAt;note('Soul Recall complete');refreshSoul();});
function openSoulstone(r,key){soulState=r;const d=document.createElement('dialog');Object.assign(d.style,{background:'#211e19',color:'#eee4d0',border:'1px solid #806638',maxWidth:'440px',padding:'24px'});npcEl(d,'h2',r.name);npcEl(d,'p',r.region||'Soulstone');const info=npcEl(d,'p',r.bound?'Bound to '+r.bound.name:'Your soul is unbound.');const msg=npcEl(d,'p',r.unlocked?'Bind your soul to return here with Soul Recall.':'Requires Divinity Level 2');const b=npcButton('Bind Soul',()=>{b.disabled=true;socket.timeout(5000).emit('world:v3:soul-bind',key,(err,q)=>{b.disabled=false;if(err||!q?.ok){msg.textContent=q?.error||'Binding unavailable';return;}soulState=q;info.textContent='Bound to '+q.bound.name;msg.textContent='Your soul is bound.';});},!r.unlocked,d);npcButton('Close',()=>d.close(),false,d);d.addEventListener('close',()=>d.remove(),{once:true});document.body.append(d);d.showModal();}
function interactForgeObject(s){target=null;keys={};socket.timeout(5000).emit('world:v3:object-interact',s.forgeInteraction.key,(err,r)=>{if(err||!r?.ok){note(r?.error||'Interaction unavailable');return;}const result=r.result;if(result.soulstone){openSoulstone(result,s.forgeInteraction.key);return;}if(result.storyPending){window.dispatchEvent(new CustomEvent('gf:object-story',{detail:result.storyScene}));note('Story scene requires the narrative interface.');return;}const d=document.createElement('dialog');Object.assign(d.style,{background:'#211e19',color:'#eee4d0',border:'1px solid #806638',maxWidth:'440px',padding:'24px'});npcEl(d,'h2',result.lore?.title||s.forgeInteraction.name);npcEl(d,'p',result.lore?.text||'');npcButton('Close',()=>d.close(),false,d);d.addEventListener('close',()=>d.remove(),{once:true});document.body.append(d);d.showModal();window.dispatchEvent(new Event('gf:quest-changed'));});}


})().catch(e=>{console.error('World initialization failed',e);const n=document.getElementById('notice');if(n)n.textContent='World initialization failed: '+e.message;});

