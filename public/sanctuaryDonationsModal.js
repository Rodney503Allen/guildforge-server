// Guildforge Sanctuary donations modal + live reputation panel.
(() => {
  "use strict";
  const $ = s => document.querySelector(s);
  const overlay = $('#sanctuaryDonationOverlay');
  const panel = $('.reputation-card');
  const list = $('#sanctuaryDonationList');
  const standing = $('#sanctuaryDonationStanding');
  const notice = $('#sanctuaryDonationMessage');
  const open = $('#openSanctuaryDonations');
  if (!overlay || !list || !open) return;
  let token = '';
  let isBusy = false;
  let lastFocus = null;
  let relicCache = [];

  const ten = [
    'Ashen Prayer Seal', "Pilgrim's Last Offering", 'Ember of the Vigil',
    'Icon of the Forgotten Saint', 'Reliquary of the Forsaken', 'Oath of the Dawnward',
    'Censer of the Hollow Choir', 'Fractured Halo of the Martyr',
    'Testament of the First Seal', 'Tear of Valenyr'
  ];
  const format = n => Number(n || 0).toLocaleString();
  const el = (tag,cls,txt) => {
    const n = document.createElement(tag);
    if(cls) n.className = cls;
    if(txt !== undefined) n.textContent = String(txt);
    return n;
  };
  function message(text, error=false) {
    notice.textContent=text || '';
    notice.className='sanctuary-donation-message'+(error?' error':'');
  }
  function renderStanding(status) {
    const rank=status.rank;
    standing.replaceChildren();
    const label=el('span','sd-rank',`${rank.name} · Rank ${rank.rank_level}`);
    const favor=el('strong','sd-favor',`${format(status.favor)} Favor`);
    const progress=el('div','sd-progress');
    const bar=el('div','sd-progress-fill');
    bar.style.width=`${Math.max(0,Math.min(100,Number(status.progress)||0))}%`;
    progress.append(bar);
    standing.append(label,favor,progress,el('small','', status.nextRank ?
      `${format(status.nextRank.min_divinity-status.favor)} Favor until ${status.nextRank.name}` :
      'Maximum Sanctuary rank reached'));
  }
  function refreshCard(s) {
    if (!panel || !s?.rank) return;
    const set=(sel,value)=>{const n=panel.querySelector(sel);if(n)n.textContent=value;};
    set('.repLevel',s.rank.rank_level);
    set('.repProgress',s.nextRank?`${format(s.favor)} / ${format(s.nextRank.min_divinity)} Favor`:`${format(s.favor)} Favor · Max Rank`);
    set('.repRank strong',s.rank.name);
    set('.repNext strong',s.nextRank?.name||'Highest Rank');
    const fill=panel.querySelector('.repBarFill');if(fill)fill.style.width=`${s.progress}%`;
    const badge=panel.querySelector('.cardHeader .badge');if(badge){badge.textContent=s.rank.name;badge.classList.remove('warn');}
    panel.querySelectorAll('.repRankRow').forEach(row=>{
      const title=row.querySelector('span:nth-child(2)');
      row.classList.toggle('active',title?.textContent?.trim()===s.rank.name);
    });
  }
  function renderRelics(rows) {
    relicCache=rows;
    list.replaceChildren();
    const byName=new Map(rows.map(r=>[r.name,r]));
    for (const name of ten) {
      const r=byName.get(name);
      const owned=Number(r?.owned)||0;
      const reward=Number(r?.favor_per_item)||0;
      const card=el('article','sd-relic'+(owned?'':' unowned'));
      const art=el('div','sd-art');
      if(r?.icon){
        const img=el('img');img.src=r.icon.startsWith('/')?r.icon:`/images/items/${r.icon}`;
        img.alt='';img.onerror=()=>{img.remove();art.textContent='✧';};art.append(img);
      } else art.textContent='✧';
      const detail=el('div','sd-detail');
      detail.append(el('strong','sd-name',name),el('small','sd-description',r?.description||'Sacred relic of Valenyr'));
      detail.append(el('span','sd-owned',`Owned: ${format(owned)} · ${reward || ten.indexOf(name)*10+10} Favor each`));
      const controls=el('div','sd-controls');
      const qty=el('input','sd-qty');qty.type='number';qty.min='1';qty.max=String(Math.min(owned,9999));qty.value='1';qty.step='1';qty.setAttribute('aria-label',`Quantity of ${name}`);
      qty.disabled=!owned;
      const donate=el('button','sd-donate',owned?'Donate':'Not Owned');donate.type='button';donate.disabled=!owned;
      const total=el('span','sd-total',owned?`+${format(reward)} Favor`:'Unavailable');
      qty.addEventListener('input',()=>{
        const n=Number(qty.value);
        total.textContent=Number.isSafeInteger(n)&&n>=1&&n<=Math.min(owned,9999)?`+${format(n*reward)} Favor`:'Invalid quantity';
      });
      donate.addEventListener('click',()=>submitDonation(r,qty,donate));
      controls.append(qty,donate,total);
      card.append(art,detail,controls);list.append(card);
    }
  }
  async function getData() {
    const resp=await fetch('/church/api/donations',{credentials:'same-origin',cache:'no-store'});
    const data=await resp.json();
    if(!resp.ok)throw new Error(data.error||'Could not load donations');
    token=data.csrf;
    renderStanding(data.status);refreshCard(data.status);renderRelics(data.relics);
  }
  async function submitDonation(r,qty,button) {
    const n=Number(qty.value),owned=Number(r.owned)||0;
    if(isBusy)return;
    if(!Number.isSafeInteger(n)||n<1||n>Math.min(owned,9999)){
      message('Choose a valid amount that you own.',true);return;
    }
    isBusy=true;button.disabled=true;message('Submitting offering…');
    try {
      const response=await fetch('/church/api/donations',{
        method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({csrf:token,itemId:r.item_id,quantity:n})
      });
      const data=await response.json();
      if(!response.ok||!data.success)throw new Error(data.error||'Donation failed');
      renderStanding(data.status);refreshCard(data.status);renderRelics(data.relics);
      message(`Donated ${n} × ${r.name} for ${format(data.result.gained)} Favor!`+
        (data.promoted?` Rank up: ${data.status.rank.name}!`:''));
    } catch(err) {message(err.message||'Donation failed',true);} finally {isBusy=false;}
  }
  async function show() {
    lastFocus=document.activeElement;
    overlay.hidden=false;document.body.classList.add('sd-open');message('');
    overlay.querySelector('.sanctuary-donation-modal')?.focus();
    list.replaceChildren(el('p','sd-loading','Loading sacred relics…'));
    try{await getData();}catch(e){list.replaceChildren(el('p','sd-loading',e.message||'Failed to load'));}
  }
  function hide() {
    if(isBusy)return;
    overlay.hidden=true;document.body.classList.remove('sd-open');
    lastFocus?.focus?.();
  }
  open.addEventListener('click',show);
  $('#closeSanctuaryDonations')?.addEventListener('click',hide);
  $('#footerCloseSanctuaryDonations')?.addEventListener('click',hide);
  overlay.addEventListener('click',e=>{if(e.target===overlay)hide();});
  document.addEventListener('keydown',e=>{
    if(overlay.hidden)return;
    if(e.key==='Escape'){hide();return;}
    if(e.key==='Tab'){
      const focusables=[...overlay.querySelectorAll('button:not(:disabled),input:not(:disabled)')];
      if(!focusables.length)return;
      const i=focusables.indexOf(document.activeElement);
      if(e.shiftKey&&(i<=0)){e.preventDefault();focusables.at(-1).focus();}
      else if(!e.shiftKey&&i===focusables.length-1){e.preventDefault();focusables[0].focus();}
    }
  });
  // Update the existing card immediately, without waiting for the modal to open.
  fetch('/church/api/favor',{credentials:'same-origin'}).then(r=>r.ok?r.json():null).then(s=>s&&refreshCard(s)).catch(()=>{});
})();
