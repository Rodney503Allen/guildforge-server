(() => {
  'use strict';
  let scene=null, busy=false, lastPoll=0, snoozeUntil=0;
  const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;};
  const overlay=el('div','gf-story-overlay'); overlay.hidden=true;
  const panel=el('section','gf-story-panel');panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-label','Story scene');
  overlay.append(panel);document.body.append(overlay);
  function render(s){scene=s;panel.replaceChildren();overlay.hidden=!s;if(!s)return;
    panel.append(el('div','gf-story-kicker','GUILDFORGE • MAIN STORY'));
    panel.append(el('h2','gf-story-title',s.title));
    if(s.node.imageUrl && /^\/images\/[a-zA-Z0-9_./-]+\.(webp|png|jpg|jpeg)$/.test(s.node.imageUrl)){
      const img=el('img','gf-story-image');img.src=s.node.imageUrl;img.alt='Story illustration';panel.append(img);
    }
    panel.append(el('div','gf-story-speaker',s.node.speaker));
    panel.append(el('p','gf-story-body',s.node.body));
    const actions=el('div','gf-story-actions');
    for(const c of s.node.choices){const b=el('button','gf-story-choice',c.text);b.disabled=busy;b.addEventListener('click',()=>choose(c.id));actions.append(b);}
    if(!s.node.choices.length)actions.append(el('p','gf-story-hint','This scene has no choices configured.'));
    panel.append(actions);
    const later=el('button','gf-story-later','Continue later');later.addEventListener('click',()=>{overlay.hidden=true;snoozeUntil=Date.now()+60000;});panel.append(later);
  }
  async function request(url,opts){const r=await fetch(url,{credentials:'same-origin',...opts});if(!r.ok)throw new Error(`HTTP ${r.status}`);return r.json();}
  async function refresh(force=false){if(busy||(!overlay.hidden&&scene)||Date.now()<snoozeUntil)return;
    if(!force&&Date.now()-lastPoll<12000)return;lastPoll=Date.now();
    try{const d=await request('/api/quest-events/next');if(d.scene)render(d.scene);}catch(e){console.warn('Story scene unavailable',e);}
  }
  async function choose(choiceId){if(busy||!scene)return;busy=true;panel.querySelectorAll('button').forEach(b=>b.disabled=true);
    try{const d=await request('/api/quest-events/choose',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sceneKey:scene.sceneKey,choiceId})});
      render(d.scene);
      if(d.interactionFinished){
        if(!d.questProgressed){console.warn('Story finished but no matching quest objective advanced. Check active quest stage and scene target.',d);}
        // Quest progress is committed server-side before this response arrives.
        // Refresh the tracker and nearby objects without requiring another click.
        try{if(typeof window.refreshTrackedQuest==='function')await window.refreshTrackedQuest();}catch(e){console.warn('Quest tracker refresh failed',e);}
        try{if(typeof window.loadQuestList==='function')await window.loadQuestList();}catch(e){console.warn('Quest list refresh failed',e);}
        try{if(typeof window.loadNearbyObjects==='function')await window.loadNearbyObjects();}catch(e){console.warn('Nearby objects refresh failed',e);}
        document.dispatchEvent(new CustomEvent('guildforge:story-investigation-complete',{detail:{progress:d.progress||[],questProgressed:!!d.questProgressed}}));
      }
    }
    catch(e){console.error(e);const msg=el('p','gf-story-error','Could not save your choice. Please retry.');panel.append(msg);panel.querySelectorAll('button').forEach(b=>b.disabled=false);}
    finally{busy=false;}
  }
  window.GuildforgeStory={refresh:()=>refresh(true),show:(s)=>{snoozeUntil=0;render(s);}};
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh(true);});
  document.addEventListener('guildforge:quest-updated',()=>refresh(true));
  setTimeout(()=>refresh(true),1200);
  setInterval(()=>{if(!document.hidden)refresh();},15000);
})();
