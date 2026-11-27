(() => {
  const overlay = document.getElementById("sanctuaryRespecOverlay");
  const open = document.getElementById("openSanctuaryRespec");
  const close = document.getElementById("closeSanctuaryRespec");
  const standing = document.getElementById("sanctuaryRespecStanding");
  const options = document.getElementById("sanctuaryRespecOptions");
  const message = document.getElementById("sanctuaryRespecMessage");
  if (!overlay || !open) return;
  let status = null, busy = false;
  const dismiss = () => { overlay.hidden = true; };
  const load = async () => {
    const response = await fetch("/church/respec", {credentials:"same-origin"});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Unable to load respecs.");
    status = data;
    standing.textContent = data.unlocked
      ? `${data.rank} • ${data.gold.toLocaleString()} gold • Paid respecs rise 20% per use`
      : `Locked • Requires Disciple rank (1,500 Favor). Current: ${data.rank}`;
    options.replaceChildren();
    for (const [kind, label, description] of [
      ["stat", "Attribute Reset", "Return allocated attributes to class starting values and refund stat points."],
      ["skill", "Skill Reset", "Unlearn spells, ranks and talents; clear the hotbar and refund spent skill points."]
    ]) {
      const item = data[kind];
      const card = document.createElement("div");
      card.className = "sanctuary-respec-option";
      const title = document.createElement("strong"); title.textContent = label;
      const desc = document.createElement("p"); desc.textContent = description;
      const button = document.createElement("button");
      button.type = "button"; button.className = "btn primary";
      button.textContent = item.free ? "Free Reset" : `Reset (${item.cost.toLocaleString()}g)`;
      button.disabled = !data.unlocked || busy || (!item.free && data.gold < item.cost);
      button.addEventListener("click", () => perform(kind, label, item));
      card.append(title,desc,button); options.append(card);
    }
  };
  const perform = async (kind, label, item) => {
    if (busy || !status?.unlocked) return;
    const price = item.free ? "your one-time free reset" : `${item.cost.toLocaleString()} gold`;
    if (!confirm(`${label}: spend ${price}? This cannot be undone.`)) return;
    busy = true;
    message.textContent = "Performing reset…";
    try {
      const response = await fetch("/church/respec", {
        method:"POST",credentials:"same-origin",
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify({kind,csrf:status.csrf})
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Reset failed.");
      message.textContent = `Reset complete! ${data.refunded} point(s) refunded.`;
      await load();
    } catch (err) { message.textContent = err.message || "Reset failed."; }
    finally { busy = false; }
  };
  open.addEventListener("click", async () => {
    overlay.hidden = false; message.textContent = ""; options.replaceChildren();
    try { await load(); } catch(err) { standing.textContent = err.message; }
  });
  close?.addEventListener("click",dismiss);
  overlay.addEventListener("click",e => {if (e.target === overlay) dismiss();});
  document.addEventListener("keydown",e => {if (e.key === "Escape" && !overlay.hidden) dismiss();});
})();
