//src/refining.routes.ts
import express from "express";
import { db } from "../db/index";
import { addItemWithConn } from "../systems/inventory/inventoryService";
import { gradedBaseIds, parseCounts, consumeQualityStacks, type GradeCounts } from "../systems/professions/materialQualityService";
import { grantProfessionExperience } from "../systems/professions/professionExperienceService";

const router = express.Router();

const MATERIAL_GRADES = ["blemished", "standard", "pristine"] as const;

function requireLogin(req: any, res: any, next: any) {
  if (!req.session || !req.session.playerId) return res.redirect("/login.html");
  next();
}

function esc(input: any) {
  return String(input ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

router.post("/refine/:recipeId", requireLogin, async (req: any, res: any) => {
  const pid = req.session.playerId as number;
  const recipeId = Number(req.params.recipeId);
  const materialSelection = req.body?.materialSelection;
  if (!materialSelection || typeof materialSelection !== 'object' || Array.isArray(materialSelection)) return res.status(400).json({error:'invalid_material_selection'});

  if (!Number.isFinite(recipeId)) {
    return res.status(400).json({ error: "invalid_recipe" });
  }

  const [[recipe]]: any = await db.query(
    `
    SELECT
      rr.*,
      inputItem.name AS inputName,
      inputItem2.name AS inputName2,
      outputItem.name AS outputName
    FROM refining_recipes rr
    JOIN items inputItem ON inputItem.id = rr.input_item_id
    LEFT JOIN items inputItem2 ON inputItem2.id = rr.input_item_id_2
    JOIN items outputItem ON outputItem.id = rr.output_item_id
    WHERE rr.id = ?
      AND rr.is_active = 1
    LIMIT 1
    `,
    [recipeId]
  );

  if (!recipe) {
    return res.status(404).json({ error: "recipe_not_found" });
  }

  const [[professionRow]]: any = await db.query(
    `
    SELECT
      p.id,
      COALESCE(pp.level, 1) AS professionLevel
    FROM professions p
    LEFT JOIN player_professions pp
      ON pp.profession_id = p.id
     AND pp.player_id = ?
    WHERE LOWER(p.name) = LOWER(?)
    LIMIT 1
    `,
    [pid, recipe.profession_key]
  );

  if (!professionRow) {
    return res.status(400).json({ error: "profession_not_found" });
  }

  if (Number(professionRow.professionLevel || 1) < Number(recipe.required_level || 1)) {
    return res.status(400).json({ error: "profession_level_too_low" });
  }

  const conn = await db.getConnection();
  let professionResult: any = null;
  let actualOutputId = Number(recipe.output_item_id);
  let actualOutputName = String(recipe.outputName);
  let actualInput1Id = Number(recipe.input_item_id);
  let actualInput2Id = recipe.input_item_id_2 ? Number(recipe.input_item_id_2) : null;

  try {
    await conn.beginTransaction();

    const inputs = [
      {itemId:Number(recipe.input_item_id),quantity:Number(recipe.input_qty||1)},
      ...(recipe.input_item_id_2 && Number(recipe.input_qty_2)>0 ? [{itemId:Number(recipe.input_item_id_2),quantity:Number(recipe.input_qty_2)}] : [])
    ];
    const gradedIds = await gradedBaseIds(conn,inputs.map(i=>i.itemId));
    const expectedIds=new Set(inputs.filter(i=>gradedIds.has(i.itemId)).map(i=>String(i.itemId)));
    if(Object.keys(materialSelection).some(k=>!expectedIds.has(k))) {
      await conn.rollback();return res.status(400).json({error:'invalid_material_selection'});
    }
    const allocations: Array<{itemId:number;counts:GradeCounts;graded:boolean}> = [];
    try {
      for(const input of inputs) {
        const graded=gradedIds.has(input.itemId);
        const counts:GradeCounts=graded?parseCounts(materialSelection[String(input.itemId)],input.quantity):[0,input.quantity,0];
        allocations.push({itemId:input.itemId,counts,graded});
      }
    }catch{
      await conn.rollback();return res.status(400).json({error:'invalid_material_selection'});
    }
    // The output quality is the nearest weighted mean of all graded inputs.
    // Standard ungraded inputs (e.g. Coal) do not dilute the quality score.
    let weighted=0,total=0;
    for(const a of allocations) if(a.graded){weighted+=a.counts[1]+2*a.counts[2];total+=a.counts.reduce((x,y)=>x+y,0);}
    const outputQuality:0|1|2=total?Math.max(0,Math.min(2,Math.round(weighted/total))) as 0|1|2:1;
    const hasGradedInput=allocations.some(a=>a.graded);
    const outputGraded=(await gradedBaseIds(conn,[Number(recipe.output_item_id)])).has(Number(recipe.output_item_id));
    if(hasGradedInput && !outputGraded){await conn.rollback();return res.status(400).json({error:'output_quality_not_configured'});}

    const [goldUpdate]: any = await conn.query(
      `
      UPDATE players
      SET gold = gold - ?
      WHERE id = ?
        AND gold >= ?
      `,
      [Number(recipe.gold_cost || 0), pid, Number(recipe.gold_cost || 0)]
    );

    if (!goldUpdate?.affectedRows) {
      await conn.rollback();
      return res.status(400).json({ error: "not_enough_gold" });
    }

    for(const allocation of allocations) {
      if(!await consumeQualityStacks(conn,pid,allocation.itemId,allocation.counts,allocation.graded)) {
        await conn.rollback();return res.status(400).json({error:'missing_materials'});
      }
    }
    await addItemWithConn(conn,pid,Number(recipe.output_item_id),Number(recipe.output_qty||1),outputGraded?outputQuality:1);
    actualOutputName=(outputGraded && outputQuality!==1 ? (outputQuality===0?'Blemished ':'Pristine ') : '')+String(recipe.outputName);
    actualInput1Id=Number(recipe.input_item_id);
    actualInput2Id=recipe.input_item_id_2?Number(recipe.input_item_id_2):null;

    professionResult = await grantProfessionExperience(
      conn,
      pid,
      String(recipe.profession_key),
      Number(recipe.profession_exp || 0)
    );

    await conn.commit();
  } catch (err) {
    await conn.rollback();
    console.error("Refining failed:", err);
    return res.status(500).json({ error: err instanceof Error && err.message === "MATERIAL_GRADE_NOT_CONFIGURED" ? "material_grade_not_configured" : "server_error" });
  } finally {
    conn.release();
  }

  const [[updatedPlayer]]: any = await db.query(
    `
      SELECT gold
      FROM players
      WHERE id = ?
      LIMIT 1
    `,
    [pid]
  );

  const inputIds = [
    actualInput1Id,
    ...(actualInput2Id && Number(recipe.input_qty_2 || 0) > 0
      ? [actualInput2Id]
      : [])
  ];

  const [inventoryRows]: any = await db.query(
    `
      SELECT
        item_id,
        COALESCE(SUM(quantity), 0) AS quantity
      FROM inventory
      WHERE player_id = ?
        AND equipped = 0
        AND item_id IN (?)
      GROUP BY item_id
    `,
    [pid, inputIds]
  );

  const ownedByItem = new Map<number, number>();

  for (const row of inventoryRows || []) {
    ownedByItem.set(
      Number(row.item_id),
      Number(row.quantity || 0)
    );
  }

  const [allInventoryRows]: any = await db.query(
    `SELECT item_id AS itemId, SUM(quantity) AS owned FROM inventory
     WHERE player_id=? AND equipped=0 AND item_id IS NOT NULL GROUP BY item_id`, [pid]);

  return res.json({
    success: true,
    inventory: allInventoryRows.map((r: any) => ({itemId:Number(r.itemId),owned:Number(r.owned)})),
    outputName: actualOutputName,
    outputQty: Number(recipe.output_qty || 1),
    professionExp: Number(recipe.profession_exp || 0),
    professionResult,
    gold: Number(updatedPlayer?.gold || 0),
    inputs: [
      {
        itemId: actualInput1Id,
        name: recipe.inputName,
        quantity: Number(recipe.input_qty || 1),
        owned: ownedByItem.get(actualInput1Id) || 0
      },
      ...(recipe.input_item_id_2 && Number(recipe.input_qty_2 || 0) > 0
        ? [{
            itemId: actualInput2Id,
            name: recipe.inputName2,
            quantity: Number(recipe.input_qty_2 || 0),
            owned: ownedByItem.get(Number(actualInput2Id)) || 0
          }]
        : [])
    ]
  });
});

router.get("/refining/:profession", requireLogin, async (req: any, res: any) => {
  const pid = req.session.playerId as number;
  const profession = String(req.params.profession || "").toLowerCase();

  const [[player]]: any = await db.query(
    `SELECT name, gold FROM players WHERE id = ? LIMIT 1`,
    [pid]
  );

  if (!player) return res.redirect("/login.html");

  const [recipes]: any = await db.query(
    `
    SELECT
      rr.id AS recipeId,
      rr.profession_key,
      rr.station_name,
      rr.input_item_id,
      rr.input_qty,
      rr.input_item_id_2,
      rr.input_qty_2,
      rr.output_qty,
      rr.output_item_id,
      rr.required_level,
      rr.gold_cost,
      rr.profession_exp,
      COALESCE(pp.level, 1) AS professionLevel,
      inputItem.name AS inputName,
      inputItem.icon AS inputIcon,
      inputItem2.name AS inputName2,
      inputItem2.icon AS inputIcon2,
      outputItem.name AS outputName,
      outputItem.icon AS outputIcon,
      COALESCE(inv1.quantity, 0) AS ownedInputQty,
      COALESCE(inv2.quantity, 0) AS ownedInputQty2
    FROM refining_recipes rr
    JOIN professions prof
      ON LOWER(prof.name) = LOWER(rr.profession_key)
    LEFT JOIN player_professions pp
      ON pp.player_id = ?
     AND pp.profession_id = prof.id
    JOIN items inputItem ON inputItem.id = rr.input_item_id
    LEFT JOIN items inputItem2 ON inputItem2.id = rr.input_item_id_2
    JOIN items outputItem ON outputItem.id = rr.output_item_id
    LEFT JOIN (
      SELECT item_id, SUM(quantity) AS quantity
      FROM inventory
      WHERE player_id = ? AND equipped = 0
      GROUP BY item_id
    ) inv1 ON inv1.item_id = rr.input_item_id
    LEFT JOIN (
      SELECT item_id, SUM(quantity) AS quantity
      FROM inventory
      WHERE player_id = ? AND equipped = 0
      GROUP BY item_id
    ) inv2 ON inv2.item_id = rr.input_item_id_2
    WHERE rr.profession_key = ?
      AND rr.is_active = 1
    ORDER BY rr.display_order ASC, rr.id ASC
    `,
    [pid, pid, pid, profession]
  );

  if (!recipes.length) return res.redirect("/workshop");

  const baseIds:number[]=[...new Set<number>((recipes as any[]).flatMap((r:any)=>[Number(r.input_item_id),Number(r.input_item_id_2||0),Number(r.output_item_id)]).filter((id:number)=>id>0))];
  const gradedBases=await gradedBaseIds(db,baseIds);
  const [ownedRows]:any=await db.query(`SELECT item_id,material_quality,SUM(quantity) AS owned FROM inventory WHERE player_id=? AND equipped=0 AND player_item_id IS NULL GROUP BY item_id,material_quality`,[pid]);
  const ownedMap=new Map<string,number>();
  for(const r of ownedRows) ownedMap.set(`${r.item_id}:${r.material_quality}`,Number(r.owned));
  const workbenchRecipes=recipes.map((r:any)=>{
    const inputs=[
      {itemId:Number(r.input_item_id),name:String(r.inputName),needed:Number(r.input_qty||1)},
      ...(r.input_item_id_2 && Number(r.input_qty_2)>0 ? [{itemId:Number(r.input_item_id_2),name:String(r.inputName2),needed:Number(r.input_qty_2)}] : [])
    ].map(i=>({...i,graded:gradedBases.has(i.itemId),ownedByGrade:[0,1,2].map(q=>ownedMap.get(`${i.itemId}:${q}`)||0)}));
    return {recipeId:Number(r.recipeId),name:String(r.outputName),icon:String(r.outputIcon||'/icons/items/default.png'),
      requiredLevel:Number(r.required_level||1),professionLevel:Number(r.professionLevel||1),
      goldCost:Number(r.gold_cost||0),professionExp:Number(r.profession_exp||0),outputQty:Number(r.output_qty||1),
      outputGraded:gradedBases.has(Number(r.output_item_id)),inputs};
  });
  const stationName = recipes[0].station_name;
  const professionLevel = Number(recipes[0].professionLevel || 1);
  const stationSounds: Record<string, { work: string; done: string }> = {
    smithing: {work:"refining_smelting",done:"refining_smelting_done"},
    carpentry: {work:"refining_milling",done:"refining_milling_done"},
    alchemy: {work:"refining_distilling",done:"refining_distilling_done"}
  };
  const stationIcons: Record<string,string> = {smithing:"🔥",carpentry:"🪚",alchemy:"🧪"};
  const stationIcon = stationIcons[profession] ?? "⚒️";
  const sounds = stationSounds[profession] ?? stationSounds.smithing;
  const safeData = JSON.stringify(workbenchRecipes).replace(/</g,"\\u003c");

  res.send(`<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link href="https://fonts.googleapis.com/css2?family=Cinzel:wght@600;700;800&display=swap" rel="stylesheet">
<title>Guildforge | ${esc(stationName)}</title>
<link rel="stylesheet" href="/statpanel.css"><link rel="stylesheet" href="/workshop.css">
<link rel="stylesheet" href="/ui/toast.css"><link rel="stylesheet" href="/refining-workbench.css">
<script defer src="/statpanel.js"></script>
</head><body>
<div id="statpanel-root"></div>
<main class="workshop-page"><section class="workshop-shell refine-shell frame-host">
<span class="frame-border main" aria-hidden="true"></span>
<header class="workshop-hero">
  <div class="hero-title"><div class="hero-icon">${stationIcon}</div><div>
    <h1>${esc(stationName)}</h1><p>Choose a recipe, select material quality, and preview your result.</p>
  </div></div>
  <div class="hero-actions"><span class="pill">Profession Lv <strong id="refineLevel">${professionLevel}</strong></span>
    <span class="pill">Gold <strong id="refiningGold">${Number(player.gold || 0)}g</strong></span>
    <a class="btn danger" href="/workshop">Back to Workshop</a></div>
</header>
<div class="station-tabs"><a class="station-tab active" href="/workshop/refining/${esc(profession)}">🔥 Refining</a>
<a class="station-tab" href="/workshop/crafting/${esc(profession)}">⚒️ Crafting</a></div>
<div class="refine-layout">
  <section class="card refine-list-card frame-host"><span class="frame-border panel" aria-hidden="true"></span><div class="cardHeader"><div class="cardTitle"><h2>Refining Recipes</h2><p><span id="refineCount">${workbenchRecipes.length}</span> available recipes</p></div></div>
    <div class="refine-search-wrap"><input id="refineSearch" type="search" placeholder="Search recipes…" aria-label="Search refining recipes"></div>
    <div id="refineRecipeList" class="refine-recipe-list"></div>
  </section>
  <section class="card refine-detail-card frame-host"><span class="frame-border panel" aria-hidden="true"></span><div class="cardHeader"><div class="cardTitle"><h2>Refining Workbench</h2><p id="refineState">Select a recipe to begin</p></div></div>
    <div class="refine-detail-body">
      <div class="refine-item-hero"><div class="refine-output-icon"><img id="refineIcon" src="/icons/items/default.png" alt=""></div>
        <div><span class="refine-eyebrow">REFINING RECIPE</span><h2 id="refineName">Select a Recipe</h2><p id="refineSubtitle">Transform raw materials into crafting components.</p></div>
      </div>
      <div class="refine-section"><div class="refine-section-head"><h3>Material quality</h3><span>Choose any combination</span></div>
        <div id="refineGrades" class="refine-grade-grid" role="group" aria-label="Material quality"></div></div>
      <div class="refine-work-grid">
        <div class="refine-section"><div class="refine-section-head"><h3>Required materials</h3><span id="refineMaterialStatus"></span></div>
          <div id="refineIngredients" class="refine-ingredients"></div></div>
        <div class="refine-section refine-forecast"><div class="refine-section-head"><h3>Output preview</h3><span>Guaranteed result</span></div>
          <div class="refine-forecast-result"><img id="refineForecastIcon" src="/icons/items/default.png" alt=""><div><small>YOU WILL RECEIVE</small><strong id="refineOutputName">—</strong><span id="refineOutputQty">—</span></div></div>
          <div class="refine-forecast-note"><span class="refine-forecast-dot"></span><span id="refineForecastText">Output grade follows the weighted average of selected materials.</span></div>
        </div>
      </div>
      <div class="refine-footer"><div class="refine-costs"><div><small>Refining cost</small><strong id="refineCost">—</strong></div><div><small>Profession XP</small><strong id="refineXp">—</strong></div><div><small>Required level</small><strong id="refineRequired">—</strong></div></div>
        <button class="btn primary refine-submit" id="refineButton" type="button" disabled>Select a Recipe</button></div>
    </div>
  </section>
</div></section></main>
<div id="refiningModal" class="gathering-modal hidden"><div class="gathering-modal__card"><div class="gathering-modal__icon">${stationIcon}</div><div class="gathering-modal__title">Refining...</div><div class="gathering-modal__sub">Processing materials</div><div class="gathering-progress"><div id="refiningProgressFill" class="gathering-progress__fill"></div></div></div></div>
<script src="/audioManager.js"></script><script src="/ui/toast.js"></script>
<script>
const recipes = ${safeData};
let gold = ${Number(player.gold || 0)};
let professionLevel = ${professionLevel};
let selectedId = null;
const selections = new Map();
let refiningBusy = false;
const soundWork = "${esc(sounds.work)}";
const soundDone = "${esc(sounds.done)}";
const byId = id => document.getElementById(id);
const escapeHtml = value => String(value == null ? "" : value).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");
const gradeNames = {blemished:"Blemished",standard:"Standard",pristine:"Pristine"};
function selectedRecipe() {return recipes.find(r=>r.recipeId===selectedId) || null;}
function countsFor(i){
  if(!i.graded)return [0,i.needed,0];
  const key=String(i.itemId);
  if(!selections.has(key)){
    let left=i.needed;const c=[0,0,0];
    for(const q of [1,0,2]){c[q]=Math.min(left,i.ownedByGrade[q]);left-=c[q];}
    selections.set(key,c);
  }
  return selections.get(key);
}
function canMake(r){return !!r && professionLevel>=r.requiredLevel && gold>=r.goldCost && r.inputs.every(i=>{
  const c=countsFor(i);return !i.graded?i.ownedByGrade[1]>=i.needed:c.reduce((a,b)=>a+b,0)===i.needed&&c.every((n,q)=>Number.isSafeInteger(n)&&n>=0&&n<=i.ownedByGrade[q]);
});}
function outputGrade(r){let score=0,total=0;for(const i of r.inputs)if(i.graded){const c=countsFor(i);score+=c[1]+2*c[2];total+=c.reduce((a,b)=>a+b,0);}return total?Math.max(0,Math.min(2,Math.round(score/total))):1;}
function payload(r){return Object.fromEntries(r.inputs.filter(i=>i.graded).map(i=>[String(i.itemId),countsFor(i)]));}
function renderList() {
  const query=byId("refineSearch").value.trim().toLowerCase();
  const shown=recipes.filter(r=>r.name.toLowerCase().includes(query));
  byId("refineCount").textContent=String(shown.length);
  byId("refineRecipeList").innerHTML=shown.length ? shown.map(r=>{
    const ready=canMake(r);
    const locked=professionLevel<r.requiredLevel;
    return '<button type="button" class="refine-recipe-row '+(selectedId===r.recipeId?'selected':'')+'" data-recipe="'+r.recipeId+'">'+
      '<span class="refine-row-icon"><img src="'+escapeHtml(r.icon)+'" alt=""></span><span class="refine-row-text"><strong>'+escapeHtml(r.name)+'</strong><small>Level '+r.requiredLevel+(r.inputs.some(i=>i.graded)?' · Mix quality':' · Standard materials')+'</small></span>'+
      '<span class="refine-row-status '+(ready?'ready':locked?'locked':'missing')+'">'+(ready?'Ready':locked?'Lv '+r.requiredLevel:'Materials')+'</span></button>';
  }).join('') : '<div class="refine-empty">No matching recipes.</div>';
}
function selectRecipe(id) {
  const r=recipes.find(x=>x.recipeId===Number(id)); if(!r)return;
  selectedId=r.recipeId;
  renderList();renderDetail();
}
function gfQualityCard(itemId,name,needed,counts,owned,escapeFn){
 const total=counts.reduce((a,b)=>a+Number(b),0);
 const valid=total===needed&&counts.every((n,q)=>Number.isSafeInteger(n)&&n>=0&&n<=Number(owned[q]||0));
 const labels=['Blemished','Standard','Pristine'];
 return '<div class="gf-material-card '+(valid?'':'is-invalid')+'"><div class="gf-material-head"><span class="gf-material-title">'+escapeFn(name)+'</span><span class="gf-material-counter '+(valid?'':'is-short')+'">'+total+' / '+needed+' selected</span></div><div class="gf-quality-grid">'+labels.map((label,q)=>{
 const available=Number(owned[q]||0),v=Number(counts[q]||0);
 return '<div class="gf-quality-tile" data-grade="'+q+'"><span class="gf-quality-name"><span class="gf-quality-dot"></span>'+label+'</span><span class="gf-quality-owned">'+available+' owned</span><div class="gf-stepper"><button type="button" aria-label="Remove '+label+'" data-step="-1" data-material="'+itemId+'" data-quality="'+q+'" '+(v<=0?'disabled':'')+'>−</button><input type="number" inputmode="numeric" aria-label="'+label+' quantity" min="0" max="'+Math.min(needed,available)+'" step="1" data-material="'+itemId+'" data-quality="'+q+'" value="'+v+'"><button type="button" aria-label="Add '+label+'" data-step="1" data-material="'+itemId+'" data-quality="'+q+'" '+(v>=available||total>=needed?'disabled':'')+'>+</button></div></div>';
 }).join('')+'</div><div class="gf-quality-footer"><span class="gf-quality-hint">'+(valid?'Ready to use':'Choose exactly '+needed+' materials, within owned amounts')+'</span><button type="button" class="gf-material-autofill" data-autofill="'+itemId+'">Auto-fill</button></div></div>';
}

function renderDetail(){
 const r=selectedRecipe();if(!r)return;
 byId('refineIcon').src=r.icon;byId('refineForecastIcon').src=r.icon;
 byId('refineName').textContent=r.name;
 byId('refineSubtitle').textContent='Mix material grades to refine.';
 byId('refineGrades').innerHTML='Select quantities in the ingredient list below.';
 byId('refineIngredients').innerHTML=r.inputs.map(i=>{
  const c=countsFor(i);
  return i.graded ? gfQualityCard(i.itemId,i.name,i.needed,c,i.ownedByGrade,escapeHtml) : '<div class="refine-ingredient"><strong>'+escapeHtml(i.name)+'</strong><span>'+i.ownedByGrade[1]+' / '+i.needed+' owned</span></div>';
 }).join('');
 const enough=r.inputs.every(i=>{const c=countsFor(i);return !i.graded?i.ownedByGrade[1]>=i.needed:c.reduce((a,b)=>a+b,0)===i.needed&&c.every((n,q)=>n>=0&&n<=i.ownedByGrade[q]);});
 byId('refineMaterialStatus').textContent=enough?'Materials selected':'Adjust quantities';
 const q=r.outputGraded?outputGrade(r):1;
 byId('refineOutputName').textContent=(r.outputGraded&&q!==1?(q===0?'Blemished ':'Pristine '):'')+r.name;
 byId('refineOutputQty').textContent=r.outputQty+' × output';
 byId('refineForecastText').textContent='Output grade: '+['Blemished','Standard','Pristine'][q]+' (rounded weighted average).';
 byId('refineCost').textContent=r.goldCost+'g';byId('refineXp').textContent='+'+r.professionExp+' XP';byId('refineRequired').textContent='Lv '+r.requiredLevel;
 const button=byId('refineButton');button.disabled=refiningBusy||!canMake(r);
 button.textContent=refiningBusy?'Refining…':professionLevel<r.requiredLevel?'Requires Lv '+r.requiredLevel:!enough?'Select Materials':gold<r.goldCost?'Not Enough Gold':'Refine '+r.outputQty+' × '+r.name;
 byId('refineState').textContent=canMake(r)?'Ready to refine':'Adjust materials';
}
byId("refineRecipeList").addEventListener("click",e=>{const b=e.target.closest('[data-recipe]');if(b)selectRecipe(b.dataset.recipe);});
byId("refineIngredients").addEventListener("click",e=>{const btn=e.target.closest('button[data-step],button[data-autofill]');if(!btn)return;const r=selectedRecipe();if(!r)return;const id=Number(btn.dataset.material||btn.dataset.autofill),i=r.inputs.find(x=>x.itemId===id);if(!i||!i.graded)return;let c=[...countsFor(i)];if(btn.hasAttribute('data-autofill')){let left=i.needed;c=[0,0,0];for(const q of [1,0,2]){c[q]=Math.min(left,i.ownedByGrade[q]);left-=c[q];}}else{const q=Number(btn.dataset.quality),step=Number(btn.dataset.step);if(step>0&&c.reduce((a,b)=>a+b,0)>=i.needed)return;c[q]=Math.max(0,Math.min(i.ownedByGrade[q],c[q]+step));}selections.set(String(id),c);renderList();renderDetail();});
byId("refineIngredients").addEventListener("change",e=>{const el=e.target.closest('[data-material][data-quality]');if(!el)return;const r=selectedRecipe();if(!r)return;const i=r.inputs.find(x=>x.itemId===Number(el.dataset.material));if(!i)return;const counts=[...countsFor(i)];const v=Number(el.value);counts[Number(el.dataset.quality)]=Number.isSafeInteger(v)&&v>=0?v:-1;selections.set(String(i.itemId),counts);renderList();renderDetail();});
byId("refineSearch").addEventListener("input",renderList);
byId("refineButton").addEventListener("click",startRefining);
async function startRefining() {
  const r=selectedRecipe();
  if(refiningBusy || !r || !canMake(r))return;
  refiningBusy=true;renderDetail();
  const modal=byId("refiningModal"),fill=byId("refiningProgressFill");
  modal.classList.remove("hidden");fill.style.transition="none";fill.style.width="0%";
  requestAnimationFrame(()=>requestAnimationFrame(()=>{fill.style.transition="width 1600ms linear";fill.style.width="100%";}));
  let handle=null;
  try {
    handle=await window.GFAudio?.playLoopingSfx?.(soundWork,{volume:0.6});
    await new Promise(resolve=>setTimeout(resolve,1600));
    if(handle?.stop)handle.stop();else if(handle)window.GFAudio?.stopLoopingSfx?.(handle);
    handle=null;
    const response=await fetch('/workshop/refine/'+r.recipeId,{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({materialSelection:payload(r)})});
    const data=await response.json();
    if(!response.ok || !data.success)throw new Error(data.error||'Unable to refine');
    gold=Number(data.gold);
    byId("refiningGold").textContent=gold+'g';
    if(data.professionResult?.newLevel){professionLevel=Number(data.professionResult.newLevel);byId("refineLevel").textContent=professionLevel;}
    window.GFAudio?.playSfx?.(soundDone,{volume:0.7});
    GFToast.show('Refining Complete','Created '+data.outputQty+' × '+data.outputName+'. +'+data.professionExp+' XP.',{type:'success'});
    if(data.professionResult?.leveledUp)GFToast.show('Profession Level Up','Reached level '+data.professionResult.newLevel+'.',{type:'success'});
    window.setTimeout(()=>window.location.reload(),600);
  }catch(err){console.error('Refining failed',err);GFToast.show('Refining Failed',String(err.message||err).replace(/_/g,' '),{type:'error'});}
  finally {if(handle?.stop)handle.stop();else if(handle)window.GFAudio?.stopLoopingSfx?.(handle);modal.classList.add('hidden');refiningBusy=false;renderList();renderDetail();}
}
renderList();if(recipes.length)selectRecipe(recipes.find(r=>canMake(r))?.recipeId||recipes[0].recipeId);
</script></body></html>`);

});

async function hasEnoughItem(
  conn: any,
  playerId: number,
  itemId: number,
  qtyNeeded: number
) {
  if (!itemId || qtyNeeded <= 0) return true;

  const [[row]]: any = await conn.query(
    `
    SELECT COALESCE(SUM(quantity), 0) AS total
    FROM inventory
    WHERE player_id = ?
      AND item_id = ?
      AND equipped = 0
    `,
    [playerId, itemId]
  );

  return Number(row?.total || 0) >= qtyNeeded;
}

async function consumeItemStacks(
  conn: any,
  playerId: number,
  itemId: number,
  qtyNeeded: number
) {
  if (!itemId || qtyNeeded <= 0) return true;

  const [stacks]: any = await conn.query(
    `
    SELECT inventory_id, quantity
    FROM inventory
    WHERE player_id = ?
      AND item_id = ?
      AND equipped = 0
    ORDER BY inventory_id ASC
    FOR UPDATE
    `,
    [playerId, itemId]
  );

  let total = 0;
  for (const s of stacks) total += Number(s.quantity || 0);

  if (total < qtyNeeded) return false;

  let remaining = qtyNeeded;

  for (const s of stacks) {
    if (remaining <= 0) break;

    const stackQty = Number(s.quantity || 0);
    const take = Math.min(stackQty, remaining);
    const newQty = stackQty - take;

    if (newQty > 0) {
      await conn.query(
        `UPDATE inventory SET quantity = ? WHERE inventory_id = ?`,
        [newQty, s.inventory_id]
      );
    } else {
      await conn.query(
        `DELETE FROM inventory WHERE inventory_id = ?`,
        [s.inventory_id]
      );
    }

    remaining -= take;
  }

  return true;
}

export default router;
