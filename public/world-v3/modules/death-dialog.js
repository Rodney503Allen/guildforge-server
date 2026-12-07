export function createDeathDialog({socket,stop}) {
let deathDialog=null;
function showDeath(){
 stop('Defeated');window.GFCancelAbility?.();
 if(deathDialog?.isConnected)return;
 const d=document.createElement('dialog');deathDialog=d;d.id='gf-death-dialog';
 d.setAttribute('aria-labelledby','gf-death-title');
 Object.assign(d.style,{background:'linear-gradient(145deg,#251b1b,#111015)',color:'#e8dfd0',border:'1px solid #85574a',borderRadius:'8px',padding:'32px',width:'min(420px,85vw)',textAlign:'center',boxShadow:'0 12px 80px #000'});
 const style=document.createElement('style');style.textContent='#gf-death-dialog::backdrop{background:rgba(12,5,9,.72);backdrop-filter:grayscale(.8)}';d.append(style);
 const icon=document.createElement('div');icon.textContent='☠';Object.assign(icon.style,{fontSize:'48px',color:'#b96d63'});d.append(icon);
 const h=document.createElement('h2');h.id='gf-death-title';h.textContent='You Have Died';Object.assign(h.style,{fontSize:'28px',color:'#d9a28e',margin:'8px 0 14px'});d.append(h);
 const msg=document.createElement('p');msg.textContent='Your journey is not over. Return to your bound Soul Stone, or to Port Haven if none is available.';d.append(msg);
 const btn=document.createElement('button');btn.textContent='Respawn';Object.assign(btn.style,{background:'#50352a',color:'#f4e5ca',border:'1px solid #a67b50',padding:'12px 32px',borderRadius:'4px',fontWeight:'bold',cursor:'pointer'});d.append(btn);
 const status=document.createElement('p');status.setAttribute('role','status');status.style.minHeight='1.2em';d.append(status);
 d.addEventListener('cancel',e=>e.preventDefault());
 btn.addEventListener('click',()=>{if(btn.disabled)return;btn.disabled=true;status.textContent='Returning to safety…';socket.timeout(15000).emit('world:v3:respawn',(err,r)=>{if(!err&&r?.ok){location.replace('/world/v3');return;}status.textContent=r?.error||'Connection interrupted. Retry or reload the world.';btn.disabled=false;});});
 document.body.append(d);d.showModal();
}
return showDeath;
}
