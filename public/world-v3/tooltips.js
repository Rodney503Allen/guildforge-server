export function start(){
 if(document.getElementById('gf-tooltip'))return;
 const tip=document.createElement('div');tip.id='gf-tooltip';tip.hidden=true;tip.setAttribute('role','tooltip');document.body.append(tip);
 let current=null;const scope='#gf-panel,.gf-menu-window,.gf-fixed-panel,.gf-action-slots,#gf-menu';
 const label=s=>String(s||'').replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase());
 const add=(tag,text,cls)=>{const n=document.createElement(tag);n.textContent=text;if(cls)n.className=cls;tip.append(n);return n;};
 const line=()=>tip.append(document.createElement('hr'));
 function hide(){if(current&&current.hasAttribute("data-gf-tip")){if(!current.hasAttribute("title"))current.title=current.dataset.gfTip;delete current.dataset.gfTip;}current=null;tip.hidden=true;}
 function place(x,y){tip.style.left=Math.max(6,Math.min(innerWidth-tip.offsetWidth-6,x+14))+'px';tip.style.top=Math.max(6,Math.min(innerHeight-tip.offsetHeight-6,y+16))+'px';}
 function render(n){const d=n.dataset;tip.replaceChildren();tip.dataset.rarity=d.rarity||'';const title=d.gfTip||'';const [heading,...lines]=title.split('\n');add('strong',d.name||heading||'Item');
 if(d.tooltip==='item'){
 add('div',[label(d.rarity),label(d.armorWeight),label(d.weaponClass||d.itemType||d.type||d.slot)].filter(Boolean).join(' · '),'gf-tip-sub');
 if(Number(d.itemLevel)>0)add('div','Item Level '+d.itemLevel,'gf-tip-sub');
 const gear=['weapon','offhand','head','chest','legs','feet','hands','backpack'].includes(d.slot);const primary=gear?[[Number(d.baseAttack)||(!d.rollJson?Number(d.attack):0),'Attack'],[Number(d.baseDefense)||(!d.rollJson?Number(d.defense):0),'Defense'],[Number(d.inventorySlots),'Inventory Slots']].filter(([v])=>v>0):[];
 if(primary.length||Number(d.attackSpeedMs)>0){line();for(const [v,l] of primary){add('div',String(v),'gf-tip-power');add('div',l,'gf-tip-sub');}if(Number(d.attackSpeedMs)>0)add('div',(Number(d.attackSpeedMs)/1000).toFixed(1)+'s Attack Speed');}
 let rolls=[];try{const r=JSON.parse(d.rollJson||'[]');if(Array.isArray(r))rolls=r;}catch{}
 const affixes=rolls.length?rolls.filter(r=>r&&(r.stat||r.label)&&Number.isFinite(Number(r.value))&&Number(r.value)!==0).map(r=>({text:`${Number(r.value)>0?'+':''}${r.value}${r.isPercent?'%':''} ${r.label||label(r.stat)}`,resonant:!!r.resonant})):['attack','defense','agility','vitality','intellect','crit'].filter(k=>Number(d[k])&&!primary.some(([v,l])=>l===label(k))).map(k=>({text:`${Number(d[k])>0?'+':''}${d[k]}${k==='crit'?'%':''} ${label(k)}`}));
 if(affixes.length){line();for(const a of affixes){const row=add('div',a.text,'gf-tip-affix');if(a.resonant){const tag=document.createElement('span');tag.className='gf-tip-resonant';tag.textContent='Resonant';row.append(tag);}}}
 if(d.relicAffixName||d.relicAffixDescription){line();add('div',d.relicAffixName||'Relic Effect','gf-tip-relic');if(d.relicAffixDescription)add('div',d.relicAffixDescription);}
 if(d.desc){line();add('div',d.desc,'gf-tip-desc');}if(Number(d.qty)>1)add('div','Quantity: '+d.qty);const money=(key,l)=>{if(d[key]!=null&&d[key]!==''&&Number.isFinite(Number(d[key])))add('div',l+': '+Number(d[key]).toLocaleString('en-US')+' gold','gf-tip-sub');};if(d.sell!=null&&d.sell!=='')money('sell','Sell Value');else if(Number(d.value)>0)money('value','Value');money('price','Cost');if(d.durability)add('div','Durability: '+d.durability);if(['1','true'].includes(d.unique))add('div','Unique');
 }else{if(d.tooltip==='spell'){if(d.manaCost!=null)add('div',Number(d.manaCost)>0?d.manaCost+' Mana':'No Mana Cost','gf-tip-sub');if(d.cooldown!=null)add('div',Number(d.cooldown)>0?d.cooldown+' sec cooldown':'No cooldown','gf-tip-sub');}if(d.tooltip==='stat'){for(const [k,l] of [['base','Base'],['gear','Gear'],['buffs','Buffs'],['total','Total']])if(d[k]!=null&&d[k]!==''){if(k==='total')line();add('div',l+': '+d[k]);}}if(d.slot)add('div','Slot: '+label(d.slot),'gf-tip-sub');if(d.duration)add('div',d.duration,'gf-tip-sub');if(d.sub)add('div',d.sub,'gf-tip-sub');if(d.desc)add('div',d.desc);else if(lines.length)add('div',lines.join('\n'));}
 }
 function target(e){const n=e.target.closest?.('[data-tooltip],[title],[data-gf-tip]');return n&&(n.hasAttribute('data-tooltip')||n.closest(scope))?n:null;}
 document.addEventListener('pointerover',e=>{const n=target(e);if(n===current)return;hide();if(!n)return;if(n.hasAttribute('title')){n.dataset.gfTip=n.title;n.removeAttribute('title');}current=n;render(n);tip.hidden=false;place(e.clientX,e.clientY);},true);
 document.addEventListener('pointermove',e=>{if(current){if(!current.isConnected||!current.contains(e.target))hide();else place(e.clientX,e.clientY);}});
 document.addEventListener('pointerout',e=>{if(current&&!current.contains(e.relatedTarget))hide();});
 for(const event of ['pointerdown','dragstart','keydown','scroll'])document.addEventListener(event,hide,true);window.addEventListener('blur',hide);window.addEventListener('gf:windows-changed',hide);window.GFTooltip={hide,refresh(){if(current&&current.isConnected)render(current);else hide();},show(n){if(!n?.isConnected)return;hide();current=n;if(n.hasAttribute('title')){n.dataset.gfTip=n.title;n.removeAttribute('title');}render(n);tip.hidden=false;const r=n.getBoundingClientRect();place(r.right,r.top);}};
}
