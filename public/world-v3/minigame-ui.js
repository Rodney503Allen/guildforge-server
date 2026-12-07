// Shared shell for future profession minigames. No client-authoritative rewards.
export function createMinigamePanel(title){
 const el=document.createElement('section');el.setAttribute('aria-label',title);el.style.cssText='position:fixed;bottom:145px;left:50%;transform:translateX(-50%);width:min(390px,90vw);padding:16px;box-sizing:border-box;background:linear-gradient(145deg,#222b29,#101614);color:#e6dcc3;border:1px solid #9d8654;border-radius:8px;box-shadow:0 8px 30px #000a;z-index:1200;font:14px Georgia,serif;display:none;user-select:none;';
 const h=document.createElement('h3');h.textContent=title;h.style.cssText='margin:0 0 10px;text-align:center;color:#e9c77d;font-size:19px';el.append(h);document.body.append(el);return el;
}
