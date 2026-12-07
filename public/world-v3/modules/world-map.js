export function createWorldMap({map,m,TILE,chunks,havenAssetWidths,R,roads,havens,landmarks,remote,region,getPosition,getNPCs,clearKeys}){
// North-up minimap: cached overhead scenery, separate from the game renderer.
const initial=getPosition();
let miniSpan=2400,miniHeading=0,miniX=initial.x,miniY=initial.y;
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
function drawMinimap(){const {x,y}=getPosition();const npcRows=getNPCs();const w=map.width,h=map.height,k=w/miniSpan,left=x-miniSpan/2,top=y-h/k/2;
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
const bc=bigMap.querySelector('canvas'),bg=bc.getContext('2d'),mapOverview={image:null,bounds:null};let bx=initial.x,by=initial.y,bk=.04,bd=null,bt=0;
function mapFit(r){const pts=r?r.poly:R.flatMap(q=>q.poly),xs=pts.map(q=>q[0]),ys=pts.map(q=>q[1]);const l=Math.min(...xs),rr=Math.max(...xs),t=Math.min(...ys),b=Math.max(...ys);bx=(l+rr)/2;by=(t+b)/2;bk=Math.min(bc.clientWidth/(rr-l+1000),bc.clientHeight/(b-t+1000));}
function mapCenter(){const {x,y}=getPosition();mapFit(region(x,y));bx=x;by=y;}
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
function drawBigMap(t){const {x,y}=getPosition();if(!bigMap.open||t-bt<100)return;bt=t;const w=bc.clientWidth,h=bc.clientHeight;if(!w||!h)return;if(bc.width!==w||bc.height!==h){bc.width=w;bc.height=h;}const l=bx-w/2/bk,top=by-h/2/bk;bg.setTransform(1,0,0,1,0,0);bg.fillStyle='#30494c';bg.fillRect(0,0,w,h);bg.setTransform(bk,0,0,bk,-l*bk,-top*bk);for(const r of R){bg.beginPath();r.poly.forEach(([a,b],i)=>i?bg.lineTo(a,b):bg.moveTo(a,b));bg.closePath();bg.fillStyle=r.color;bg.fill();}const overview=buildMapOverview();if(overview){const a=overview.bounds;bg.imageSmoothingEnabled=true;bg.drawImage(overview.image,a.left,a.top,a.width,a.height);}for(const r of R){bg.beginPath();r.poly.forEach(([a,b],i)=>i?bg.lineTo(a,b):bg.moveTo(a,b));bg.closePath();bg.strokeStyle='#e0cf9677';bg.lineWidth=1/bk;bg.stroke();}bg.setTransform(1,0,0,1,0,0);function label(text,a,b,size=12){bg.font='bold '+size+'px Georgia';bg.textAlign='center';bg.strokeStyle='#20251d';bg.lineWidth=3;bg.strokeText(text,a,b);bg.fillStyle='#f2dfb3';bg.fillText(text,a,b);}for(const r of R){const a=r.poly.reduce((s,p)=>s+p[0],0)/r.poly.length,b=r.poly.reduce((s,p)=>s+p[1],0)/r.poly.length;label(r.name,(a-l)*bk,(b-top)*bk,13);}for(const q of landmarks){const a=(q.p[0]-l)*bk,b=(q.p[1]-top)*bk;bg.fillStyle='#e6c77b';bg.beginPath();bg.arc(a,b,3,0,Math.PI*2);bg.fill();label(q.name,a,b-8);}for(const q of questPoints()){const a=(q.x-l)*bk,b=(q.y-top)*bk;if(a<0||b<0||a>w||b>h)continue;bg.beginPath();bg.moveTo(a,b-6);bg.lineTo(a+5,b);bg.lineTo(a,b+6);bg.lineTo(a-5,b);bg.closePath();bg.fillStyle='#ffd45e';bg.strokeStyle='#252019';bg.lineWidth=2;bg.stroke();bg.fill();}for(const q of partyPoints()){const a=(q.x-l)*bk,b=(q.y-top)*bk;if(a<0||b<0||a>w||b>h)continue;bg.beginPath();bg.arc(a,b,5,0,Math.PI*2);bg.fillStyle='#70b6ff';bg.fill();bg.strokeStyle='#17232c';bg.lineWidth=2;bg.stroke();label(q.name,a,b-9);}bg.save();bg.translate((x-l)*bk,(y-top)*bk);bg.rotate(miniHeading);bg.beginPath();bg.moveTo(0,-11);bg.lineTo(7,8);bg.lineTo(0,4);bg.lineTo(-7,8);bg.closePath();bg.strokeStyle='#302719';bg.lineWidth=2;bg.stroke();bg.fillStyle='#fff1bb';bg.fill();bg.restore();bigMap.querySelector('footer span').textContent=overview?'':'World overview unavailable';}
bigMap.querySelector('header').onclick=e=>{switch(e.target.dataset.map){case 'center':mapCenter();break;case 'continent':mapFit(null);break;case 'in':mapZoom(1.5);break;case 'out':mapZoom(1/1.5);break;case 'close':bigMap.close();break;}};bc.onwheel=e=>{e.preventDefault();const r=bc.getBoundingClientRect();mapZoom(e.deltaY<0?1.25:.8,e.clientX-r.left,e.clientY-r.top);};bc.onpointerdown=e=>{if(e.button!==0)return;bd=[e.clientX,e.clientY];bc.setPointerCapture(e.pointerId);};bc.onpointermove=e=>{if(!bd)return;bx-=(e.clientX-bd[0])/bk;by-=(e.clientY-bd[1])/bk;bd=[e.clientX,e.clientY];};bc.onpointerup=bc.onpointercancel=()=>bd=null;bigMap.addEventListener('close',()=>{bd=null;clearKeys();});bigMap.addEventListener('keydown',e=>{if(e.key.toLowerCase()==='m'){e.preventDefault();bigMap.close();}e.stopPropagation();});

return {miniFrame,miniScenery,questPoints,drawMinimap,bigMap,mapCenter,drawBigMap};
}
