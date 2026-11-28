/* Guildforge graphical terrain renderer. No network calls or game state. */
window.GFWorldEngine = (() => {
  const enabled = new URLSearchParams(location.search).get('renderer') !== 'legacy' && new URLSearchParams(location.search).get('procedural') !== '1';
  const S=96, palette={plains:['#728b50','#8da366'],forest:['#526b43','#6b8150'],swamp:['#505d43','#69734e'],snow:['#b4cbd4','#d1e1e5'],snow_forest:['#a9c2cc','#c8dbe0'],mountain:['#777d77','#969b90'],water:['#355f73','#487d8c'],void:['#182a35','#233943'],road:['#99866a','#b4a181']};
  function rng(x,y){let n=(Math.imul(x,374761393)^Math.imul(y,668265263))>>>0;return ()=>{n=(Math.imul(n,1664525)+1013904223)>>>0;return n/4294967296;};}
  function ellipse(g,x,y,rx,ry,c){g.fillStyle=c;g.beginPath();g.ellipse(x,y,rx,ry,0,0,Math.PI*2);g.fill();}
  function poly(g,pts,c){g.fillStyle=c;g.beginPath();pts.forEach(([x,y],i)=>i?g.lineTo(x,y):g.moveTo(x,y));g.closePath();g.fill();}
  function tree(g,x,y,h,snow){ellipse(g,x,y,h*.28,h*.10,'#152b3055');g.fillStyle='#514638';g.fillRect(x-4,y-h*.55,8,h*.55);for(let i=0;i<3;i++){let t=y-h+i*h*.22,w=h*(.18+i*.065);poly(g,[[x,t],[x-w,t+h*.49],[x,t+h*.40],[x+w,t+h*.49]],'#29473d');poly(g,[[x,t],[x-w*.82,t+h*.34],[x-w*.25,t+h*.30],[x,t+h*.36],[x+w*.78,t+h*.34]],snow?'#c2d8df':'#55774b');}}
  function rock(g,x,y,r,snow){ellipse(g,x,y,r,r*.55,'#35434288');poly(g,[[x-r,y-2],[x-r*.6,y-r*.7],[x+r*.3,y-r],[x+r,y-3],[x+r*.4,y+r*.3]],snow?'#d5e3e8':'#92998c');poly(g,[[x+r*.3,y-r],[x+r,y-3],[x+r*.4,y+r*.3],[x,y]],'#687b7b');}
  // Optional production assets; missing files retain procedural art.
  const assets = new Map();
  const root = '/images/world-engine/';
  let scene = null, frame = 0, repaintQueued=false;
  function asset(name) {
    if (!assets.has(name)) {
      const img = new Image(); const entry = {img, ready:false}; assets.set(name,entry);
      img.onload=()=>{entry.ready=true; if(scene){scene.dirty=true;if(name.startsWith('terrain-')&&!repaintQueued){repaintQueued=true;requestAnimationFrame(()=>{repaintQueued=false;if(!scene?.grid.isConnected)return;const {grid,map,minX,minY,objects}=scene;grid.querySelectorAll('.gf-v2-terrain,.gf-v2-background-props').forEach(el=>el.remove());paint(grid,map,minX,minY,objects);});}}};
      img.src=root+name+'.png';
    }
    return assets.get(name);
  }
  function drawProp(g,p) {
    const a=asset(p.name || (p.tree?(p.snowy?'tree-snow':'tree-pine'):(p.snowy?'rock-snow':'rock')));
    if(a.ready){const h=p.name?p.h:(p.tree?p.h:p.h*2); const w=h*a.img.width/a.img.height; g.drawImage(a.img,p.x-w/2,p.y-h,w,h);}
    else if(p.name && !p.tree && !p.name.startsWith('rock'))return;else if(p.tree)tree(g,p.x,p.y,p.h,p.snowy);else rock(g,p.x,p.y,p.h,p.snowy);
  }
  function blend(g,map,minX,minY) {
    const kind=(x,y)=>String(map[`${x},${y}`]?.terrain||'void').toLowerCase();
    for(let r=0;r<11;r++)for(let c=0;c<11;c++){
      const k=kind(minX+c,minY+r); if(!palette[k]||['road','void'].includes(k))continue;
      for(const [dx,dy] of [[1,0],[0,1]]){
        const n=kind(minX+c+dx,minY+r+dy); if(n===k||!palette[n]||['road','void'].includes(n))continue;
        const x=(c+dx)*S,y=(r+dy)*S,w=18;
        const grad=dx?g.createLinearGradient(x-w,y,x+w,y):g.createLinearGradient(x,y-w,x,y+w);
        grad.addColorStop(0,palette[k][0]+'00');grad.addColorStop(.5,palette[n][0]+'88');grad.addColorStop(1,palette[n][0]+'00');
        g.fillStyle=grad; if(dx)g.fillRect(x-w,y,w*2,S);else g.fillRect(x,y-w,S,w*2);
      }
    }
  }
  function tick(){
    frame=requestAnimationFrame(tick); if(!scene||!scene.grid.isConnected)return;
    const {grid,props,back,front,viewport}=scene;
    const rect=grid.getBoundingClientRect(), vr=viewport.getBoundingClientRect();
    if(!rect.width)return;
    const scale=rect.width/(S*11), cutoff=(vr.top+viewport.clientHeight/2-rect.top)/scale;
    const split=props.findIndex(p=>p.y>cutoff);const index=split<0?props.length:split;
    const offsetX=rect.left-vr.left,offsetY=rect.top-vr.top;
    front.style.transform=`translate(${offsetX}px,${offsetY}px)`;
    front.style.width=rect.width+'px';front.style.height=rect.height+'px';
    if(scene.index===index&&!scene.dirty)return;
    scene.index=index;scene.dirty=false;
    for(const [canvas,items] of [[back,props.slice(0,index)],[front,props.slice(index)]]){
      const g=canvas.getContext('2d');g.clearRect(0,0,canvas.width,canvas.height);items.forEach(p=>drawProp(g,p));
    }
  }
  function paint(grid,map,minX,minY,objects){if(!enabled)return;const canvas=document.createElement('canvas');canvas.className='gf-v2-terrain';canvas.width=canvas.height=S*11;canvas.setAttribute('aria-hidden','true');const g=canvas.getContext('2d');if(!g)return;const props=[];const natural=new Set(Object.keys(palette));const tiles=grid.querySelectorAll(':scope > .tile');
    for(let r=0;r<11;r++)for(let c=0;c<11;c++){const x=minX+c,y=minY+r,key=`${x},${y}`,t=map[key],kind=String(t?.terrain||'void').toLowerCase(),px=c*S,py=r*S,random=rng(x,y);const special=(objects.get(key)||[]).some(o=>String(o.tile_visual_type).toLowerCase()==='replace'&&o.tile_sprite);const tile=tiles[r*11+c];if(!natural.has(kind)||special)continue;tile?.classList.add('gf-v2-natural');let colors=palette[kind];if(kind==='road'){const nearby=[[0,-1],[0,1],[-1,0],[1,0]].map(([dx,dy])=>String(map[`${x+dx},${y+dy}`]?.terrain||'').toLowerCase()).find(k=>['plains','forest','snow','snow_forest','swamp','mountain'].includes(k));colors=palette[nearby]||palette.plains;}g.fillStyle=colors[0];g.fillRect(px,py,S,S);const ground=asset('terrain-'+(kind==='road'?'plains':kind));if(ground.ready)g.drawImage(ground.img,px,py,S,S);for(let i=0;i<(ground.ready?0:36);i++){let a=px+random()*S,b=py+random()*S;ellipse(g,a,b,2+random()*8,1+random()*3,colors[1]+'55');}if(kind==='water'||kind==='void'||kind==='road')continue;let snowy=kind.startsWith('snow');for(let i=0;i<(kind.includes('forest')?3:1);i++){let a=px+12+random()*72,b=py+12+random()*72;if(kind.includes('forest')||((kind==='snow'||kind==='plains')&&random()<.22))props.push({x:a,y:b,h:48+random()*48,snowy,tree:true,name:kind==='plains'?(random()<.65?'tree-oak':'tree-oak-small'):undefined});else if(kind==='mountain'||random()<.32)props.push({x:a,y:b,h:9+random()*14,snowy,name:kind==='plains'?['rock','rock-boulder','rock-small','rock-moss'][Math.floor(random()*4)]:undefined});}}
    // Deterministic lowland ground cover; decorative only.
    for(let r=0;r<11;r++)for(let c=0;c<11;c++){
      const x=minX+c,y=minY+r,key=`${x},${y}`;
      if(String(map[key]?.terrain).toLowerCase()!=='plains'||(objects.get(key)||[]).length)continue;
      const rand=rng(x+917,y-381);
      for(let i=0;i<2;i++)if(rand()<.65){const name=['bush','bush-berry','flowers','tall-grass','log-fallen','stump'][Math.floor(rand()*6)];props.push({x:c*S+15+rand()*66,y:r*S+15+rand()*66,h:12+rand()*14,name});}
    }
    blend(g,map,minX,minY);
    // Road strips connect cardinal neighbours; server coordinates remain unchanged.
    for(let r=0;r<11;r++)for(let c=0;c<11;c++){let x=minX+c,y=minY+r;if(String(map[`${x},${y}`]?.terrain).toLowerCase()!=='road')continue;let a=c*S+S/2,b=r*S+S/2;const dirt=asset('terrain-dirt');const roadFill=dirt.ready?g.createPattern(dirt.img,'repeat'):'#817058';ellipse(g,a,b,24,24,roadFill);g.lineCap='round';for(const [dx,dy] of [[0,-1],[0,1],[-1,0],[1,0]]){if(!['road','town','dungeon'].includes(String(map[`${x+dx},${y+dy}`]?.terrain).toLowerCase()))continue;for(const [width,color] of [[54,'#514b36'],[44,roadFill]]){g.strokeStyle=color;g.lineWidth=width;g.beginPath();g.moveTo(a,b);g.lineTo(a+dx*S/2,b+dy*S/2);g.stroke();}}}
    props.sort((a,b)=>a.y-b.y);grid.prepend(canvas);
    const viewport=grid.closest('.grid-viewport');if(!viewport)return;
    viewport.querySelector('.gf-v2-foreground')?.remove();
    const layer=cls=>{const c=document.createElement('canvas');c.className=cls;c.width=c.height=S*11;c.setAttribute('aria-hidden','true');return c;};
    const back=layer('gf-v2-background-props'),front=layer('gf-v2-foreground');grid.append(back);viewport.append(front);
    scene={grid,map,minX,minY,objects,props,back,front,viewport,index:-1,dirty:true};if(!frame)frame=requestAnimationFrame(tick);
  }
  function character(sprite){if(!enabled||!sprite)return;const body=sprite.querySelector('.world-player-sprite__body');if(!body||body.querySelector('svg'))return;body.innerHTML=`<svg viewBox="0 0 64 80" xmlns="http://www.w3.org/2000/svg"><g stroke="#293139" stroke-linecap="round" stroke-linejoin="round"><path class="gf-v2-leg-a" d="M27 54 L24 70" stroke-width="8"/><path class="gf-v2-leg-b" d="M37 54 L40 70" stroke-width="8"/><path d="M22 28 L42 28 L47 57 L17 57Z" fill="#783e43" stroke-width="2"/><path d="M24 29 H40 V49 H24Z" fill="#b6b7ad" stroke-width="2"/><path d="M22 48 H42" stroke="#51483c" stroke-width="5"/><ellipse cx="32" cy="19" rx="10" ry="11" fill="#c6a382" stroke-width="2"/><path d="M21 18 L24 8 L37 7 L43 18Z" fill="#6c7d88" stroke-width="2"/><path d="M47 48 L57 24" stroke="#d5dbe0" stroke-width="4"/><ellipse cx="17" cy="40" rx="8" ry="12" fill="#536b79" stroke-width="2"/></g></svg>`;}
  return {enabled,paint,character};
})();
