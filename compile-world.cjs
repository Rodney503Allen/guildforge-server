const fs=require('fs'),path=require('path'),crypto=require('crypto'),sharp=require('sharp');
const root=path.resolve('public/world-v3'),raw=fs.readFileSync(path.join(root,'world-design.json')),G=require(path.join(root,'geometry.js')),size=1024;
const grassModule=path.join(root,'grass-layer.js'), grass=require(grassModule), grassDesign=JSON.parse(raw), grassStrokes=grassDesign.grassLayer||[], depthObjects=[...(grassDesign.marks||[]).filter(m=>m.kind==='object'),...(grassDesign.havens||[]).flatMap(h=>h.structures||[])];
const resources=require(path.join(root,'gathering-registry.json'));
const types={mountain:'mountain',swamp:'swamp',forest:'forest',grass:'plains',plains:'plains',road:'dirt',dirt:'dirt',sand:'sand',water:'water',snow:'snow',ice:'ice'},colors={mountain:'#66635c',swamp:'#444b36',forest:'#42462b',grass:'#626b40',plains:'#626b40',road:'#93805c',dirt:'#80694c',sand:'#b7a078',water:'#30494c',snow:'#b9c6c7',ice:'#a6adb1'};
// Terrain transition settings (world pixels).
const BLEND_WIDTH=64, PAD=256, EXT=size+2*PAD;
// Smart terrain is visual only. Widths are approximate world-pixel falloffs.
const SMART_TERRAIN=true;
const SMART_RULES={
 ocean:{plains:['sand',150],forest:['sand',110],mountain:['mountain',65],dirt:['sand',110],swamp:['dirt',65],snow:['sand',85],ice:['ice',50]},
 water:{plains:['dirt',55],forest:['dirt',50],swamp:['dirt',35],snow:['ice',50],mountain:['mountain',45]},
 mountain:{plains:['dirt',80],forest:['dirt',65]},
 swamp:{plains:['dirt',65]}
};
const smoothstep=t=>{t=Math.max(0,Math.min(1,t));return t*t*(3-2*t);};
// A blurred binary mask gives a stable, approximately distance-based edge falloff.
async function smartBlur(mask,width){return sharp(mask,{raw:{width:EXT,height:EXT,channels:1}}).blur(width/2).greyscale().raw().toBuffer();}

const extendedSvg=body=>Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${EXT}" height="${EXT}" viewBox="${-PAD} ${-PAD} ${EXT} ${EXT}">${body}</svg>`);
// Deterministic world-space displacement: identical on either side of a chunk seam.
function displacement(x,y){return [7*Math.sin(x*.071+y*.039)+5*Math.sin(y*.113-x*.025),7*Math.sin(y*.067-x*.043)+5*Math.sin(x*.101+y*.031)];}
const svg=body=>Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1024" height="1024">${body}</svg>`);
async function main(){
 const hash=crypto.createHash('sha256').update(raw).update(fs.readFileSync(path.join(root,'geometry.js'))).update(fs.readFileSync(__filename));
 hash.update(fs.readFileSync(grassModule));
 const surfaceAt=grass.surfaceIndex(grassDesign.marks||[]);
 const exclude=grass.exclusions(grassDesign.marks||[],depthObjects.map(o=>({...o,type:o.type||o.asset})),G.objectFootprint);
 const grassIndex=new Map(),grassArt=new Map(),grassHashes={};
 for(const stroke of grassStrokes){if(!stroke.path?.length)continue;const [l,t,r,b]=grass.bounds(stroke);for(let j=Math.floor((t-grass.PAD)/size);j<=Math.floor((b+grass.PAD)/size);j++)for(let i=Math.floor((l-grass.PAD)/size);i<=Math.floor((r+grass.PAD)/size);i++){const k=i+','+j;if(!grassIndex.has(k))grassIndex.set(k,[]);grassIndex.get(k).push(stroke);}}
 for(const name of new Set(grassStrokes.filter(s=>s.mode!=='erase').flatMap(s=>s.assets||[]))){if(!/^world\/grass\/[\w .\/-]+\.(png|webp|jpe?g)$/i.test(name)||name.includes('..'))throw Error('Invalid grass asset: '+name);const buf=fs.readFileSync(path.join(root,'assets',name));hash.update(buf);grassHashes[name]=crypto.createHash('sha256').update(buf).digest('hex');const meta=await sharp(buf).metadata();grassArt.set(name,{buf,ratio:meta.height/meta.width,variants:new Map()});}
 async function compileGrass(list,x,y,marks,dir,key){
 const items=grass.owned(list,x,y,size,(px,py,s)=>{const r=G.region(px,py);return !!r&&(!s.regionPoly||!exclude(px,py))&&grass.allowedSurface(surfaceAt,px,py,G.baseTypes[r.id],!!s.regionPoly);});
 const pages=[];let page={height:0,width:0,layers:[],bands:[]};
 async function flush(){if(!page.bands.length)return;const file=key+'.grass'+pages.length+'.webp';await sharp({create:{width:page.width,height:page.height,channels:4,background:'#00000000'}}).composite(page.layers).webp({lossless:true}).toFile(path.join(dir,file));pages.push({file,bands:page.bands});page={height:0,width:0,layers:[],bands:[]};}
 for(const band of grass.bands(items,grass.depthCuts(depthObjects,x,y,size))){const rows=[];for(const a of band.items){const art=grassArt.get(a.name);if(!art)continue;const w=Math.max(1,Math.round(a.w)),h=Math.max(1,Math.round(a.w*art.ratio));if(h>2048)throw Error('Grass asset is too tall: '+a.name);const k=w+','+h;if(!art.variants.has(k))art.variants.set(k,sharp(art.buf).resize(w,h,{fit:'fill'}).ensureAlpha().png().toBuffer());rows.push({x:Math.round(a.px-w/2),y:Math.round(a.py-h),w,h,buf:await art.variants.get(k)});}
 if(!rows.length)continue;const l=Math.min(...rows.map(a=>a.x)),t=Math.min(...rows.map(a=>a.y)),r=Math.max(...rows.map(a=>a.x+a.w)),b=Math.max(...rows.map(a=>a.y+a.h)),w=r-l,h=b-t;if(w>2048||h>2048)throw Error('Grass batch exceeds atlas size');if(page.height+h+2>2048)await flush();const tile=await sharp({create:{width:w,height:h,channels:4,background:'#00000000'}}).composite(rows.map(a=>({input:a.buf,left:a.x-l,top:a.y-t}))).png().toBuffer();page.layers.push({input:tile,left:0,top:page.height});page.bands.push({x:l,y:t,w,h,ay:page.height,depth:band.depth});page.height+=h+2;page.width=Math.max(page.width,w);}
 await flush();return pages;
 }
 const args=process.argv.slice(2),full=args.includes('--full'),status=args.includes('--status'); const workers=Number(args[args.indexOf('--workers')+1]||4); if(args.includes('--workers')&&(!Number.isInteger(workers)||workers<1||workers>16))throw Error('Workers must be 1–16'); const concurrency=args.includes('--workers')?workers:4; const terrainHashes={}; const pixels=new Map();for(const asset of new Set(Object.values(types))){const file=path.join(root,'assets','terrain-'+asset+'.png');if(!fs.existsSync(file)){console.warn('Missing terrain texture:',file);continue;}const buf=fs.readFileSync(file);hash.update(buf);terrainHashes[asset]=crypto.createHash('sha256').update(buf).digest('hex');const tile=await sharp(buf).resize(512,512,{fit:'fill'}).flatten({background:colors[asset]||colors.grass}).png().toBuffer();pixels.set(asset,await sharp(tile).toColourspace('srgb').removeAlpha().raw().toBuffer());}
 const cliffAssets={};for(const name of ['dirt','stone','sandstone','ice']){const file=path.join(root,'assets','cliff-'+name+'.png');const buf=fs.readFileSync(file);hash.update(buf);terrainHashes['cliff-'+name]=crypto.createHash('sha256').update(buf).digest('hex');cliffAssets[name]=(await sharp(buf).resize(128,128).png().toBuffer()).toString('base64');}
 hash.update(JSON.stringify(resources));const version=hash.digest('hex').slice(0,12)+'-'+Date.now().toString(36),test=process.argv[2]==='--test',dir=path.join(root,'compiled',test?'test-chunk':version);if(!status)fs.mkdirSync(dir,{recursive:true});const keys=[];const cacheDir=path.join(root,'compiled','.cache-v439');fs.mkdirSync(cacheDir,{recursive:true});const digest=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');const revision=digest(fs.readFileSync(__filename).toString());let rendered=0,reused=0,empty=0;const started=Date.now();let processed=0;
 async function chunk(i,j){const x=i*size,y=j*size,key=i+','+j;const all=G.visibleMarks(x,y,x+size,y+size),marks=G.visibleMarks(x-PAD,y-PAD,x+size+PAD,y+size+PAD).filter(m=>m.kind==='terrain'||m.kind==='road'),objects=all.filter(m=>m.kind==='object'&&m.x>=x&&m.x<x+size&&m.y>=y&&m.y<y+size);for(let a=Math.floor(x/192);a<=Math.floor((x+size)/192);a++)for(let b=Math.floor(y/192);b<=Math.floor((y+size)/192);b++){const p=G.prop(a,b);if(p&&p.x>=x&&p.x<x+size&&p.y>=y&&p.y<y+size)objects.push(p);}
 const shapes=G.R.filter(r=>Math.min(...r.poly.map(p=>p[0]))<x+size+PAD&&Math.max(...r.poly.map(p=>p[0]))>x-PAD&&Math.min(...r.poly.map(p=>p[1]))<y+size+PAD&&Math.max(...r.poly.map(p=>p[1]))>y-PAD).map(r=>({type:G.baseTypes[r.id],color:r.color,shape:`<polygon points="${r.poly.map(p=>[p[0]-x,p[1]-y].join(',')).join(' ')}" fill="white"/>`}));
 const regionShapes=shapes.map(q=>q.shape).join('');
 for(const q of marks)if([q.x,q.y,q.radius].every(Number.isFinite)&&q.radius>0){const p=G.markPoints(q);const shape=(r,opacity)=>p.length===1?`<circle cx="${p[0][0]-x}" cy="${p[0][1]-y}" r="${r}" fill="white" opacity="${opacity}"/>`:`<polyline points="${p.map(a=>[a[0]-x,a[1]-y].join(',')).join(' ')}" fill="none" stroke="white" stroke-width="${2*r}" stroke-linecap="round" stroke-linejoin="round" opacity="${opacity}"/>`;const soft=Math.max(0,Math.min(.95,q.softness??.52));shapes.push({type:q.type,road:q.kind==='road',shape:!q.brush||q.brush==='hard'?shape(q.radius,1):Array.from({length:12},(_,i)=>shape(q.radius*(1-soft*i/11),1/(12-i))).join('')});}
 const groups=[];for(const s of shapes){const last=groups.at(-1);if(last&&last.type===s.type&&last.color===s.color&&last.road===s.road)last.shape+=s.shape;else groups.push({...s});}
 const heights=G.visibleMarks(x-16,y-16,x+size+16,y+size+16).filter(m=>m.kind==='elevation'); const cliffs=G.cliffFaces(x,y,x+size,y+size,G.visibleMarks(x-G.CLIFF_PAD,y-G.CLIFF_PAD,x+size+G.CLIFF_PAD,y+size+G.CLIFF_PAD)); const localGrass=grassIndex.get(key)||[]; const fingerprint=digest([revision,heights,cliffs,groups,regionShapes,terrainHashes,groups.length>1||heights.length?[x,y]:null]),cached=path.join(cacheDir,fingerprint+'.webp');
 let terrain=false;
 if(!groups.length){empty++;}else if(!test&&!full&&fs.existsSync(cached)){terrain=true;reused++;if(!status){const dest=path.join(dir,key+'.webp');try{fs.linkSync(cached,dest);}catch{fs.copyFileSync(cached,dest);}}}else if(status){rendered++;terrain=true;}else{
 const layers=[];
 // Encode the final visible material weights, respecting paint order and soft brushes.
 // Each material is a separate grayscale coverage channel, not a blurred texture.
 const materials=[...new Set(groups.map(g=>types[g.type]||g.type))];
 const masks=[];
 for(const material of materials){
   const body=groups.map(g=>g.shape.replace(/"white"/g,(types[g.type]||g.type)===material?'"white"':'"black"')).join('');
   const hard=await sharp(extendedSvg(body)).flatten({background:'#000000'}).greyscale().raw().toBuffer();
   const soft=material==='water'?hard:await sharp(hard,{raw:{width:EXT,height:EXT,channels:1}}).blur(BLEND_WIDTH/4).greyscale().raw().toBuffer();
   const group=groups.find(g=>(types[g.type]||g.type)===material);
   const fallback=colors[group.type]||group.color||colors.grass;
   const texture=pixels.get(material)||await sharp({create:{width:512,height:512,channels:3,background:fallback}}).raw().toBuffer();
   masks.push({material,hard,soft,texture});
 }
 // Build transition proximity masks from the same ordered material coverage.
 const smartMasks=new Map();
 let roadMask=null;
 if(SMART_TERRAIN){
   if(groups.some(g=>g.road))roadMask=await sharp(extendedSvg(groups.map(g=>g.shape.replace(/"white"/g,g.road?'"white"':'"black"')).join(''))).flatten({background:'#000'}).greyscale().raw().toBuffer();
   const land=await sharp(extendedSvg(regionShapes)).flatten({background:'#000'}).greyscale().raw().toBuffer();
   const ocean=Buffer.from(land.map(v=>255-v));
   for(const [source,rules] of Object.entries(SMART_RULES)){
     const mask=source==='ocean'?ocean:masks.find(m=>m.material===source)?.hard;
     if(!mask)continue;
     for(const width of new Set(Object.values(rules).map(r=>r[1])))smartMasks.set(source+':'+width,await smartBlur(mask,width));
   }
 }
 const out=Buffer.alloc(size*size*4);
 const water=masks.find(m=>m.material==='water');
 for(let py=0;py<size;py++)for(let px=0;px<size;px++){
   const center=(py+PAD)*EXT+px+PAD;
   let coverage=0;for(const m of masks)coverage+=m.hard[center];
   if(!coverage)continue;
   const [dx,dy]=displacement(x+px,y+py);
   const sample=(py+PAD+Math.round(dy))*EXT+px+PAD+Math.round(dx);
   const ti=((py%512)*512+px%512)*3;
   let total=0,r=0,g=0,b=0;
   const waterWeight=water?water.hard[center]/coverage:0;
   for(const m of masks){if(m.material==='water')continue;const w=m.soft[sample];total+=w;r+=w*m.texture[ti];g+=w*m.texture[ti+1];b+=w*m.texture[ti+2];}
   if(!total){for(const m of masks){if(m.material==='water')continue;const w=m.hard[center];total+=w;r+=w*m.texture[ti];g+=w*m.texture[ti+1];b+=w*m.texture[ti+2];}}
   // Apply transition materials only to land, preserving water and authored sand/roads.
   if(SMART_TERRAIN && total && waterWeight<1){
     let dominant=null;
     for(const m of masks)if(m.material!=='water'&&(!dominant||m.hard[center]>dominant.hard[center]))dominant=m;
     if(dominant&&dominant.hard[center]){
       for(const [source,rules] of Object.entries(SMART_RULES).reverse()){
         const rule=rules[dominant.material];if(!rule)continue;
         const [material,width]=rule, proximity=smartMasks.get(source+':'+width),tex=pixels.get(material);
         if(!proximity||!tex)continue;
         const strength=smoothstep((proximity[sample]/255-.025)/.40)*.95*(1-(roadMask?.[center]||0)/255);
         if(strength<=0)continue;
         // Darken the immediate shoreline for damp sand or soil.
         const wet=(source==='ocean'||source==='water')?1-.22*smoothstep((proximity[sample]/255-.20)/.35):1;
         r=r*(1-strength)+tex[ti]*wet*total*strength;
         g=g*(1-strength)+tex[ti+1]*wet*total*strength;
         b=b*(1-strength)+tex[ti+2]*wet*total*strength;
       }
     }
   }
   const k=(py*size+px)*4,land=1-waterWeight;
   out[k]=Math.round((total?r/total:0)*land+(water?water.texture[ti]*waterWeight:0));
   out[k+1]=Math.round((total?g/total:0)*land+(water?water.texture[ti+1]*waterWeight:0));
   out[k+2]=Math.round((total?b/total:0)*land+(water?water.texture[ti+2]*waterWeight:0));
   out[k+3]=Math.min(255,coverage);
 }
 if(heights.length){const step=8,n=size/step+1,shade=new Float32Array(n*n);for(let j=0;j<n;j++)for(let i=0;i<n;i++)shade[j*n+i]=G.slopeShade(x+i*step,y+j*step,heights);for(let py=0;py<size;py++)for(let px=0;px<size;px++){const i=Math.floor(px/step),j=Math.floor(py/step),u=px/step-i,v=py/step-j,a=shade[j*n+i]*(1-u)+shade[j*n+i+1]*u,b=shade[(j+1)*n+i]*(1-u)+shade[(j+1)*n+i+1]*u,q=a*(1-v)+b*v,k=(py*size+px)*4;for(let c=0;c<3;c++)out[k+c]=Math.round(q>0?out[k+c]+(255-out[k+c])*q:out[k+c]*(1+q));}}
 layers.push({input:out,raw:{width:size,height:size,channels:4}});
 if(cliffs.length){
 const defs=Object.entries(cliffAssets).map(([name,base64])=>`<pattern id="cliff-${name}" patternUnits="userSpaceOnUse" width="128" height="128"><image width="128" height="128" xlink:href="data:image/png;base64,${base64}"/></pattern>`).join('');
 const pathOf=points=>points.map(([a,b],i)=>`${i?'L':'M'}${a-x} ${b-y}`).join(' ');
 const shadow=cliffs.filter(f=>f.normal[1]>.2).map(f=>pathOf(f.base)).join(" ");
 const shadows=[22,14,7].map(w=>`<path d="${shadow}" fill="none" stroke="#14140c" stroke-opacity=".12" stroke-width="${w}" stroke-linecap="round"/>`).join("");
 const face=['dirt','stone','sandstone','ice'].map(material=>{const d=cliffs.filter(f=>f.material===material).map(f=>pathOf(f.points)+'Z').join(' ');return d?`<path d="${d}" fill="url(#cliff-${material})"/><path d="${d}" fill="black" fill-opacity=".24"/>`:'';}).join('')+`<path d="${cliffs.map(f=>pathOf(f.rim)).join(' ')}" fill="none" stroke="#5f5b37" stroke-opacity=".30" stroke-width="4" stroke-linecap="round"/>`;
 const details=G.cliffDetails(cliffs).map(d=>{const a=d.x-x,b=d.y-y,s=d.size;return d.kind==='grass'?`<path d="M${a-s*.6} ${b}l${-s*.2} ${-s} M${a} ${b}l${s*.15} ${-s*1.3} M${a+s*.4} ${b}l${s*.4} ${-s*.7}" stroke="${d.color}" stroke-width="1.3" fill="none"/>`:`<ellipse cx="${a}" cy="${b+1}" rx="${s}" ry="${s*.55}" fill="#302d20"/><ellipse cx="${a}" cy="${b}" rx="${s*.85}" ry="${s*.5}" fill="${d.color}"/>`;}).join('');
 layers.push({input:await sharp(svg(`<defs>${defs}</defs>${shadows}${face}${details}`)).png().toBuffer()});} if(layers.length){const result=await sharp({create:{width:size,height:size,channels:4,background:'#00000000'}}).composite(layers).png().toBuffer();const stats=await sharp(result).stats();terrain=stats.channels[3].max>0;if(terrain)await sharp(result).webp({quality:85,alphaQuality:100}).toFile(path.join(dir,key+'.webp'));}
 if(terrain){rendered++;if(!test){const tmp=cached+'.'+key+'.tmp';try{fs.linkSync(path.join(dir,key+'.webp'),tmp);}catch{fs.copyFileSync(path.join(dir,key+'.webp'),tmp);}if(fs.existsSync(cached))fs.unlinkSync(tmp);else fs.renameSync(tmp,cached);}}} if(status)return terrain;const grassPages=localGrass.length?await compileGrass(localGrass,x,y,marks,dir,key):[];if(!terrain&&!objects.length&&!grassPages.length)return false;fs.writeFileSync(path.join(dir,key+'.json'),JSON.stringify({objects,terrain,grass:grassPages}));keys.push(key);return terrain;}
 if(test){const i=Number(process.argv[3]||63),j=Number(process.argv[4]||55);if(!Number.isInteger(i)||!Number.isInteger(j))throw Error('Invalid chunk coordinates');if(!await chunk(i,j))throw Error('Test chunk has no visible terrain');console.log('Visible terrain verified:',path.join(dir,`${i},${j}.webp`));return;}
 const jobs=[];for(let j=0;j<128;j++)for(let i=0;i<96;i++)jobs.push([i,j]);let cursor=0;await Promise.all(Array.from({length:concurrency},async()=>{while(cursor<jobs.length){const [i,j]=jobs[cursor++];await chunk(i,j);if(++processed%250===0)console.log(`Progress: ${processed}/12288 | rendered ${rendered} | cached ${reused} | ${((Date.now()-started)/1000).toFixed(1)}s`);}}));console.log({rendered,reused,empty,seconds:(Date.now()-started)/1000});if(status)return;keys.sort();
 if(!keys.length)throw Error('No chunks compiled');const spawn=G.startingSpawn;const check=path.join(dir,`${Math.floor(spawn.x/size)},${Math.floor(spawn.y/size)}.webp`);if(!fs.existsSync(check))throw Error('Port Haven terrain missing; manifest unchanged');fs.writeFileSync(path.join(root,'compiled','manifest.tmp'),JSON.stringify({version,size,keys,format:2}));fs.renameSync(path.join(root,'compiled','manifest.tmp'),path.join(root,'compiled','manifest.json'));console.log('Compiled',keys.length,'chunks:',version);
}
main().catch(e=>{console.error(e);process.exitCode=1});
