(()=>{
const panel=document.createElement('div');panel.style.cssText='position:fixed;right:14px;bottom:14px;z-index:100;background:#171b1aee;border:1px solid #67604c;border-radius:6px;padding:10px 12px;color:#eee2c7;font:12px system-ui;min-width:220px;box-shadow:0 2px 8px #0005';
panel.innerHTML='<strong>World coordinates</strong><div style="margin-top:6px">Cursor: <span id="gfCursorCoords">—</span></div><div>Selected: <span id="gfSelectedCoords">—</span></div><div style="display:flex;gap:5px"><button id="gfCopyCursor" disabled>Copy cursor</button><button id="gfCopySelected" disabled>Copy object</button></div><small>Move over map • Select (S) for object</small><div id="gfCoordStatus" role="status"></div>';document.body.append(panel);
let cursor=null;const format=p=>p.map(Math.round).join(', ');const selected=()=>typeof selectedObject!=='undefined'&&selectedObject&&data.includes(selectedObject)&&el('tool').value==='move'?[selectedObject.x,selectedObject.y]:null;
function update(){const q=selected();el('gfCursorCoords').textContent=cursor?format(cursor):'—';el('gfSelectedCoords').textContent=q?format(q):'—';el('gfCopyCursor').disabled=!cursor;el('gfCopySelected').disabled=!q;}
cv.addEventListener('pointermove',e=>{cursor=point(e);update();});cv.addEventListener('pointerdown',e=>{cursor=point(e);update();},true);
const old=draw;draw=function(...args){const result=old.apply(this,args);update();return result;};
async function copy(p){if(!p)return;const value=format(p);try{await navigator.clipboard.writeText(value);el('gfCoordStatus').textContent='Copied: '+value;}catch{prompt('Copy world coordinates',value);}}
el('gfCopyCursor').onclick=()=>copy(cursor);el('gfCopySelected').onclick=()=>copy(selected());update();
})();
