import { Router } from "express";
import { randomBytes, timingSafeEqual } from "crypto";
import { getFavorStatus, getDonatableRelics, donateRelics } from "../systems/npcs/sanctuaryFavorService";

const router = Router();
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g,
  c => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c] || c));
function playerId(req: any) { return Number(req.session?.playerId) || 0; }
function csrf(req: any) {
  if (!req.session.sanctuaryCsrf) req.session.sanctuaryCsrf = randomBytes(24).toString("hex");
  return String(req.session.sanctuaryCsrf);
}
function verifyCsrf(req: any) {
  const expected = Buffer.from(csrf(req));
  const given = Buffer.from(String(req.body?.csrf || ""));
  return expected.length === given.length && timingSafeEqual(expected,given);
}

router.get("/api/favor", async (req,res) => {
  const pid=playerId(req);
  if (!pid) return res.status(401).json({error:"NOT_LOGGED_IN"});
  try { return res.json(await getFavorStatus(pid)); }
  catch (err) { console.error("[sanctuary favor]",err); return res.status(500).json({error:"FAVOR_UNAVAILABLE"}); }
});

// Modal JSON endpoints; same session CSRF protection as the existing donation form.
router.get("/api/donations", async (req,res) => {
  const pid=playerId(req);
  if (!pid) return res.status(401).json({error:"NOT_LOGGED_IN"});
  try {
    const [status,relics]=await Promise.all([getFavorStatus(pid),getDonatableRelics(pid)]);
    return res.json({status,relics,csrf:csrf(req)});
  } catch(err) {
    console.error("[sanctuary modal donations]",err);
    return res.status(500).json({error:"DONATIONS_UNAVAILABLE"});
  }
});

router.post("/api/donations", async(req,res)=>{
  const pid=playerId(req);
  if (!pid) return res.status(401).json({error:"NOT_LOGGED_IN"});
  if (!verifyCsrf(req)) return res.status(403).json({error:"Invalid donation session. Refresh and try again."});
  const itemId=Number(req.body?.itemId), quantity=Number(req.body?.quantity);
  try {
    const before=await getFavorStatus(pid);
    const result=await donateRelics(pid,itemId,quantity);
    const after=await getFavorStatus(pid);
    const relics=await getDonatableRelics(pid);
    return res.json({success:true,result,status:after,relics,
      promoted:after.rank.rank_level>before.rank.rank_level,
      oldRank:before.rank.name});
  }catch(err){
    const code=err instanceof Error?err.message:"DONATION_FAILED";
    const messages:Record<string,string>={INVALID_DONATION:"Invalid quantity or relic.",
      NOT_A_SANCTUARY_RELIC:"That item cannot be donated.",
      INSUFFICIENT_RELICS:"You do not own that many relics.",
      PLAYER_NOT_FOUND:"Player not found."};
    if(!messages[code]) console.error("[sanctuary modal donation]",err);
    return res.status(400).json({error:messages[code]||"Donation could not be completed."});
  }
});

router.get("/donations", async (req,res) => {
  const pid=playerId(req);
  if (!pid) return res.redirect("/login.html");
  try {
    const status=await getFavorStatus(pid);
    const relics=await getDonatableRelics(pid);
    const token=csrf(req);
    const outcome=String(req.query.result || "");
    const error=String(req.query.error || "");
    const rows=relics.map((r:any)=>`
      <article class="relic">
        <div class="info"><strong>${esc(r.name)}</strong><small>${esc(r.description)}</small>
        <span>Owned: ${r.owned} · ${r.favor_per_item} Favor each</span></div>
        ${r.owned ? `<form method="post" action="/church/donations">
          <input type="hidden" name="csrf" value="${token}">
          <input type="hidden" name="itemId" value="${r.item_id}">
          <label>Quantity <input type="number" name="quantity" min="1" max="${Math.min(r.owned,9999)}" value="1" required></label>
          <button type="submit">Donate</button></form>` : `<span class="missing">Not owned</span>`}
      </article>`).join("");
    const previous=status.rank.min_divinity;
    const next=status.nextRank?.min_divinity ?? status.favor;
    return res.send(`<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>Sanctuary · Relic Donations</title>
    <link rel="stylesheet" href="/sanctuaryDonations.css"></head><body>
    <main><a class="back" href="/church">← Return to Sanctuary</a>
    <h1>Offerings to Valenyr</h1><p>Return sacred relics to the Sanctuary to earn permanent Favor.</p>
    ${outcome ? `<p class="notice success">${esc(outcome)}</p>` : ""}
    ${error ? `<p class="notice error">${esc(error)}</p>` : ""}
    <section class="standing"><h2>${esc(status.rank.name)} · Rank ${status.rank.rank_level}</h2>
    <strong>${status.favor.toLocaleString()} Favor</strong>
    <div class="bar"><div style="width:${status.progress}%"></div></div>
    <p>${status.nextRank ? `${(next-status.favor).toLocaleString()} until ${esc(status.nextRank.name)}` : "Highest rank attained"}</p></section>
    <h2>Sacred Relics</h2><div class="relics">${rows || "No sacred relic definitions found in items."}</div>
    <p class="footnote">Each donation permanently increases your Favor. Donated items are consumed.</p>
    </main></body></html>`);
  } catch(err) {
    console.error("[sanctuary donations page]",err);
    return res.status(500).send("Sanctuary donation page is temporarily unavailable.");
  }
});

router.post("/donations", async(req,res)=>{
  const pid=playerId(req);
  if (!pid) return res.redirect("/login.html");
  if (!verifyCsrf(req)) return res.status(403).send("Invalid donation session. Reload the donation page.");
  const itemId=Number(req.body?.itemId), quantity=Number(req.body?.quantity);
  try {
    const before=await getFavorStatus(pid);
    const result=await donateRelics(pid,itemId,quantity);
    const after=await getFavorStatus(pid);
    const promoted=after.rank.rank_level>before.rank.rank_level
      ? ` Rank up! You are now ${after.rank.name}.` : "";
    return res.redirect("/church/donations?result="+encodeURIComponent(
      `Donated ${result.quantity} × ${result.itemName} for ${result.gained} Favor.${promoted}`));
  } catch(err) {
    const code=err instanceof Error?err.message:"DONATION_FAILED";
    const message:Record<string,string>={INVALID_DONATION:"Invalid relic or quantity.",
      NOT_A_SANCTUARY_RELIC:"That item cannot be donated.",
      INSUFFICIENT_RELICS:"You do not have enough relics.",
      PLAYER_NOT_FOUND:"Player not found."};
    if (!message[code]) console.error("[sanctuary donation]",err);
    return res.redirect("/church/donations?error="+encodeURIComponent(message[code] || "Donation could not be completed."));
  }
});
export default router;
