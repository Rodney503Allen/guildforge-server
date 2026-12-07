export function customRecall(g,mode,x,y,t,f,phase,fxQuality,fxSpark){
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
