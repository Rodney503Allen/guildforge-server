export function createCosmeticRenderer(actor,{world,entities,local,cosmeticModes,fxSpark,fxBloom,getQuality,isHalted}){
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
 const active=mode!=='Off'&&!isHalted()&&!mounted&&s?.visible&&s.parent&&s.texture?.baseTexture?.valid;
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
 const style=mode.slice(10), idx=["Neon", "Dark Fantasy", "Sacred Geometry", "Clockwork", "Spectral", "Crystalline", "Ink & Shadow", "Cosmic", "Gothic Stained Glass", "Ancient Relic"].indexOf(style), low=getQuality()==='Low', n=low?8:16, gold=0xeac36e, ivory=0xfff3d3, tau=Math.PI*2;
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
 p.position.set(px,py);p.width=size;p.height=mode==='Fire'&&i>=16?size*1.8:size;p.tint=colors[i%4===0?1:0];p.alpha=alpha*s.alpha;p.visible=getQuality()!=='Low'||i%2===0;}
 if(mode==='Fire'||mode==='Void'||mode==='Blizzard'){
 for(let j=0;j<(getQuality()==='Low'?2:5);j++){const a=sec*(mode==='Void'?-2:1.7)+j*1.256;for(let k=0;k<18;k++){const f=k/18,b=a-f*1.5,xx=cx+Math.cos(b)*w*(.48+.12*Math.sin(f*5+sec)),yy=cy-h*(.12+.8*f)+Math.sin(b)*h*.09;fxSpark(elementalArcs,xx,yy,colors[0],Math.sin(Math.PI*f)*.38,1.1);}}
 }
 if(mode==='Lightning'){
 // Discrete electrical channels: coherent between discharges, jagged at multiple scales.
 const epoch=Math.floor(t/76),rotation=sec*2.6,quality=getQuality();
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
 const u=Math.min(1,Math.max(0,(t-p.t)/1800)),f=(1-u)**1.4, q=getQuality()==='Low'?0:getQuality()==='Ultra'?2:1;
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
 const s=actor.warden?.sprite,active=!isHalted()&&!mounted&&s?.visible&&s.parent&&s.texture?.baseTexture?.valid;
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
 if(mask==='Astral Visage'||mask==='Infernal Mask'||mask==='Storm Visage')for(let i=0;i<(getQuality()==='Low'?3:7);i++){const f=(sec*.8+i/7)%1;const q=P(Math.sin(i*2.4)*(.6+f),-f*1.6);g.lineStyle(0);g.beginFill(core,(1-f)*.8);g.drawCircle(q[0],q[1],.65);g.endFill();}
 }

 const mode=cosmeticChoice.footprints;
 if(mode==='Off'){cosmeticSteps.length=0;lastCosmeticStep=null;}else{
 if(!lastCosmeticStep)lastCosmeticStep={x,y};
 const dx=x-lastCosmeticStep.x,dy=y-lastCosmeticStep.y,d=Math.hypot(dx,dy),spacing=16;
 if(d>150){lastCosmeticStep={x,y};}else if(d>=spacing){const n=Math.floor(d/spacing),ux=dx/d,uy=dy/d;for(let i=1;i<=n;i++){stepSide*=-1;cosmeticSteps.push({x:lastCosmeticStep.x+ux*i*spacing-uy*4*stepSide,y:lastCosmeticStep.y+uy*i*spacing+ux*4*stepSide,t,mode,a:Math.atan2(dy,dx),seed:Math.random()*1000});}lastCosmeticStep={x:lastCosmeticStep.x+ux*n*spacing,y:lastCosmeticStep.y+uy*n*spacing};}
 const cap=getQuality()==='Low'?12:getQuality()==='Ultra'?32:22;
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
 const active=resonancePreview>0&&!isHalted()&&!mounted&&source?.visible&&source.texture?.baseTexture?.valid&&source.parent;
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
