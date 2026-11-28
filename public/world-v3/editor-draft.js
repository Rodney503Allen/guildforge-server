(()=>{
const status=el('draftStatus'),api='/api/world-editor/';let baseline='',busy=false,ready=false,discarding=false;
const current=()=>JSON.stringify({version:1,marks:data,havens:havenData,geography:getGeography()});
async function request(route,body){const r=await fetch(api+route,{cache:'no-store',...(body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json','X-GF-Editor':'draft'},body:JSON.stringify(body)})});const j=await r.json();if(!r.ok)throw Error(j.error||'Request failed');return j;}
function show(s){status.textContent=s;}
async function save(force=false){if(!ready||busy||discarding||drag||boundaryDrag||geoDrag)return false;const body=current();if(!force&&body===baseline)return true;busy=true;show('Saving draft…');try{validateHavens(havenData);await request('draft',JSON.parse(body));baseline=body;show(current()===baseline?'All changes saved':'Unsaved changes');return true;}catch(e){show('Save failed: '+e.message);return false;}finally{busy=false;}}
const controls=[el('saveDraft'),el('publishDraft'),el('discardDraft')];controls.forEach(b=>b.disabled=true);cv.style.pointerEvents='none';el('load').disabled=true;
(async()=>{try{const j=await request('draft');if(j.draft){applyGeography(j.draft.geography||defaultGeography);validateHavens(j.draft.havens);data=j.draft.marks;havenData=j.draft.havens;undo=[];redo=[];selectedObject=null;refreshHavens();draw();}baseline=current();ready=true;show(j.draft?'Saved draft restored':'Published world loaded');controls.forEach(b=>b.disabled=false);cv.style.pointerEvents='';el('load').disabled=false;}catch(e){show('Draft unavailable: '+e.message+' — reload to retry');}})();
setInterval(()=>{if(ready&&!busy&&!discarding&&!drag&&!boundaryDrag&&!geoDrag&&current()!==baseline)void save();},1000);
el('saveDraft').onclick=()=>void save(true);
el('publishDraft').onclick=async()=>{if(busy||!confirm('Publish draft? Compile and restart afterward to apply in game.'))return;if(!await save(true))return;busy=true;try{await request('publish',{});show('Published. Compile world and restart server.');}catch(e){show('Publish failed: '+e.message);}finally{busy=false;}};
el('discardDraft').onclick=async()=>{if(busy||!confirm('Discard draft and reload published world?'))return;discarding=true;try{await request('discard',{});ready=false;location.reload();}catch(e){discarding=false;show('Discard failed: '+e.message);}};
window.addEventListener('beforeunload',e=>{if(ready&&(busy||current()!==baseline)){e.preventDefault();e.returnValue='';}});
})();
