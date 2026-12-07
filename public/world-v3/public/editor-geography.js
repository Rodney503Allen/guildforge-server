'use strict';
let geoDrag=null,geoEdge=null;
const geoMsg=s=>el('geoMessage').textContent=s;
const same=(a,b)=>a[0]===b[0]&&a[1]===b[1];
function geoCommit(next){const old=getGeography();try{applyGeography(next);validateHavens(havenData);for(const r of R){const p=r.poly;if(p.length<3||p.length>4096||p.some(a=>a.some(v=>!Number.isFinite(v))||a[0]<0||a[0]>W||a[1]<0||a[1]>H))throw Error('Invalid region outline');for(let i=0;i<p.length;i++){const a=p[i],b=p[(i+1)%p.length];if(same(a,b))throw Error('Duplicate vertex');for(let j=i+2;j<p.length;j++){if(i===0&&j===p.length-1)continue;const c=p[j],d=p[(j+1)%p.length];const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);if(cross(a,b,c)*cross(a,b,d)<0&&cross(c,d,a)*cross(c,d,b)<0)throw Error('Region crosses itself');}}}applyGeography(old);snapshot();applyGeography(next);const offshore=data.filter(q=>q.kind==='object'&&!region(q.x,q.y)).length;geoMsg(offshore?`${offshore} objects offshore; move them before publishing.`:'Geography updated.');}catch(e){applyGeography(old);geoMsg(e.message);}draw();}
function nearestEdge(p){let best=14/z,result=null;for(const r of R)for(let i=0;i<r.poly.length;i++){const a=r.poly[i],b=r.poly[(i+1)%r.poly.length],d=lineDistance(...p,a,b);if(d<best){best=d;result={a:a.slice(),b:b.slice()};}}return result;}
function nearestVertex(p){let best=12/z,result=null;for(const r of R)for(const a of r.poly){const d=Math.hypot(a[0]-p[0],a[1]-p[1]);if(d<best){best=d;result=a.slice();}}return result;}
function replaceEdge(edge,points){return getGeography().map(r=>({...r,poly:r.poly.flatMap((a,i)=>{const b=r.poly[(i+1)%r.poly.length];return same(a,edge.a)&&same(b,edge.b)?[a,...points]:same(a,edge.b)&&same(b,edge.a)?[a,...points.slice().reverse()]:[a];})}));}
const geoDraw=draw;draw=function(){geoDraw();if(el('tool').value!=='geography')return;for(const r of R){ctx.beginPath();r.poly.forEach((p,i)=>i?ctx.lineTo(...p):ctx.moveTo(...p));ctx.closePath();ctx.strokeStyle='#ffe0a0';ctx.lineWidth=2/z;ctx.stroke();for(const p of r.poly)circle(...p,4/z,'#fff');}if(geoEdge){ctx.beginPath();ctx.moveTo(...geoEdge.a);ctx.lineTo(...geoEdge.b);ctx.strokeStyle='#55eaff';ctx.lineWidth=4/z;ctx.stroke();}if(geoDrag){const p=geoDrag.points;ctx.beginPath();p.forEach((a,i)=>i?ctx.lineTo(...a):ctx.moveTo(...a));ctx.strokeStyle='#55eaff';ctx.lineWidth=3/z;ctx.stroke();circle(...p.at(-1),5/z,'#55eaff');}};
const gd=cv.onpointerdown,gm=cv.onpointermove,gu=cv.onpointerup,gc=cv.onpointercancel;
cv.onpointerdown=e=>{if(el('tool').value!=='geography'||e.button!==0)return gd(e);const p=point(e),mode=el('geoMode').value;geoEdge=nearestEdge(p);if(mode==='insert'&&geoEdge){const {a,b}=geoEdge,dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(.001,Math.min(.999,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy)));geoCommit(replaceEdge(geoEdge,[[a[0]+t*dx,a[1]+t*dy]]));geoEdge=null;}else if(mode==='remove'){const v=nearestVertex(p);if(v){const touching=R.filter(r=>r.poly.some(a=>same(a,v)));if(touching.length>2)return geoMsg('Cannot remove a regional junction.');if(touching.length===2){const neighbors=r=>{const i=r.poly.findIndex(a=>same(a,v));return [r.poly[(i+r.poly.length-1)%r.poly.length],r.poly[(i+1)%r.poly.length]]};const a=neighbors(touching[0]),b=neighbors(touching[1]);if(!a.every(x=>b.some(y=>same(x,y))))return geoMsg('Cannot remove a regional junction.');}geoCommit(getGeography().map(r=>({...r,poly:r.poly.filter(a=>!same(a,v))})));}}else if(mode==='move'){const v=nearestVertex(p);if(v)geoDrag={v,points:[v]};}else if(mode==='draw'&&geoEdge){geoDrag={edge:geoEdge,points:[geoEdge.a,p]};}if(geoDrag)cv.setPointerCapture(e.pointerId);draw();};
cv.onpointermove=e=>{if(!geoDrag)return gm(e);const p=point(e);if(geoDrag.v)geoDrag.points=[geoDrag.v,p];else if(Math.hypot(p[0]-geoDrag.points.at(-1)[0],p[1]-geoDrag.points.at(-1)[1])>Math.max(4,3/z))geoDrag.points.push(p);draw();};
cv.onpointerup=e=>{if(!geoDrag)return gu(e);const d=geoDrag;geoDrag=null;const p=point(e);if(d.v)geoCommit(getGeography().map(r=>({...r,poly:r.poly.map(a=>same(a,d.v)?p:a)})));else geoCommit(replaceEdge(d.edge,simplifyStroke([...d.points,p,d.edge.b],Math.max(4,2/z)).slice(1,-1)));geoEdge=null;draw();};
cv.onpointercancel=e=>{geoDrag=null;gc(e);draw();};
el('geoSmooth').onclick=()=>{if(!geoEdge)return geoMsg('Select an edge first.');const {a,b}=geoEdge;geoCommit(replaceEdge(geoEdge,[[.67*a[0]+.33*b[0],.67*a[1]+.33*b[1]],[.33*a[0]+.67*b[0],.33*a[1]+.67*b[1]]]));geoEdge=null;};
el('geoReset').onclick=()=>{if(confirm('Restore original region boundaries?'))geoCommit(defaultGeography);};
el('tool').addEventListener('change',()=>{el('geoPanel').hidden=el('tool').value!=='geography';geoEdge=null;draw();});

// Border randomizer: preview is separate from the saved geography.
let randomBase=null, randomNext=null, randomSeed=0;
const edgeKey=(a,b)=>JSON.stringify([a,b].sort((x,y)=>x[0]-y[0]||x[1]-y[1]));
function randomPoints(a,b,seed,rough,detail,scale){
    const dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);
    if(len<8||rough===0)return [];
    const spacing=900-850*detail, n=Math.min(160,Math.max(4,Math.ceil(len/spacing)));
    const amplitude=Math.min(len*.16,1800)*rough;
    const phase=k=>hash(seed+k,Math.round(a[0]+a[1]))*Math.PI*2;
    const freq=2+Math.round((1-scale)*5);
    return Array.from({length:n-1},(_,i)=>{
        const t=(i+1)/n, envelope=Math.sin(Math.PI*t);
        const wave=.62*Math.sin(t*Math.PI*2*freq+phase(1))+.25*Math.sin(t*Math.PI*2*(freq*2+1)+phase(2))+.13*Math.sin(t*Math.PI*2*(freq*4+3)+phase(3));
        const d=amplitude*envelope*wave;
        return [a[0]+dx*t-dy/len*d,a[1]+dy*t+dx/len*d];
    });
}
function randomGeometry(base,edges,seed,rough,detail,scale){
    const replacements=new Map();
    for(const {a,b} of edges)replacements.set(edgeKey(a,b),{a,b,points:randomPoints(a,b,seed++,rough,detail,scale)});
    return base.map(r=>({...r,poly:r.poly.flatMap((a,i)=>{
        const b=r.poly[(i+1)%r.poly.length],e=replacements.get(edgeKey(a,b));
        return e?[a,...(same(a,e.a)?e.points:e.points.slice().reverse())]:[a];
    })}));
}
function randomValidate(next){
    // Unique segments: shared edges are represented only once.
    const segments=new Map();
    for(const r of next){
        if(r.poly.length>4096)throw Error('Too many vertices; reduce detail.');
        for(let i=0;i<r.poly.length;i++){
            const a=r.poly[i],b=r.poly[(i+1)%r.poly.length];
            if(same(a,b)||a[0]<0||a[0]>W||a[1]<0||a[1]>H)throw Error('Border exceeds world bounds. Reduce roughness.');
            segments.set(edgeKey(a,b),{a,b});
        }
    }
    const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
    const on=(a,b,c)=>Math.abs(cross(a,b,c))<1e-6&&c[0]>=Math.min(a[0],b[0])&&c[0]<=Math.max(a[0],b[0])&&c[1]>=Math.min(a[1],b[1])&&c[1]<=Math.max(a[1],b[1]);
    const list=[...segments.values()].sort((u,v)=>Math.min(u.a[0],u.b[0])-Math.min(v.a[0],v.b[0]));
    for(let i=0;i<list.length;i++){
        const {a,b}=list[i];
        for(let j=i+1;j<list.length;j++){
            const {a:c,b:d}=list[j];
            if(Math.min(c[0],d[0])>Math.max(a[0],b[0]))break;
            if(Math.min(c[1],d[1])>Math.max(a[1],b[1])||Math.max(c[1],d[1])<Math.min(a[1],b[1]))continue;
            if(cross(a,b,c)*cross(a,b,d)<0&&cross(c,d,a)*cross(c,d,b)<0)throw Error('Borders cross. Reduce roughness or reroll.');
            if([[a,b,c],[a,b,d],[c,d,a],[c,d,b]].some(([u,v,w])=>!same(u,w)&&!same(v,w)&&on(u,v,w)))throw Error('Borders touch or overlap. Reduce roughness or reroll.');
        }
    }
    const old=getGeography();
    try{applyGeography(next);validateHavens(havenData);for(const q of data){if(!region(q.x,q.y)||q.path?.some(p=>!region(...p)))throw Error('Border would leave authored marks offshore. Reduce roughness or reroll.');}}
    finally{applyGeography(old);}
}
function clearRandom(){randomBase=null;randomNext=null;el('randomApply').disabled=true;el('randomCancel').disabled=true;}
function previewRandom(reroll=false){
    if(reroll||!randomSeed)randomSeed=(Math.random()*2147483647)|0;
    randomNext=null;el('randomApply').disabled=true;
    try{
        if(!randomBase)randomBase=getGeography();
        const edges=[];
        if(el('randomScope').value==='edge'){
            if(!geoEdge)throw Error('Select an edge on the map first.');
            edges.push(geoEdge);
        }else{
            const r=randomBase.find(r=>r.id===+el('regionSelect').value);
            if(!r)throw Error('Select a region first.');
            r.poly.forEach((a,i)=>edges.push({a,b:r.poly[(i+1)%r.poly.length]}));
        }
        const next=randomGeometry(randomBase,edges,randomSeed,...['randomRough','randomDetail','randomScale'].map(id=>+el(id).value/100));
        randomValidate(next);randomNext=next;el('randomApply').disabled=false;el('randomCancel').disabled=false;geoMsg('Preview ready. Apply to save the new border.');
    }catch(e){geoMsg(e.message);}
    draw();
}
const randomDraw=draw;
draw=function(){randomDraw();if(!randomNext||el('tool').value!=='geography')return;
    for(const r of randomNext){if(JSON.stringify(r.poly)===JSON.stringify(randomBase.find(b=>b.id===r.id).poly))continue;
        ctx.beginPath();r.poly.forEach((p,i)=>i?ctx.lineTo(...p):ctx.moveTo(...p));ctx.closePath();ctx.strokeStyle='#55eaff';ctx.lineWidth=2.5/z;ctx.stroke();}
};
el('randomPreview').onclick=()=>previewRandom(true);
el('randomCancel').onclick=()=>{clearRandom();geoMsg('Preview discarded.');draw();};
el('randomApply').onclick=()=>{if(!randomNext)return;if(JSON.stringify(getGeography())!==JSON.stringify(randomBase)){clearRandom();geoMsg('Geography changed; create a new preview.');draw();return;}const next=randomNext;clearRandom();geoEdge=null;geoCommit(next);};
for(const id of ['randomRough','randomDetail','randomScale'])el(id).oninput=()=>{el(id+'Value').textContent=el(id).value+'%';if(randomBase)previewRandom();};
for(const id of ['randomScope','regionSelect','tool','geoMode'])el(id).addEventListener('change',()=>{clearRandom();draw();});
const randomDown=cv.onpointerdown;
cv.onpointerdown=e=>{if(e.button===0&&el('tool').value==='geography')clearRandom();return randomDown(e);};
for(const id of ['undo','redo','geoSmooth','geoReset','load','discardDraft'])el(id).addEventListener(id==='load'?'change':'click',()=>{clearRandom();draw();});
