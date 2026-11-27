(() => {
  let modal, timer, trip, destinations, busy=false;
  const $=(s)=>modal.querySelector(s);
  const esc=(s)=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const fmt=(s)=>`${Math.floor(s/60)}:${String(s%60).padStart(2,"0")}`;
  async function api(url,options){
    const r=await fetch(url,{credentials:"same-origin",...options});
    const data=await r.json();
    if(!r.ok)throw Error(data.error||"Caravan service unavailable");
    return data;
  }
  function create(){
    if(modal)return;
    modal=document.createElement("div");modal.className="gf-caravan-backdrop";
    modal.innerHTML=`<section class="gf-caravan" role="dialog" aria-modal="true" aria-label="Caravan Master">
      <header><div class="gf-caravan-kicker">✦ GUILDFORGE TRAVEL SERVICE ✦</div>
      <button class="gf-caravan-close" type="button" aria-label="Close">×</button>
      <h2>THE CARAVAN MASTER</h2><p class="gf-caravan-subtitle">Well-traveled roads. Honest fares. Safe passage.</p></header>
      <div class="gf-caravan-content"><p class="gf-caravan-message">Consulting the route ledger…</p></div>
      <footer>✧ The road remembers those who have walked it ✧</footer>
    </section>`;
    document.body.appendChild(modal);
    $(".gf-caravan-close").onclick=close;
    modal.addEventListener("click",e=>{if(e.target===modal && !trip)close();});
  }
  function close(){if(trip)return;modal?.remove();modal=null;clearInterval(timer);}
  function showError(e){if(modal)$(".gf-caravan-content").innerHTML=`<p class="gf-caravan-error">${esc(e.message||e)}</p><button class="gf-caravan-button" id="gf-retry">Retry</button>`,$("#gf-retry").onclick=load;}
  async function open(){create();modal.style.display="flex";await load();}
  async function load(){
    try {
      const status=await api("/travel/status");
      trip=status.trip?.status==="traveling"?status.trip:null;
      if(trip){showTrip();return;}
      const data=await api("/travel/destinations");
      destinations=data.destinations;
      const available=data.destinations.filter(d=>d.discovered);
      $(".gf-caravan-content").innerHTML=`
        <div class="gf-caravan-ledger"><span>DEPARTING FROM</span><strong>${esc(data.origin.name)}</strong><span class="gf-gold">◈ ${Number(data.gold).toLocaleString()} Gold</span></div>
        <div class="gf-caravan-heading">Available Routes</div>
        <div class="gf-caravan-list">${data.destinations.map(d=>`
          <button class="gf-caravan-route ${d.discovered?"":"locked"}" ${d.discovered?"":"disabled"} data-dest="${Number(d.id)}">
            <span class="gf-caravan-route-name">${esc(d.name)}<small>${d.discovered?"Known destination":"🔒 Undiscovered town"}</small></span>
            <span class="gf-caravan-route-details">${d.discovered?`${fmt(d.seconds)} · ${d.fare}g`:"LOCKED"}</span>
          </button>`).join("")||"<p>No caravan routes depart from this town.</p>"}</div>
        <p class="gf-caravan-note">Only towns you've personally visited can be reached by caravan.</p>
        <div class="gf-caravan-confirm" hidden></div>`;
      modal.querySelectorAll("[data-dest]").forEach(btn=>btn.addEventListener("click",()=>{
        const d=destinations.find(x=>Number(x.id)===Number(btn.dataset.dest));if(!d)return;
        const box=$(".gf-caravan-confirm");box.hidden=false;
        box.innerHTML=`<p>Book passage to <strong>${esc(d.name)}</strong> for <strong>${d.fare} gold</strong>?</p>
          <p>Estimated journey: ${fmt(d.seconds)}</p><button id="gf-book" class="gf-caravan-button" ${data.gold<d.fare?"disabled":""}>${data.gold<d.fare?"Not enough gold":"Pay fare & depart"}</button>`;
        $("#gf-book")?.addEventListener("click",()=>depart(d.id));
      }));
    }catch(e){showError(e);}
  }
  async function depart(id){
    if(busy)return;busy=true;
    try{
      const data=await api("/travel/depart",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({destinationTownId:id})});
      trip=data.trip;showTrip();
    }catch(e){showError(e);}finally{busy=false;}
  }
  function showTrip(){
    $(".gf-caravan-close").style.display="none";
    $(".gf-caravan-content").innerHTML=`
      <div class="gf-caravan-road">♞ <span>✦ ──────── ✦ ──────── ✦</span> ♞</div>
      <div class="gf-caravan-heading">Your Caravan Is Underway</div>
      <p class="gf-caravan-note">The wheels turn and the road stretches onward…</p>
      <div class="gf-caravan-progress"><div class="gf-caravan-progress-fill"></div></div>
      <div class="gf-caravan-stats"><strong class="gf-percent">0%</strong><strong class="gf-remaining">--:--</strong></div>
      <p class="gf-caravan-note">You may close the game. Your journey continues while offline.</p>`;
    clearInterval(timer);update();timer=setInterval(update,500);
  }
  async function update(){
    if(!trip)return;
    const start=new Date(trip.departedAt).getTime(),end=new Date(trip.arrivesAt).getTime(),now=Date.now();
    const progress=Math.min(100,Math.max(0,(now-start)/(end-start)*100));
    $(".gf-caravan-progress-fill").style.width=progress+"%";
    $(".gf-percent").textContent=Math.floor(progress)+"%";
    $(".gf-remaining").textContent=fmt(Math.max(0,Math.ceil((end-now)/1000)))+" remaining";
    if(now>=end&&!busy){
      busy=true;clearInterval(timer);
      try{
        const data=await api("/travel/status");
        if(data.trip?.status==="arrived"){
          trip=null;$(".gf-caravan-content").innerHTML=`<div class="gf-caravan-arrived">✦ Journey Complete ✦</div>
          <p class="gf-caravan-note">Your caravan has arrived safely.</p><button class="gf-caravan-button" id="gf-arrived">Enter Town</button>`;
          $(".gf-caravan-close").style.display="";
          $("#gf-arrived").onclick=()=>location.assign("/town");
        }else{busy=false;timer=setInterval(update,1000);}
      }catch(e){busy=false;timer=setInterval(update,1500);}
    }
  }
  document.addEventListener("click",e=>{
    const a=e.target.closest('a[href="/travel"]');
    if(a){e.preventDefault();open();}
  });
  document.addEventListener("DOMContentLoaded",async()=>{
    if(new URLSearchParams(location.search).has("caravan"))open();
    else try{const s=await api("/travel/status");if(s.trip?.status==="traveling")open();}catch(e){}
  });
})();
