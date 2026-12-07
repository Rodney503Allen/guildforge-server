'use strict';
const W=69511,H=92682, C=1024,S=128;
// Coordinates normalized to the illustrated reference, then scaled to world units.
const regions=[['The Shattered Expanse','28–30','#a6adb1',[[.25,.10],[.38,.035],[.62,.025],[.83,.10],[.69,.18],[.52,.19],[.37,.15]]],['Frostmere Reach','25–27','#929f9e',[[.25,.10],[.37,.15],[.52,.19],[.39,.27],[.30,.34],[.10,.29],[.12,.15]]],['Skallgard Vale','23–26','#a2a9a7',[[.83,.10],[.96,.22],[.89,.28],[.73,.31],[.64,.23],[.69,.18]]],['Whisperpine Wilds','21–24','#899b98',[[.52,.19],[.69,.18],[.64,.23],[.73,.31],[.61,.34],[.48,.30],[.30,.34],[.39,.27]]],['The Mistwood','7–12','#414d43',[[.10,.29],[.30,.34],[.38,.43],[.34,.55],[.29,.62],[.09,.58],[.04,.44]]],['Stormbound Peaks','15–20','#66665b',[[.30,.34],[.48,.30],[.61,.34],[.73,.31],[.66,.44],[.56,.47],[.45,.46],[.38,.43]]],['Eastern Highlands','11–16','#77764d',[[.73,.31],[.89,.28],[.96,.43],[.86,.51],[.69,.53],[.66,.44]]],['Greenreach Wilds','3–8','#414d32',[[.38,.43],[.45,.46],[.56,.47],[.66,.44],[.69,.53],[.63,.65],[.51,.70],[.29,.62],[.34,.55]]],['Valewynn','1–4','#626b40',[[.69,.53],[.86,.51],[.94,.61],[.80,.69],[.72,.75],[.51,.70],[.63,.65]]],['Amberfall Wilds','30–32','#887047',[[.09,.58],[.29,.62],[.51,.70],[.43,.79],[.34,.93],[.19,.91],[.06,.81]]],['Dawnspire Reach','32–35','#8a7550',[[.51,.70],[.72,.75],[.82,.84],[.70,.91],[.48,.97],[.34,.93],[.43,.79]]]];
const ids=[9,6,7,8,3,5,4,2,1,10,11]; const ranges=['26–30','22–25','24–27','19–23','7–12','15–20','11–16','3–8','1–4','30–32','32–35']; const R=regions.map(([name,levels,color,poly],i)=>({id:ids[i],name,levels:ranges[i],color,poly:poly.map(([x,y])=>[x*W,y*H])}));
const inside=(x,y,p)=>{let b=false;for(let i=0,j=p.length-1;i<p.length;j=i++){let [a,c]=p[i],[d,e]=p[j];if((c>y)!=(e>y)&&x<(d-a)*(y-c)/(e-c)+a)b=!b}return b};
// Index polygon edges by Y band. Ray crossings use the original expression
// and edge order; no simplification or approximation of region boundaries.
const REGION_BAND=128,regionEdges=new Map();
function rebuildRegionEdges(){regionEdges.clear();for(const r of R){const bands=new Map();let l=Infinity,rr=-Infinity,t=Infinity,b=-Infinity;for(let i=0,j=r.poly.length-1;i<r.poly.length;j=i++){const [a,c]=r.poly[i],[d,e]=r.poly[j];l=Math.min(l,a);rr=Math.max(rr,a);t=Math.min(t,c);b=Math.max(b,c);if(c===e)continue;for(let k=Math.floor(Math.min(c,e)/REGION_BAND);k<=Math.floor(Math.max(c,e)/REGION_BAND);k++){let edges=bands.get(k);if(!edges)bands.set(k,edges=[]);edges.push([a,c,d,e]);}}regionEdges.set(r,{bands,l,rr,t,b});}}
function region(x,y){for(const r of R){const q=regionEdges.get(r);if(x<q.l||x>q.rr||y<q.t||y>q.b)continue;let hit=false;for(const [a,c,d,e] of q.bands.get(Math.floor(y/REGION_BAND))||[]){if((c>y)!=(e>y)&&x<(d-a)*(y-c)/(e-c)+a)hit=!hit;}if(hit)return r;}}

const center=r=>r.poly.reduce((a,p)=>[a[0]+p[0]/r.poly.length,a[1]+p[1]/r.poly.length],[0,0]);
const baseTypes={1:'grass',2:'forest',3:'swamp',4:'grass',5:'mountain',6:'snow',7:'ice',8:'snow',9:'ice',10:'forest',11:'grass'};
const roads=[];
const landmarks=[];
const hash=(x,y)=>{let n=Math.imul(x,374761393)+Math.imul(y,668265263);n=Math.imul(n^(n>>>13),1274126177);return ((n^(n>>>16))>>>0)/4294967296};

function lineDistance(x,y,a,b){let dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy)));return Math.hypot(x-a[0]-t*dx,y-a[1]-t*dy)}
const design=typeof module!=='undefined'&&module.exports?require('./world-design.json'):(globalThis.GFWorldDesign||{marks:[]});
const defaultGeography=R.map(r=>({id:r.id,poly:r.poly.map(p=>p.slice())}));
function applyGeography(list=defaultGeography){for(const r of R){const a=list.find(a=>a.id===r.id);if(!a)throw Error('Missing region '+r.id);r.poly=a.poly.map(p=>p.slice());}rebuildRegionEdges();}
function getGeography(){return R.map(r=>({id:r.id,poly:r.poly.map(p=>p.slice())}));}
if(design.geography)applyGeography(design.geography);else rebuildRegionEdges();
const havens=design.havens||[];
for(const h of havens){const l=landmarks.find(l=>l.name===h.name);if(l)l.p=[h.x,h.y];}
function havenAt(x,y){return havens.find(h=>inside(x,y,h.polygon));}
const startingSpawn=havens.find(h=>h.id==='port-haven')?.spawn;
// Footprints are in world units, relative to the bottom-center sprite anchor.
const assetCollisionDefinitions=typeof module!=='undefined'&&module.exports?(()=>{try{return JSON.parse(require('fs').readFileSync(require('path').join(__dirname,'assets/asset-definitions.json'),'utf8'));}catch(e){if(e.code==='ENOENT')return {};throw e;}})():(()=>{const r=new XMLHttpRequest();r.open('GET','/world-v3/assets/asset-definitions.json',false);r.send();return r.status===200?JSON.parse(r.responseText):{};})();
const collisionAssetWidths={'haven-sanctuary': 150, 'haven-merchant': 145, 'haven-workshop': 150, 'haven-travel': 145, 'haven-hunt': 145, 'haven-tavern': 155, 'haven-tent': 100, 'haven-cart': 85, 'haven-fire': 55, 'haven-crates': 55, 'haven-barrels': 50, 'haven-signpost': 38,'tree-oak':150,'tree-oak-gold':150,'tree-autumn':150,'tree-dead':150,'tree-pine':150,'tree-snow-pine':150,'tree-willow':150,'tree-oak-wide':150,'rock-small':80,'rock-boulder':80,'rock-moss':80,'rock-moss-wide':80,'rock-spires':80,'rock-tall':80,'rock-cave':80,'rock-arch':80,'foliage-bush':42,'foliage-berry':42,'foliage-white-bush':42,'foliage-pink-bush':42,'foliage-fern':42,'foliage-grass':42,'foliage-reeds':42,'foliage-broadleaf':42,'foliage-purple':42,'foliage-yellow':42,'foliage-white':42,'foliage-mushrooms':42,'nature-stump':42,'nature-hollow-log':75,'nature-fallen-log':75,'nature-woodpile':75,'nature-stump-large':75,'rock-gray':75,'rock-pebble':75,'nature-branch':75,'nature-roots':75,'ruin-wall':75,'ruin-arch':75,'ruin-pillars':75};
function objectFootprint(m){
 const def=assetCollisionDefinitions[m.type||m.asset];
 if(m.collisionMode==='disabled')return null;
 if(def&&Array.isArray(def.polygons)){
  if(!def.polygons.length)return null;
  const t=m.type||m.asset,w=(m.width||collisionAssetWidths[t]||(/^ore-/.test(t)?80:/^herb-/.test(t)?42:115))*Math.max(.25,Math.min(4,Number(m.scale)||1));
  const polygons=def.polygons.map(p=>p.map(([x,y])=>[m.x+x*w,m.y+y*w]));const pts=polygons.flat(),xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]),l=Math.min(...xs),r=Math.max(...xs),top=Math.min(...ys),b=Math.max(...ys);return {x:(l+r)/2,y:(top+b)/2,rx:(r-l)/2,ry:(b-top)/2,polygons};
 }

 const t=m.type||m.asset||''; let rx,ry,dy;
 const mode=m.collisionMode; const name=t.split('/').pop().replace(/\.[^.]+$/,'').toLowerCase().replace(/-/g,'_');
 const walkable=/^(plowed_soil|seedlings|wheat_crops|ruined_crops|slime_tainted_soil|slime_globs|slime_puddle|slime_residue|dirt_patch|grass_clump|flower_bush|berry_bush|sunflowers|tall_weeds|small_rocks)$/.test(name)||/^(foliage|herb)[_-]/.test(name);
 if(mode==='disabled'||(mode!=='enabled'&&(walkable||(mode!=='auto'&&m.solid===false))))return null;
 if(t.startsWith('tree-')||t.startsWith('world/trees/')) [rx,ry,dy]=[16,10,-12];
 else if(t.startsWith('ore-')) [rx,ry,dy]=[28,14,-10];
 else if(mode!=='enabled'&&(t==='rock-pebble'||t.startsWith('foliage-')||t.startsWith('herb-')||['nature-branch','nature-roots','haven-fire','haven-signpost'].includes(t))) return null;
 else if(t.startsWith('rock-')) [rx,ry,dy]=[t==='rock-small'?18:29,13,-10];
 else if(t.startsWith('ruin-')) [rx,ry,dy]=[30,15,-12];
 else if(t.startsWith('nature-')) [rx,ry,dy]=[t.includes('stump')?16:27,12,-8];
 else if(t.startsWith('haven-')) {const w=m.width||({'haven-cart':85,'haven-tent':100,'haven-crates':55,'haven-barrels':50}[t]||150);[rx,ry,dy]=[w*.38,w*.18,-w*.16];}
 else if(mode==='enabled'||(mode!=='auto'&&m.solid)||/^(farmhouse|barn|hay_shed|water_well|windmill|hay_bales|round_hay_bale|farm_cart|produce_crates|scarecrow|wooden_fence|farm_gate|broken_fence|fence_post|barrel|vegetable_crate|grain_sacks|stone_cluster|tree_stump|rocks|mossy_rocks|fallen_log)$/.test(name)||/^(tree|rock|building|buildings|ruins)\//.test(t.replace(/^world\//,''))) [rx,ry,dy]=[23,23,0]; else return null;
 const scale=Math.max(.25,Math.min(4,Number(m.scale)||1));return {x:m.x,y:m.y+dy*scale,rx:rx*scale,ry:ry*scale};
}
function footprintContains(f,x,y){return !!f&&(f.polygons?f.polygons.some(p=>inside(x,y,p)):((x-f.x)/f.rx)**2+((y-f.y)/f.ry)**2<1);}
const marks=design.marks||[], buckets=new Map(), staticFootprints=new Map(), staticBounds=new Map();
function markPoints(m){return m.path?.length?m.path:[[m.x,m.y]];}
function markBounds(m){const pts=markPoints(m),r=m.radius||0;let l=Infinity,t=Infinity,b=-Infinity,h=-Infinity;for(const [x,y] of pts){l=Math.min(l,x);t=Math.min(t,y);b=Math.max(b,x);h=Math.max(h,y);}return [l-r,t-r,b+r,h+r];}
function markDistance(m,x,y){const p=markPoints(m);let d=Math.hypot(x-p[0][0],y-p[0][1]);for(let i=1;i<p.length;i++){const a=p[i-1],b=p[i];if(a[0]!==b[0]||a[1]!==b[1])d=Math.min(d,lineDistance(x,y,a,b));}return d;}
for(const m of marks){const f=m.kind==='object'?objectFootprint(m):null;const [l,t,r,b]=markBounds(m);staticBounds.set(m,[l,t,r,b]);if(m.kind==='object')staticFootprints.set(m,f);const keys=new Set();const pts=markPoints(m);const add=(a,b)=>{const rad=m.radius||0;for(let i=Math.floor((Math.min(a[0],b[0])-rad)/C);i<=Math.floor((Math.max(a[0],b[0])+rad)/C);i++)for(let j=Math.floor((Math.min(a[1],b[1])-rad)/C);j<=Math.floor((Math.max(a[1],b[1])+rad)/C);j++)keys.add(i+','+j);};if(f){for(let i=Math.floor(Math.min(l,f.x-f.rx)/C);i<=Math.floor(Math.max(r,f.x+f.rx)/C);i++)for(let j=Math.floor(Math.min(t,f.y-f.ry)/C);j<=Math.floor(Math.max(b,f.y+f.ry)/C);j++)keys.add(i+','+j);}else{add(pts[0],pts[0]);for(let k=1;k<pts.length;k++)add(pts[k-1],pts[k]);}for(const k of keys){if(!buckets.has(k))buckets.set(k,[]);buckets.get(k).push(m);}}
const markOrder=new Map(marks.map((m,i)=>[m,i]));
function visibleMarks(left,top,right,bottom){const found=new Set();for(let i=Math.floor(left/C);i<=Math.floor(right/C);i++)for(let j=Math.floor(top/C);j<=Math.floor(bottom/C);j++)for(const m of buckets.get(i+','+j)||[])found.add(m);return [...found].sort((a,b)=>markOrder.get(a)-markOrder.get(b));}
function localMarks(x,y){return buckets.get(Math.floor(x/C)+','+Math.floor(y/C))||[];}
function covers(m,x,y){const b=staticBounds.get(m);if(b&&(x<b[0]||y<b[1]||x>b[2]||y>b[3]))return false;return markDistance(m,x,y)<=m.radius;}
function marksAt(x,y){return localMarks(x,y).filter(m=>covers(m,x,y));}
function surface(x,y){const a=localMarks(x,y);for(let i=a.length-1;i>=0;i--){const m=a[i];if((m.kind==='terrain'||m.kind==='road')&&covers(m,x,y))return m;}}
// Elevation brush stamps set absolute levels; later stamps override earlier ones.
function elevationAt(x,y,list=localMarks(x,y)){for(let i=list.length-1;i>=0;i--){const m=list[i];if(m.kind==='elevation'&&covers(m,x,y))return Number(m.type.slice(-1))||0;}return 0;}
// Sample a 16-unit grid for procedural cliff shading; movement uses the same grid.
function terrainHeight(x,y,list=localMarks(x,y)){
 let h=0;for(const m of list){if(m.kind!=='elevation')continue;const d=markDistance(m,x,y);if(d>=m.radius)continue;if(!m.type.startsWith('sculpt-')){h=(Number(m.type.slice(-1))||0)*24;continue;}const t=1-d/m.radius,w=t*t*(3-2*t),a=Math.max(1,Math.min(400,Number(m.strength)||40));switch(m.type){case 'sculpt-raise':h+=a*w;break;case 'sculpt-lower':h-=a*w;break;case 'sculpt-flatten':h+=(a-h)*w;break;case 'sculpt-cliff':h=a;break;}h=Math.max(0,Math.min(1200,h));}return h;
}
function groundElevation(x,y,list){return terrainHeight(x,y,list);}
function slopeShade(x,y,list){const dx=(terrainHeight(x+8,y,list)-terrainHeight(x-8,y,list))/16,dy=(terrainHeight(x,y+8,list)-terrainHeight(x,y-8,list))/16;return Math.max(-.38,Math.min(.28,(-dx-dy)*.28));}
// Opaque earthen faces, kept inside the high-side collision cell.
function dirtWallRects(c){const out=[];const r=(x,y,w,h,fill)=>{if(w>0&&h>0)out.push({x:c.x+x,y:c.y+y,w,h,fill});};
const depth=d=>Math.min(15,8+3*d);const seed=Math.abs(Math.imul(c.x,73856093)^Math.imul(c.y,19349663));
if(c.h>c.north){r(0,0,16,5,'#59402c');r(0,4,16,2,'#a17a4c');}
if(c.h>c.west){r(0,0,6,16,'#795437');r(0,0,2,16,'#493322');r(5,0,1,16,'#b18a58');}
if(c.h>c.east){r(10,0,6,16,'#805b3d');r(14,0,2,16,'#4b3425');r(10,0,1,16,'#b38b58');}
if(c.h>c.south){const d=depth(c.h-c.south),t=16-d;r(0,t,16,d,'#89613e');r(0,t,16,2,'#bd925c');r(0,t+2,16,2,'#a0784d');r(0,14,16,2,'#493326');r(0,12,16,2,'#69472f');const k=3+seed%9;r(k,t+4,1,Math.max(1,10-t),'#5e402b');r(k+1,t+5,2,2,'#a78056');r((k+7)%14,11,2,1,'#c19b6d');}
return out;}
function cliffCells(left,top,right,bottom,list){const e=list.filter(m=>m.kind==='elevation');if(!e.length)return [];left=Math.max(left,Math.min(...e.map(m=>markBounds(m)[0]))-16);top=Math.max(top,Math.min(...e.map(m=>markBounds(m)[1]))-16);right=Math.min(right,Math.max(...e.map(m=>markBounds(m)[2]))+16);bottom=Math.min(bottom,Math.max(...e.map(m=>markBounds(m)[3]))+16);const cells=[];for(let y=Math.floor(top/16)*16;y<bottom;y+=16)for(let x=Math.floor(left/16)*16;x<right;x+=16){const h=groundElevation(x,y,e);if(!h)continue;const south=groundElevation(x,y+16,e),north=groundElevation(x,y-16,e),west=groundElevation(x-16,y,e),east=groundElevation(x+16,y,e);if(h>south||h>north||h>west||h>east)cells.push({x,y,h,south,north,west,east});}return cells;}
// Shared visual cliff geometry. World coordinates and collision remain unchanged.
const CLIFF_PAD=112;
function cliffFaces(left,top,right,bottom,list){
 const es=list.filter(m=>m.kind==='elevation'&&!m.type.startsWith('sculpt-')); if(!es.length)return [];
 const surfaces=list.filter(m=>m.kind==='terrain'||m.kind==='road'), faces=[];
 const step=8, pad=CLIFF_PAD;
 function material(x,y){let t;for(let i=surfaces.length-1;i>=0;i--){const m=surfaces[i];if(covers(m,x,y)){t=m.type;break;}}if(!t||t==='road'||t==='water')t=baseTypes[region(x,y)?.id];return t==='mountain'?'stone':t==='sand'?'sandstone':t==='snow'||t==='ice'?'ice':'dirt';}
 // Sample the actual brush strokes, not the collision grid. Global lattice keeps chunk edges identical.
 const bounds=es.map(markBounds), tiles=new Set();
 for(const [l,t,r,b] of bounds)for(let y=Math.floor(Math.max(t-step,top-pad)/step)*step;y<Math.min(b+step,bottom+pad);y+=step)for(let x=Math.floor(Math.max(l-step,left-pad)/step)*step;x<Math.min(r+step,right+pad);x+=step)tiles.add(x+','+y);
 const cache=new Map();function height(x,y){const k=x+','+y;if(!cache.has(k))cache.set(k,elevationAt(x,y,es));return cache.get(k);}
 const segments=[];
 for(const key of tiles){const [x,y]=key.split(',').map(Number), p=[[x,y],[x+step,y],[x+step,y+step],[x,y+step]], h=p.map(a=>height(...a));
 for(let level=1;level<=3;level++){const v=h.map(n=>n>=level), hits=[];for(let i=0;i<4;i++){const j=(i+1)%4;if(v[i]===v[j])continue;let a=p[i],b=p[j],av=v[i];for(let k=0;k<5;k++){const m=[(a[0]+b[0])/2,(a[1]+b[1])/2];if((height(...m)>=level)===av)a=m;else b=m;}hits.push([i,[(a[0]+b[0])/2,(a[1]+b[1])/2]]);}
 if(hits.length===2)segments.push([level,hits[0][1],hits[1][1]]);else if(hits.length===4){const same=(height(x+step/2,y+step/2)>=level)===v[0];for(const [i,j] of (same?[[0,1],[2,3]]:[[0,3],[1,2]]))segments.push([level,hits[i][1],hits[j][1]]);}
 }}
 // Coincident contours represent a multi-level drop. Merge them into one face.
 const merged=new Map();for(const [level,a,b] of segments){const k=[a.join(','),b.join(',')].sort().join('|');const old=merged.get(k);if(old)old.count++;else merged.set(k,{level,a,b,count:1});}
 // Share projected vertices across adjacent segments, including chunk boundaries.
 const edges=[], vertices=new Map();
 for(const {level,a,b,count} of merged.values()){
  const dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);if(len<.01)continue;
  const mx=(a[0]+b[0])/2,my=(a[1]+b[1])/2;let nx=-dy/len,ny=dx/len;
  if(height(mx+nx*2,my+ny*2)>=level){nx=-nx;ny=-ny;}
  const keys=[a,b].map(p=>level+':'+p.join(','));
  for(const k of keys){const v=vertices.get(k)||[0,0,0,0];v[0]+=nx;v[1]+=ny;v[2]+=count;v[3]++;vertices.set(k,v);}
  edges.push({a,b,keys,nx,ny,mx,my});
 }
 function projected(p,k){const v=vertices.get(k),len=Math.hypot(v[0],v[1])||1,nx=v[0]/len,ny=v[1]/len;return [p[0]-4*nx,p[1]-4*ny-24*v[2]/v[3]*Math.max(0,ny)];}
 for(const {a,b,keys,nx,ny,mx,my} of edges){const rim=[projected(a,keys[0]),projected(b,keys[1])];let points=[...rim,b,a];const area=points.reduce((sum,p,i)=>{const q=points[(i+1)%points.length];return sum+p[0]*q[1]-q[0]*p[1];},0);if(area<0)points.reverse();faces.push({material:material(mx-nx*5,my-ny*5),points,rim,base:[a,b],normal:[nx,ny],sort:my});}
 return faces.sort((a,b)=>a.sort-b.sort);

}
// Decorative marks are deterministic, visual-only, and anchored to world coordinates.
function cliffDetails(faces){const out=[];for(const f of faces){const [a,b]=f.base,[nx,ny]=f.normal;const x=(a[0]+b[0])/2,y=(a[1]+b[1])/2;const h=hash(Math.round(x*4),Math.round(y*4));const r=[(f.rim[0][0]+f.rim[1][0])/2,(f.rim[0][1]+f.rim[1][1])/2];const grass=f.material==='dirt';if(h<.32&&grass){const gx=r[0]-nx*2,gy=r[1]-ny*2;out.push({kind:'grass',x:gx,y:gy,size:3+h*9,color:'#85864b'});}if(ny>.2&&h>.68){const d=5+hash(Math.round(y),Math.round(x))*12;out.push({kind:'stone',x:x+nx*d,y:y+ny*d,size:2+(h-.68)*13,color:f.material==='ice'?'#a1b4bc':f.material==='sandstone'?'#a38b69':'#77705a'});}}return out;}
function blocked(x,y){return surface(x,y)?.type==='water'||localMarks(x,y).some(m=>(m.kind==='collision'&&covers(m,x,y))||(m.kind==='object'&&footprintContains(staticFootprints.get(m),x,y)));}
function nearRoad(x,y){return roads.some(p=>p.slice(1).some((b,i)=>lineDistance(x,y,p[i],b)<85))}
function computeProp(i,j){return null;}
const propCache=new Map();
function prop(i,j){const key=i+','+j;if(propCache.has(key))return propCache.get(key);const value=computeProp(i,j);if(propCache.size>=16000)propCache.delete(propCache.keys().next().value);propCache.set(key,value);return value;}
function valid(a,b){if(!region(a,b)||blocked(a,b)||havens.some(h=>h.structures.some(s=>s.asset?footprintContains(objectFootprint({...s,type:s.asset}),a,b):s.type!=="fire"&&Math.abs(a-s.x)<(s.width||96)*.42&&b>s.y-48&&b<s.y+12)))return false;for(let i=Math.floor(a/192)-1;i<=Math.floor(a/192)+1;i++)for(let j=Math.floor(b/192)-1;j<=Math.floor(b/192)+1;j++){let p=prop(i,j);if(p?.solid&&Math.hypot(a-p.x,b-p.y)<23)return false}return true}

function segmentValid(x,y,a,b){const distance=Math.hypot(a-x,b-y),n=Math.max(1,Math.ceil(distance/4));let h=groundElevation(x,y);for(let i=1;i<=n;i++){const px=x+(a-x)*i/n,py=y+(b-y)*i/n,next=groundElevation(px,py);if(!valid(px,py)||Math.abs(next-h)>distance/n+.05)return false;h=next;}return true}
// Player-only lower-body collision. Coordinates remain anchored at the feet.
const PLAYER_COLLISION=Object.freeze({halfWidth:12,top:-26,bottom:3});
// Sample a rounded capsule, including its boundary and interior.
const playerCollisionSamples=(()=>{const out=[[0,0]];for(let y=-26;y<=3;y+=4){const dy=Math.max(0,-14-y,y+9);const w=Math.sqrt(Math.max(0,144-dy*dy));out.push([-w,y],[w,y]);for(let x=-8;x<=8;x+=4)if(Math.abs(x)<w)out.push([x,y]);}out.push([0,3]);return out;})();
function playerFootprintValid(x,y,check=valid){return playerCollisionSamples.every(([dx,dy])=>check(x+dx,y+dy));}
function playerSegmentValid(x,y,a,b,check=valid,height=groundElevation){
 const distance=Math.hypot(a-x,b-y),n=Math.max(1,Math.ceil(distance/4));let h=height(x,y);
 // Permit escape from old saved positions that overlap the new footprint, but never add new blocked samples.
 let blockedSamples=new Set();playerCollisionSamples.forEach(([dx,dy],i)=>{if(!check(x+dx,y+dy))blockedSamples.add(i);});
 for(let i=1;i<=n;i++){const px=x+(a-x)*i/n,py=y+(b-y)*i/n,next=height(px,py);if(!check(px,py)||Math.abs(next-h)>distance/n+.05)return false;const nextBlocked=new Set();for(let j=0;j<playerCollisionSamples.length;j++){const [dx,dy]=playerCollisionSamples[j];if(!check(px+dx,py+dy)){if(!blockedSamples.has(j))return false;nextBlocked.add(j);}}blockedSamples=nextBlocked;h=next;}return true;
}
if(typeof module!=='undefined'&&module.exports)module.exports={W,H,R,baseTypes,region,center,valid,surface,segmentValid,playerSegmentValid,playerFootprintValid,PLAYER_COLLISION,nearRoad,landmarks,visibleMarks,prop,havens,havenAt,startingSpawn,objectFootprint,footprintContains,groundElevation,terrainHeight,slopeShade,cliffCells,dirtWallRects,cliffFaces,cliffDetails,CLIFF_PAD,markPoints,markBounds,markDistance,covers};
