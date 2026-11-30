import {SPELL_FX} from './spellEffectRegistry.js';
export function createSpellEffects(PIXI,world){
 const g=new PIXI.Graphics();world.addChild(g);const effects=[];let quality='medium';try{quality=localStorage.getItem('gf-spell-quality')||quality;}catch{}
 const cap=()=>quality==='low'?35:quality==='high'?140:75;
 window.GFSpellQuality=q=>{if(['low','medium','high'].includes(q)){quality=q;try{localStorage.setItem('gf-spell-quality',q);}catch{}}return quality;};
 const color=id=>SPELL_FX[id]?.color;
 function add(q){const cfg=SPELL_FX[q.spellId];if(!cfg||!Number.isFinite(q.x)||!Number.isFinite(q.y))return;effects.push({...q,...cfg,start:performance.now(),life:Math.max(350,q.duration|| (q.impact?450:850))});while(effects.length>cap())effects.shift();}
 function draw(t,ox,oy,w,h,position){g.clear();for(let i=effects.length-1;i>=0;i--){const e=effects[i],age=t-e.start;if(age>=e.life){effects.splice(i,1);continue;}const p=e.targetId!=null?position(e.targetId):null,x=p?.x??e.x,y=p?.y??e.y,r=e.radius||36;if(x+r<ox-100||x-r>ox+w+100||y+r<oy-100||y-r>oy+h+100)continue;const f=Math.max(0,age/e.life),a=Math.min(1,age/65,(e.life-age)/180),c=e.color,phase=age/250;
 const line=(x1,y1,x2,y2,width=2)=>g.lineStyle(width,c,a*.85).moveTo(x1,y1).lineTo(x2,y2);
 const ring=(rad,alpha=.8)=>g.lineStyle(2,c,a*alpha).drawCircle(x,y,rad);
 if(e.radius){g.lineStyle(2,c,a*.85).beginFill(c,a*.07);if(e.kind==='cone'){g.moveTo(x,y).arc(x,y,r,e.angle-Math.PI/4,e.angle+Math.PI/4).lineTo(x,y);}else g.drawCircle(x,y,r);g.endFill();}
 switch(e.style){
 case 'slash':case 'bash':{const angle=Math.atan2(y-(e.fromY??y),x-(e.fromX??x-1));g.lineStyle(e.style==='bash'?8:5,c,a).arc(x,y-24,25+18*f,angle-1.1+f,angle+1.1+f);break;}
 case 'shield':g.lineStyle(3,c,a).beginFill(c,a*.09).drawEllipse(x,y-29,29,38).endFill();break;
 case 'beam':case 'lightning':{let sx=e.fromX??x,sy=(e.fromY??y-100)-25;for(let k=1;k<=7;k++){const u=k/7,nx=(e.fromX??x)+(x-(e.fromX??x))*u+(e.style==='lightning'&&k<7?Math.sin(k*8+phase)*12:0),ny=(e.fromY??y-100)+(y-(e.fromY??y-100))*u-25;line(sx,sy,nx,ny,4);sx=nx;sy=ny;}break;}
 case 'roots':case 'grove':case 'bind':for(let k=0;k<8;k++){const b=k*Math.PI/4+phase*.1;line(x+Math.cos(b)*r*.8,y+Math.sin(b)*r*.8,x+Math.cos(b)*r*.45,y+Math.sin(b)*r*.45-20,3);}break;
 case 'banner':line(x,y,x,y-85,4);g.beginFill(c,a*.8).drawPolygon([x,y-85,x+35,y-77,x+30,y-55,x,y-62]).endFill();break;
 case 'mark':g.lineStyle(3,c,a).drawCircle(x,y-55,13);line(x-18,y-55,x+18,y-55);line(x,y-73,x,y-37);break;
 case 'vortex':for(let k=0;k<3;k++)g.lineStyle(3,c,a*.7).arc(x,y,r*(.3+k*.25),phase+k,phase+k+4);break;
 default:ring(r*(.35+.65*(e.radius?(.5+.5*Math.sin(phase)):f)));break;
 }
 const count=quality==='low'?6:quality==='high'?22:12;for(let k=0;k<count;k++){const b=k*2.399+phase*.35,rr=r*(.25+.65*((k*7%13)/13)),rise=['heal','aura','cleanse','flame','grove'].includes(e.style)?(age*.045+k*3)%55:0;const px=x+Math.cos(b)*rr,py=y+Math.sin(b)*rr-rise;if(e.kind==='cone'&&Math.cos(b-e.angle)<Math.cos(Math.PI/4))continue;g.lineStyle(0).beginFill(c,a*.7).drawCircle(px,py,1.5+(k%3)).endFill();}
 }}
 return {add,draw,color,clear(){effects.length=0;g.clear();}};
}
