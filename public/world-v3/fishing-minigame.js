import {createMinigamePanel} from './minigame-ui.js?v=1';
export function initFishing(socket){
 const panel=createMinigamePanel('Fishing');const content=document.createElement('div');panel.append(content);
 content.innerHTML=`<div data-message style="text-align:center;margin-bottom:12px;min-height:20px"></div><div data-reel hidden><div style="display:flex;justify-content:space-between;font-size:12px"><span>Slack</span><span>Safe tension</span><span>Strain</span></div><div style="position:relative;height:18px;margin:6px 0 12px;background:linear-gradient(to right,#846c38 0 22%,#477c59 22% 80%,#993c39 80% 100%);border:1px solid #bba578;border-radius:3px"><i data-tension style="position:absolute;top:-3px;width:5px;height:24px;background:#fff1cc;box-shadow:0 0 5px #000"></i></div><div style="font-size:12px;margin-bottom:4px">Catch progress <span data-percent style="float:right"></span></div><div style="height:8px;background:#101715;border:1px solid #626e60"><div data-progress style="height:100%;background:#78a991;width:0%"></div></div></div><button data-action style="margin-top:14px;width:100%;padding:12px;background:#394d43;border:1px solid #a38c59;color:#f5e5b9;border-radius:4px;font: bold 15px Georgia;touch-action:none;cursor:pointer"></button><div style="text-align:center;margin-top:8px;font-size:11px;color:#b9b4a4">Space or mouse · Release to ease tension</div><button data-cancel style="display:block;margin:8px auto 0;background:none;border:0;color:#b9b4a4;cursor:pointer">Cancel fishing</button>`;
 const $=s=>content.querySelector(`[data-${s}]`);let state=null,held=false;
 const send=action=>{if(state)socket.emit('world:v3:fishing-action',{id:state.id,action});};
 const press=()=>{if(!state||held)return;if(state.phase==='bite')send('hook');else if(state.phase==='reeling'){held=true;send('hold');}};
 const release=()=>{if(held){held=false;send('release');}};
 const close=()=>{release();state=null;panel.style.display='none';};
 $('action').addEventListener('pointerdown',e=>{e.preventDefault();$('action').setPointerCapture(e.pointerId);press();});
 for(const ev of ['pointerup','pointercancel','lostpointercapture'])$('action').addEventListener(ev,release);
 $('cancel').onclick=()=>{send('cancel');release();};
 window.addEventListener('keydown',e=>{if(!state||e.target.closest?.('input,textarea,select,[contenteditable]'))return;if(e.code==='Space'||e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();if(e.key==='Escape')send('cancel');else if(!e.repeat)press();}},true);
 window.addEventListener('keyup',e=>{if(state&&e.code==='Space'){e.preventDefault();e.stopImmediatePropagation();release();}},true);window.addEventListener('blur',release);
 socket.on('disconnect',close);socket.on('world:v3:fishing-state',s=>{if(!s){close();return;}state=s;panel.style.display='block';$('reel').hidden=s.phase!=='reeling'&&s.phase!=='won';$('tension').style.left=`calc(${s.tension}% - 2px)`;$('progress').style.width=`${s.progress}%`;$('percent').textContent=`${Math.round(s.progress)}%`;
 $('message').textContent=s.phase==='waiting'?'Watch for a bite…':s.phase==='bite'?'A fish bit! Set the hook!':s.phase==='reeling'?(s.tension>80?'Ease the line!':s.tension<22?'Reel in!':'Keep the tension steady.'):s.phase==='won'?'Landing your catch…':s.reason;
 $('action').textContent=s.phase==='waiting'?'Waiting for a bite':s.phase==='bite'?'HOOK FISH':s.phase==='reeling'?'HOLD TO REEL': 'Finishing…';$('action').style.background=s.phase==='bite'?'#916932':'#394d43';$('action').disabled=!['bite','reeling'].includes(s.phase);});
 return {getState:()=>state,close};
}
