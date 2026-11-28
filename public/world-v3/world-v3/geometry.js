'use strict';
const W=69511,H=92682, C=1024,S=128;
// Coordinates normalized to the illustrated reference, then scaled to world units.
const regions=[['The Shattered Expanse','28–30','#a6adb1',[[.25,.10],[.38,.035],[.62,.025],[.83,.10],[.69,.18],[.52,.19],[.37,.15]]],['Frostmere Reach','25–27','#929f9e',[[.25,.10],[.37,.15],[.52,.19],[.39,.27],[.30,.34],[.10,.29],[.12,.15]]],['Skallgard Vale','23–26','#a2a9a7',[[.83,.10],[.96,.22],[.89,.28],[.73,.31],[.64,.23],[.69,.18]]],['Whisperpine Wilds','21–24','#899b98',[[.52,.19],[.69,.18],[.64,.23],[.73,.31],[.61,.34],[.48,.30],[.30,.34],[.39,.27]]],['Blackfen Marsh','7–12','#414d43',[[.10,.29],[.30,.34],[.38,.43],[.34,.55],[.29,.62],[.09,.58],[.04,.44]]],['Stormbound Peaks','15–20','#66665b',[[.30,.34],[.48,.30],[.61,.34],[.73,.31],[.66,.44],[.56,.47],[.45,.46],[.38,.43]]],['Eastern Highlands','11–16','#77764d',[[.73,.31],[.89,.28],[.96,.43],[.86,.51],[.69,.53],[.66,.44]]],['Greenreach Wilds','3–8','#414d32',[[.38,.43],[.45,.46],[.56,.47],[.66,.44],[.69,.53],[.63,.65],[.51,.70],[.29,.62],[.34,.55]]],['Coastal Lowlands','1–4','#626b40',[[.69,.53],[.86,.51],[.94,.61],[.80,.69],[.72,.75],[.51,.70],[.63,.65]]],['Amberfall Wilds','30–32','#887047',[[.09,.58],[.29,.62],[.51,.70],[.43,.79],[.34,.93],[.19,.91],[.06,.81]]],['Dawnspire Reach','32–35','#8a7550',[[.51,.70],[.72,.75],[.82,.84],[.70,.91],[.48,.97],[.34,.93],[.43,.79]]]];
const ids=[9,6,7,8,3,5,4,2,1,10,11]; const ranges=['26–30','22–25','24–27','19–23','7–12','15–20','11–16','3–8','1–4','30–32','32–35']; const R=regions.map(([name,levels,color,poly],i)=>({id:ids[i],name,levels:ranges[i],color,poly:poly.map(([x,y])=>[x*W,y*H])}));
const inside=(x,y,p)=>{let b=false;for(let i=0,j=p.length-1;i<p.length;j=i++){let [a,c]=p[i],[d,e]=p[j];if((c>y)!=(e>y)&&x<(d-a)*(y-c)/(e-c)+a)b=!b}return b};
const region=(x,y)=>R.find(r=>inside(x,y,r.poly));
const center=r=>r.poly.reduce((a,p)=>[a[0]+p[0]/r.poly.length,a[1]+p[1]/r.poly.length],[0,0]);
const baseTypes={1:'grass',2:'forest',3:'swamp',4:'grass',5:'mountain',6:'snow',7:'ice',8:'snow',9:'ice',10:'forest',11:'grass'};
const roads=[];
const landmarks=[];
const hash=(x,y)=>{let n=Math.imul(x,374761393)+Math.imul(y,668265263);n=Math.imul(n^(n>>>13),1274126177);return ((n^(n>>>16))>>>0)/4294967296};

function lineDistance(x,y,a,b){let dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy)));return Math.hypot(x-a[0]-t*dx,y-a[1]-t*dy)}
const design=typeof module!=='undefined'&&module.exports?require('./world-design.json'):(globalThis.GFWorldDesign||{marks:[]});
const havens=design.havens||[];
for(const h of havens){const l=landmarks.find(l=>l.name===h.name);if(l)l.p=[h.x,h.y];}
function havenAt(x,y){return havens.find(h=>inside(x,y,h.polygon));}
const startingSpawn=havens.find(h=>h.id==='port-haven')?.spawn;
// Footprints are in world units, relative to the bottom-center sprite anchor.
function objectFootprint(m){
 const t=m.type||m.asset||''; let rx,ry,dy;
 if(t.startsWith('tree-')) [rx,ry,dy]=[16,10,-12];
 else if(t.startsWith('ore-')) [rx,ry,dy]=[28,14,-10];
 else if(t==='rock-pebble'||t.startsWith('foliage-')||t.startsWith('herb-')||['nature-branch','nature-roots','haven-fire','haven-signpost'].includes(t)) return null;
 else if(t.startsWith('rock-')) [rx,ry,dy]=[t==='rock-small'?18:29,13,-10];
 else if(t.startsWith('ruin-')) [rx,ry,dy]=[30,15,-12];
 else if(t.startsWith('nature-')) [rx,ry,dy]=[t.includes('stump')?16:27,12,-8];
 else if(t.startsWith('haven-')) {const w=m.width||({'haven-cart':85,'haven-tent':100,'haven-crates':55,'haven-barrels':50}[t]||150);[rx,ry,dy]=[w*.38,w*.18,-w*.16];}
 else if(m.solid) [rx,ry,dy]=[23,23,0]; else return null;
 return {x:m.x,y:m.y+dy,rx,ry};
}
function footprintContains(f,x,y){return !!f&&((x-f.x)/f.rx)**2+((y-f.y)/f.ry)**2<1;}
const marks=design.marks||[], buckets=new Map();
for(const m of marks){const f=m.kind==='object'?objectFootprint(m):null;const r=Math.max(m.radius||0,f?Math.max(f.rx,Math.abs(f.y-m.y)+f.ry):0);for(let i=Math.floor((m.x-r)/C);i<=Math.floor((m.x+r)/C);i++)for(let j=Math.floor((m.y-r)/C);j<=Math.floor((m.y+r)/C);j++){const k=i+','+j;if(!buckets.has(k))buckets.set(k,[]);buckets.get(k).push(m)}}
const markOrder=new Map(marks.map((m,i)=>[m,i]));
function visibleMarks(left,top,right,bottom){const found=new Set();for(let i=Math.floor(left/C);i<=Math.floor(right/C);i++)for(let j=Math.floor(top/C);j<=Math.floor(bottom/C);j++)for(const m of buckets.get(i+','+j)||[])found.add(m);return [...found].sort((a,b)=>markOrder.get(a)-markOrder.get(b));}
function localMarks(x,y){return buckets.get(Math.floor(x/C)+','+Math.floor(y/C))||[];}
function covers(m,x,y){const dx=x-m.x,dy=y-m.y;return dx*dx+dy*dy<=m.radius*m.radius;}
function marksAt(x,y){return localMarks(x,y).filter(m=>covers(m,x,y));}
function surface(x,y){const a=localMarks(x,y);for(let i=a.length-1;i>=0;i--){const m=a[i];if((m.kind==='terrain'||m.kind==='road')&&covers(m,x,y))return m;}}
function blocked(x,y){return surface(x,y)?.type==='water'||localMarks(x,y).some(m=>(m.kind==='collision'&&covers(m,x,y))||(m.kind==='object'&&footprintContains(objectFootprint(m),x,y)));}
function nearRoad(x,y){return roads.some(p=>p.slice(1).some((b,i)=>lineDistance(x,y,p[i],b)<85))}
function computeProp(i,j){return null;}
const propCache=new Map();
function prop(i,j){const key=i+','+j;if(propCache.has(key))return propCache.get(key);const value=computeProp(i,j);if(propCache.size>=16000)propCache.delete(propCache.keys().next().value);propCache.set(key,value);return value;}
function valid(a,b){if(!region(a,b)||blocked(a,b)||havens.some(h=>h.structures.some(s=>s.asset?footprintContains(objectFootprint({...s,type:s.asset}),a,b):s.type!=="fire"&&Math.abs(a-s.x)<(s.width||96)*.42&&b>s.y-48&&b<s.y+12)))return false;for(let i=Math.floor(a/192)-1;i<=Math.floor(a/192)+1;i++)for(let j=Math.floor(b/192)-1;j<=Math.floor(b/192)+1;j++){let p=prop(i,j);if(p?.solid&&Math.hypot(a-p.x,b-p.y)<23)return false}return true}

function segmentValid(x,y,a,b){const n=Math.max(1,Math.ceil(Math.hypot(a-x,b-y)/8));for(let i=1;i<=n;i++)if(!valid(x+(a-x)*i/n,y+(b-y)*i/n))return false;return true}
if(typeof module!=='undefined'&&module.exports)module.exports={W,H,R,baseTypes,region,center,valid,segmentValid,nearRoad,landmarks,visibleMarks,prop,havens,havenAt,startingSpawn,objectFootprint,footprintContains};
