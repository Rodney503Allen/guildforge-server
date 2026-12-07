// src/crafting.routes.ts
import express from "express";
import { db } from "../db/index";
import { addItemWithConn } from "../systems/inventory/inventoryService";
import { parseCounts, qualityBonus, gradedBaseIds, consumeQualityStacks, type GradeCounts } from "../systems/professions/materialQualityService";
import { hasInventorySpace } from "../systems/inventory/inventoryCapacityService";
import { grantProfessionExperience } from "../systems/professions/professionExperienceService";
import { rollCraftingQuality, calculateCraftingQualityPool, type CraftingQualityRoll } from "../systems/professions/craftingQualityService";
import { rollCraftedEquipmentAffixes } from "../systems/professions/craftingAffixService";
import {
  getAvailableCraftingCatalysts,
  validateAndConsumeCraftingCatalyst,
  type AppliedCraftingCatalyst
} from "../systems/professions/craftingCatalystService";

const router = express.Router();

const CRAFT_PREFIX: Record<string,string> = {base:"",crafted:"Crafted",forged:"Forged",tempered:"Tempered",masterworked:"Masterworked"};
function craftedName(material: string, type: string, quality: string) {
  return [CRAFT_PREFIX[quality] || "", material, type].filter(Boolean).join(" ");
}
function craftedLevel(professionLevel: number, familiarity: number) {
  // Familiarity biases the ±2 level roll upward without bypassing the 1–60 cap.
  const roll = Math.random();
  const offset = roll < .10 ? -2 : roll < .30 ? -1 : roll < (.70 - familiarity / 1000) ? 0 : roll < (.92 - familiarity / 2000) ? 1 : 2;
  return Math.max(1, Math.min(60, Math.floor(professionLevel) + offset));
}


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
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeJson(value: any) {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

router.get("/crafting/:profession", requireLogin, async (req: any, res: any) => {
  const pid = req.session.playerId as number;
  const profession = String(req.params.profession || "").toLowerCase();

  const [[player]]: any = await db.query(
    `SELECT name, gold FROM players WHERE id = ? LIMIT 1`,
    [pid]
  );

  if (!player) return res.redirect("/login.html");

  const [rows]: any = await db.query(
    `
    SELECT
      cr.id AS recipeId,
      cr.profession_key,
      cr.station_name,
      cr.output_type,
      cr.output_id,
      cr.output_qty,
      cr.required_level,
      cr.quality_difficulty,
      cr.gold_cost,
      cr.profession_exp,
      cr.craft_time_ms,
      cr.display_order,
      cr.blueprint_required,
      cr.is_starter_blueprint,
      cr.material_id,
      cr.equipment_name,
      COALESCE((SELECT SUM(iv.quantity) FROM inventory iv WHERE iv.player_id=? AND iv.item_id=cr.blueprint_item_id AND iv.equipped=0),0) AS blueprintScrolls,
      COALESCE(mat.name, '') AS materialName,
      COALESCE(pb.familiarity, 0) AS familiarity,
      CASE WHEN pb.recipe_id IS NOT NULL THEN 1 ELSE 0 END AS learnedBlueprint,
      COALESCE(pp.level, 1) AS professionLevel,

      COALESCE(outItem.name, outBase.name) AS outputName,
      COALESCE(outItem.icon, outBase.icon) AS outputIcon,
      COALESCE(outItem.description, outBase.description) AS outputDescription,

      outBase.slot AS outputSlot,
      outBase.item_type AS outputItemType,
      outBase.armor_weight AS outputArmorWeight,
      outBase.weapon_class AS outputWeaponClass,
      outBase.base_attack AS outputBaseAttack,
      outBase.base_defense AS outputBaseDefense,

      ing.id AS ingredientItemId,
      ing.name AS ingredientName,
      cri.quantity AS ingredientQty,
      COALESCE(inv.quantity, 0) AS ownedQty

    FROM crafting_recipes cr
    LEFT JOIN crafting_materials mat ON mat.id = cr.material_id
    LEFT JOIN player_crafting_blueprints pb ON pb.recipe_id = cr.id AND pb.player_id = ?
    JOIN professions prof
      ON LOWER(prof.name) = LOWER(cr.profession_key)

    LEFT JOIN player_professions pp
      ON pp.player_id = ?
     AND pp.profession_id = prof.id

    LEFT JOIN items outItem
      ON cr.output_type = 'item'
     AND outItem.id = cr.output_id

    LEFT JOIN item_bases outBase
      ON cr.output_type = 'item_base'
     AND outBase.id = cr.output_id

    JOIN crafting_recipe_ingredients cri
      ON cri.recipe_id = cr.id

    JOIN items ing
      ON ing.id = cri.item_id

    LEFT JOIN (
      SELECT item_id, SUM(quantity) AS quantity
      FROM inventory
      WHERE player_id = ?
        AND equipped = 0
      GROUP BY item_id
    ) inv ON inv.item_id = ing.id

    WHERE cr.profession_key = ?
      AND cr.is_active = 1
      AND (cr.material_id IS NOT NULL OR LOWER(cr.profession_key) IN ('carpentry', 'alchemy'))

    ORDER BY cr.display_order ASC, cr.id ASC, cri.id ASC
    `,
    [pid, pid, pid, pid, profession]
  );

  if (!rows.length) return res.redirect("/workshop");

  const recipes = new Map<number, any>();

  for (const row of rows) {
    const id = Number(row.recipeId);

    if (!recipes.has(id)) {
      recipes.set(id, {
        recipeId: id,
        blueprintRequired: !!row.blueprint_required,
        learnedBlueprint: !!row.learnedBlueprint || !!row.is_starter_blueprint,
        familiarity: Number(row.familiarity || 0),
        blueprintScrolls: Number(row.blueprintScrolls || 0),
        materialName: String(row.materialName || ""),
        equipmentName: String(row.equipment_name || ""),
        stationName: row.station_name,
        outputType: row.output_type,
        outputId: Number(row.output_id),
        outputName: row.materialName && row.equipment_name
          ? `${row.materialName} ${row.equipment_name}` : row.outputName,
        outputIcon: row.outputIcon,
        outputDescription: row.outputDescription || "",
        outputQty: Number(row.output_qty || 1),
        goldCost: Number(row.gold_cost || 0),
        professionExp: Number(row.profession_exp || 0),
        craftTimeMs: Number(row.craft_time_ms || 1600),
        requiredLevel: Number(row.required_level || 1),
        qualityDifficulty: Number(row.quality_difficulty || 0),
        professionLevel: Number(row.professionLevel || 1),
        slot: row.outputSlot || null,
        itemType: row.outputItemType || null,
        armorWeight: row.outputArmorWeight || null,
        weaponClass: row.outputWeaponClass || null,
        baseAttack: Number(row.outputBaseAttack || 0),
        baseDefense: Number(row.outputBaseDefense || 0),
        ingredients: []
      });
    }

    recipes.get(id).ingredients.push({
      itemId: Number(row.ingredientItemId),
      name: row.ingredientName,
      needed: Number(row.ingredientQty || 1),
      owned: Number(row.ownedQty || 0)
    });
  }

  // Grade is a property of an inventory stack, not an item ID.
  const [gradeInventoryRows]: any = await db.query(`
    SELECT item_id AS baseId, material_quality AS quality, SUM(quantity) AS owned
    FROM inventory WHERE player_id=? AND equipped=0 AND player_item_id IS NULL
    GROUP BY item_id,material_quality`, [pid]);
  const gradeCounts = new Map<string,number>();
  for (const r of gradeInventoryRows) gradeCounts.set(`${Number(r.baseId)}:${Number(r.quality)}`, Number(r.owned));
  const gradedBases = await gradedBaseIds(db, [...new Set(Array.from(recipes.values()).flatMap((r:any)=>r.ingredients.map((i:any)=>i.itemId)))]);
  for (const r of recipes.values()) for (const ing of r.ingredients) {
    ing.isGraded = gradedBases.has(ing.itemId);
    ing.ownedByGrade = ing.isGraded ? Object.fromEntries(MATERIAL_GRADES.map((g,i)=>[g,gradeCounts.get(`${ing.itemId}:${i}`)||0])) : null;
  }

  const recipeList = Array.from(recipes.values()).map((r: any) => {
    const hasMaterials = r.ingredients.every((i: any) => (i.isGraded ? Object.values(i.ownedByGrade).reduce((a:any,b:any)=>Number(a)+Number(b),0) : i.owned) >= i.needed);
    const unlocked = r.professionLevel >= r.requiredLevel && (!r.blueprintRequired || r.learnedBlueprint);
    const canAffordGold = Number(player.gold || 0) >= r.goldCost;

    return {
      ...r,
      unlocked,
      hasMaterials,
      canAffordGold,
      canCraft: unlocked && hasMaterials && canAffordGold
    };
  });

  const stationName = recipeList[0].stationName;
  const professionLevel = Number(recipeList[0].professionLevel || 1);
  const unlockedCount = recipeList.filter((r: any) => r.unlocked).length;
  const craftableCount = recipeList.filter((r: any) => r.canCraft).length;
  const lockedCount = recipeList.length - unlockedCount;

  const catalystData = await getAvailableCraftingCatalysts({
    conn: db,
    playerId: pid,
    professionKey: profession,
    professionLevel
  });

  // Existing hunt components become real optional crafting reagents.
  const [partRows]: any = await db.query(`
    SELECT c.item_id AS itemId, i.name, c.stat_key AS statKey,
           c.bonus_value AS bonusValue, c.quality_bonus AS qualityBonus,
           c.min_familiarity AS minFamiliarity,
           COALESCE(SUM(inv.quantity),0) AS ownedQty
    FROM crafting_monster_components c
    JOIN items i ON i.id=c.item_id
    LEFT JOIN inventory inv ON inv.player_id=? AND inv.item_id=c.item_id AND inv.equipped=0
    WHERE c.is_active=1
    GROUP BY c.item_id,i.name,c.stat_key,c.bonus_value,c.quality_bonus,c.min_familiarity
    ORDER BY i.name`, [pid]);
  const [qualityTiers]: any = await db.query(`SELECT quality_key,required_level,base_weight,requires_specialization FROM crafting_quality_tiers WHERE is_active=1 ORDER BY display_order,id`);
  const forecastByRecipe: Record<number,any> = {};
  for (const r of recipeList) {
    forecastByRecipe[r.recipeId] = calculateCraftingQualityPool(qualityTiers, {
      professionLevel:r.professionLevel,isSpecialized:false,recipeRequiredLevel:r.requiredLevel,
      qualityDifficulty:r.qualityDifficulty,familiarity:r.familiarity
    });
  }
  const sortedRecipes = [...recipeList].sort((a: any, b: any) => {
    if (a.unlocked !== b.unlocked) return a.unlocked ? -1 : 1;
    if (a.canCraft !== b.canCraft) return a.canCraft ? -1 : 1;
    if (a.requiredLevel !== b.requiredLevel) return a.requiredLevel - b.requiredLevel;
    return a.recipeId - b.recipeId;
  });

  const recipeRows = sortedRecipes.map((r: any) => {
    const state = !r.unlocked ? "locked" : r.canCraft ? "ready" : "missing";
    const stateLabel = !r.unlocked
      ? (r.blueprintRequired && !r.learnedBlueprint ? "Blueprint Needed" : `Lv ${r.requiredLevel}`)
      : r.canCraft
        ? "Ready"
        : "Missing";

    return `
      <button
        class="craft-recipe-row ${r.unlocked ? "" : "is-locked"}"
        type="button"
        data-recipe-id="${r.recipeId}"
        data-state="${state}"
        ${r.unlocked ? "" : 'data-locked="true" hidden'}
      >
        <span class="craft-recipe-icon">
          <img src="${esc(r.outputIcon || "/icons/items/default.png")}" alt="" onerror="this.style.display='none'">
        </span>

        <span class="craft-recipe-copy">
          <strong>${esc(r.outputName)}</strong>
          <small>Profession Lv ${r.requiredLevel}</small>
        </span>

        <span class="craft-recipe-state ${state}">${esc(stateLabel)}</span>
      </button>
    `;
  }).join("");

  const stationIcons: Record<string, string> = {
    smithing: "🔥",
    carpentry: "🪚",
    alchemy: "🧪"
  };

  const icon = stationIcons[profession] || "⚒️";

  const stationSounds: Record<string, { work: string; done: string }> = {
    smithing: {
      work: "/sounds/crafting/smelting.ogg",
      done: "/sounds/crafting/smelting-done.ogg"
    },
    carpentry: {
      work: "/sounds/crafting/milling.ogg",
      done: "/sounds/crafting/milling-done.ogg"
    },
    alchemy: {
      work: "/sounds/crafting/distilling.ogg",
      done: "/sounds/crafting/distilling-done.ogg"
    }
  };

  const sounds = stationSounds[profession] ?? stationSounds.smithing;

  res.send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <link href="https://fonts.googleapis.com/css2?family=Cinzel:wght@600;700;800&display=swap" rel="stylesheet">
  <title>Guildforge | ${esc(stationName)}</title>
  <link rel="stylesheet" href="/statpanel.css">
  <link rel="stylesheet" href="/workshop.css">
  <link rel="stylesheet" href="/crafting.css">
  
  <link rel="stylesheet" href="/ui/toast.css">
  <script defer src="/statpanel.js"></script>
  <script src="/audioManager.js"></script>
</head>

<body>
  <div id="statpanel-root"></div>

  <main class="workshop-page">
    <section class="workshop-shell frame-host">
      <span class="frame-border main" aria-hidden="true"></span>

      <header class="workshop-hero">
        <div class="hero-title">
          <div class="hero-icon">${icon}</div>
          <div>
            <h1>${esc(stationName)}</h1>
            <p>${esc(profession)} Lv ${professionLevel} • Select a recipe to review materials and craft.</p>
          </div>
        </div>

        <div class="hero-actions">
          <span class="pill">Level: <strong>${professionLevel}</strong></span>
          <span class="pill">Gold: <strong id="craftGold">${Number(player.gold || 0)}g</strong></span>
          <a class="btn danger" href="/workshop">Back to Workshop</a>
        </div>

        <span class="hero-divider-center" aria-hidden="true"></span>
      </header>

      <div class="station-tabs">
        <a class="station-tab" href="/workshop/refining/${esc(profession)}">🔥 Refining</a>
        <a class="station-tab active" href="/workshop/crafting/${esc(profession)}">⚒️ Crafting</a>
      </div>

      <div class="crafting-layout">
        <section class="card crafting-list-card frame-host">
          <span class="frame-border panel" aria-hidden="true"></span>

          <div class="cardHeader">
            <div class="cardTitle">
              <h2>Recipes</h2>
              <p><span id="visibleRecipeCount">${unlockedCount}</span> unlocked • ${craftableCount} ready</p>
            </div>

            <button
              id="toggleLockedRecipes"
              class="craft-lock-toggle"
              type="button"
              aria-pressed="false"
              ${lockedCount ? "" : "hidden"}
            >
              Show Locked (${lockedCount})
            </button>
          </div>

          <div class="cardBody crafting-list-body">
            <div class="craft-recipe-list" id="craftRecipeList">
              ${recipeRows || `<div class="empty">No recipes are available.</div>`}
            </div>
          </div>
        </section>

        <aside class="card crafting-detail-card frame-host">
          <span class="frame-border panel" aria-hidden="true"></span>

          <div class="cardHeader compact">
            <div class="cardTitle">
              <h2>Recipe Details</h2>
              <p id="detailAvailability">Select a recipe.</p>
            </div>
          </div>

          <div class="cardBody">
            <div class="craft-detail-hero">
              <div class="craft-detail-icon">
                <img id="detailIcon" src="/icons/items/default.png" alt="">
              </div>

              <div class="craft-detail-heading">
                <span id="detailKicker" class="craft-detail-kicker">Recipe</span>
                <h2 id="detailName">Select a Recipe</h2>
                <p id="detailDescription">Choose a recipe from the list to review its requirements.</p>
              </div>
            </div>

            <div class="gf-recipe-quickline" id="detailStats" aria-label="Recipe specifications"></div>

            <div class="gf2-workbench-grid">
              <div class="gf2-workbench-main">
            <section class="craft-material-panel">
              <div class="craft-section-heading">
                <h3>Materials</h3>
                <span id="detailCost"></span>
              </div>
              <div class="gf2-field gf-material-intro" id="materialGradeControl">
                <span>Mix any material quality. Your choices update the forecast.</span>
              </div>
              <div id="detailIngredients" class="craft-material-list"></div>
            </section>

            <section class="gf2-panel" id="gf2Customize">
              <div class="craft-section-heading"><div><h3>Customize Your Build</h3><p>Optional components change the final equipment.</p></div></div>
              <div class="gf2-custom-fields"><div class="gf2-field"><label for="gf2Part">Monster component</label>
              <select id="gf2Part" class="craft-catalyst-select"><option value="">No monster component</option></select>
              <p class="gf2-hint" id="gf2PartHint">Choose a component you own.</p>
              </div><div class="gf2-field"><label for="gf2Focus">Stat focus</label>
              <select id="gf2Focus" class="craft-catalyst-select">
                <option value="">Natural affix roll (free)</option>
                <option value="attack">Attack (+5g)</option>
                <option value="crit">Crit (+5g)</option>
                <option value="agility">Agility (+5g)</option>
                <option value="vitality">Vitality (+5g)</option>
                <option value="intellect">Intellect (+5g)</option>
              </select>
              <p class="gf2-hint">Replaces one existing affix (+5g); Base items have none.</p></div></div>
            </section>
            <section id="craftCatalystPanel" class="craft-catalyst-panel" hidden>
              <div class="craft-section-heading">
                <div>
                  <h3>Optional Catalyst</h3>
                  <p>Consume one catalyst to influence this equipment craft.</p>
                </div>
                <span id="catalystHint">Optional</span>
              </div>

              <div class="craft-catalyst-control">
                <select id="craftCatalystSelect" class="craft-catalyst-select">
                  <option value="">No Catalyst</option>
                </select>
                <div id="craftCatalystDescription" class="craft-catalyst-description">
                  Craft normally without consuming a catalyst.
                </div>
              </div>
            </section>

              </div>
              <div class="gf2-workbench-forecast">
            <section class="gf2-panel gf2-forecast">
              <div class="craft-section-heading"><div><h3>Crafting Forecast</h3><p>Server-calculated probabilities, not guaranteed outcomes.</p></div></div>
              <div class="gf2-levels" id="gf2Levels"></div>
              <div id="gf2Odds"></div>
              <details class="gf2-math-details"><summary>How are these odds calculated?</summary><p class="gf2-hint" id="gf2Math"></p></details>
            </section>

              </div>
            </div>
            <div class="craft-detail-footer">
              <div class="craft-detail-reward">
                <span>Crafting XP</span>
                <strong id="detailXp">+0 XP</strong>
              </div>

              <button id="detailLearnButton" class="btn craft-main-button" type="button" hidden>Learn Blueprint</button>
              <button id="detailCraftButton" class="btn primary craft-main-button" type="button" disabled>
                Select Recipe
              </button>
            </div>
          </div>
        </aside>
      </div>
    </section>
  </main>

  <div id="craftingModal" class="gathering-modal hidden">
    <div class="gathering-modal__card">
      <div class="gathering-modal__icon">${icon}</div>
      <div class="gathering-modal__title">Crafting...</div>
      <div class="gathering-modal__sub">Working materials</div>
      <div class="gathering-progress">
        <div id="craftingProgressFill" class="gathering-progress__fill"></div>
      </div>
    </div>
  </div>

  <script src="/ui/toast.js"></script>

  <script>
    const recipeData = ${safeJson(sortedRecipes)};
    const catalystData = ${safeJson(catalystData)};
    const monsterPartData = ${safeJson(partRows)};
    const qualityTiers = ${safeJson(qualityTiers)};

    const gradeControl = document.getElementById("materialGradeControl");
    const materialSelections = new Map();
    function gradeOwned(ingredient) {
      return ingredient.isGraded ? Object.values(ingredient.ownedByGrade||{}).reduce((a,b)=>a+Number(b),0) : Number(ingredient.owned||0);
    }
    function selectedCounts(ingredient) {
      if (!ingredient.isGraded) return [0,Number(ingredient.needed),0];
      const key=String(ingredient.itemId);
      if (!materialSelections.has(key)) {
        let left=Number(ingredient.needed);
        const counts=[0,0,0];
        // Prefer standard, then blemished, then pristine; user can customize.
        for (const i of [1,0,2]) { const available=Number(ingredient.ownedByGrade?.[['blemished','standard','pristine'][i]]||0); counts[i]=Math.min(left,available);left-=counts[i]; }
        materialSelections.set(key,counts);
      }
      return materialSelections.get(key);
    }
    function selectionValid(i) {
      if (!i.isGraded) return gradeOwned(i)>=Number(i.needed);
      const counts=selectedCounts(i);
      return counts.reduce((a,b)=>a+b,0)===Number(i.needed) && counts.every((n,q)=>n>=0 && n<=Number(i.ownedByGrade[['blemished','standard','pristine'][q]]||0));
    }
    function materialBonus(recipe) {
      let numerator=0,denominator=0;
      for(const i of recipe.ingredients) if(i.isGraded){const c=selectedCounts(i);numerator+=20*(c[2]-c[0]);denominator+=Number(i.needed);}
      return denominator?numerator/denominator:0;
    }
    function materialSelectionPayload(recipe) {
      return Object.fromEntries(recipe.ingredients.filter(i=>i.isGraded).map(i=>[String(i.itemId),selectedCounts(i)]));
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

    function refreshIngredientSelection(recipe) {
      detailIngredients.innerHTML=recipe.ingredients.map(i=>{
        if(!i.isGraded) return '<div class="craft-material-row '+(selectionValid(i)?'has-material':'missing-material')+'"><span>'+escapeHtml(i.name)+'</span><strong>'+gradeOwned(i)+'/'+i.needed+'</strong></div>';
        const counts=selectedCounts(i);
        return gfQualityCard(i.itemId,i.name,Number(i.needed),counts,['blemished','standard','pristine'].map(g=>Number(i.ownedByGrade[g]||0)),escapeHtml);
      }).join('');
    }
    document.getElementById('detailIngredients').addEventListener('click',e=>{
      const btn=e.target.closest('button[data-step],button[data-autofill]');if(!btn)return;
      const r=getRecipe(selectedRecipeId);if(!r)return;
      const id=Number(btn.dataset.material||btn.dataset.autofill);
      const ing=r.ingredients.find(x=>x.itemId===id);if(!ing||!ing.isGraded)return;
      const owned=['blemished','standard','pristine'].map(g=>Number(ing.ownedByGrade[g]||0));
      let counts=[...selectedCounts(ing)];
      if(btn.hasAttribute('data-autofill')){let left=Number(ing.needed);counts=[0,0,0];for(const q of [1,0,2]){counts[q]=Math.min(left,owned[q]);left-=counts[q];}}
      else{const q=Number(btn.dataset.quality),step=Number(btn.dataset.step);if(step>0&&counts.reduce((a,b)=>a+b,0)>=Number(ing.needed))return;counts[q]=Math.max(0,Math.min(owned[q],counts[q]+step));}
      materialSelections.set(String(id),counts);refreshRecipeRows();
    });
    document.getElementById('detailIngredients').addEventListener('change',e=>{
      const el=e.target.closest('[data-material][data-quality]'); if(!el)return;
      const i=Number(el.dataset.material),q=Number(el.dataset.quality);
      const r=getRecipe(selectedRecipeId);if(!r)return;
      const ing=r.ingredients.find(x=>x.itemId===i);if(!ing)return;
      const raw=Number(el.value); const counts=[...selectedCounts(ing)];
      counts[q]=Number.isSafeInteger(raw)&&raw>=0?raw:-1;
      materialSelections.set(String(i),counts);
      refreshComputedState(r); refreshRecipeRows(); updateBuildPreview(r);
      detailCraftButton.disabled=!r.canCraft;
    });

    const craftingWorkSfxKey = "crafting_${esc(profession)}_work";
    const craftingDoneSfxKey = "crafting_${esc(profession)}_done";

    if (window.GFAudio) {
      window.GFAudio.registerTrack("sfx", craftingWorkSfxKey, "${sounds.work}");
      window.GFAudio.registerTrack("sfx", craftingDoneSfxKey, "${sounds.done}");
    }

    let currentGold = ${Number(player.gold || 0)};
    let selectedRecipeId = null;
    let showLockedRecipes = true;

    const listEl = document.getElementById("craftRecipeList");
    const detailLearnButton = document.getElementById("detailLearnButton");
    const detailIcon = document.getElementById("detailIcon");
    const detailName = document.getElementById("detailName");
    const detailDescription = document.getElementById("detailDescription");
    const detailKicker = document.getElementById("detailKicker");
    const detailStats = document.getElementById("detailStats");
    const detailIngredients = document.getElementById("detailIngredients");
    const detailCost = document.getElementById("detailCost");
    const detailXp = document.getElementById("detailXp");
    const detailAvailability = document.getElementById("detailAvailability");
    const detailCraftButton = document.getElementById("detailCraftButton");
    const lockedToggle = document.getElementById("toggleLockedRecipes");
    const catalystPanel = document.getElementById("craftCatalystPanel");
    const catalystSelect = document.getElementById("craftCatalystSelect");
    const catalystDescription = document.getElementById("craftCatalystDescription");
    const catalystHint = document.getElementById("catalystHint");

    function escapeHtml(value) {
      return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
    }

    function getRecipe(recipeId) {
      return recipeData.find(r => Number(r.recipeId) === Number(recipeId));
    }

    function refreshComputedState(recipe) {
      recipe.unlocked = Number(recipe.professionLevel) >= Number(recipe.requiredLevel) && (!recipe.blueprintRequired || recipe.learnedBlueprint);
      recipe.hasMaterials = recipe.ingredients.every(i => selectionValid(i));
      recipe.canAffordGold = currentGold >= Number(recipe.goldCost || 0);
      recipe.canCraft = recipe.unlocked && recipe.hasMaterials && recipe.canAffordGold;
    }

    function getRecipeState(recipe) {
      if (!recipe.unlocked) return "locked";
      if (recipe.canCraft) return "ready";
      return "missing";
    }

    function renderStats(recipe) {
      const chips = [];
      const chip = (label, value) => '<span class="gf-recipe-chip"><span>' + escapeHtml(label) + '</span><strong>' + escapeHtml(value) + '</strong></span>';
      // Only show the level requirement when it is actually blocking this recipe.
      if (Number(recipe.professionLevel) < Number(recipe.requiredLevel)) {
        chips.push(chip('Requires', 'Lv ' + recipe.requiredLevel));
      }
      if (recipe.outputType === 'item_base') {
        const category = [recipe.weaponClass, recipe.armorWeight, recipe.slot]
          .filter(Boolean).map(x => String(x).replace(/_/g, ' '));
        if (category.length) chips.push(chip('Type', category.join(' · ')));
        if (Number(recipe.baseAttack) > 0) chips.push(chip('ATK', recipe.baseAttack));
        if (Number(recipe.baseDefense) > 0) chips.push(chip('DEF', recipe.baseDefense));
      }
      if (recipe.blueprintRequired && recipe.learnedBlueprint) {
        const expertise = Math.max(0, Math.min(100, Number(recipe.familiarity) || 0));
        chips.push('<div class="gf-expertise" title="Recipe expertise increases as you craft this recipe"><div class="gf-expertise-label"><span>Expertise</span><strong>' + expertise + '%</strong></div><div class="gf-expertise-track" role="progressbar" aria-label="Recipe expertise" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + expertise + '"><span style="width:' + expertise + '%"></span></div></div>');
      }
      return chips.join('');
    }

    function getCatalyst(itemId) {
      return catalystData.find(c => Number(c.itemId) === Number(itemId));
    }

    function catalystEffectText(catalyst) {
      if (!catalyst) return "Craft normally without consuming a catalyst.";

      if (String(catalyst.effectKey) === "quality_weight_bonus") {
        return "+" + Number(catalyst.effectValue || 0) +
          "% weight to all unlocked non-Base crafting quality tiers.";
      }

      return catalyst.description || "Applies a special crafting effect.";
    }

    function refreshCatalystOptions(recipe) {
      if (!catalystPanel || !catalystSelect) return;

      const supportsCatalyst = recipe && recipe.outputType === "item_base";
      catalystPanel.hidden = !supportsCatalyst;

      if (!supportsCatalyst) {
        catalystSelect.value = "";
        return;
      }

      const previousValue = catalystSelect.value;
      catalystSelect.innerHTML = '<option value="">No Catalyst</option>';

      for (const catalyst of catalystData) {
        const option = document.createElement("option");
        option.value = String(catalyst.itemId);
        option.disabled = Number(catalyst.ownedQty || 0) <= 0;
        option.textContent = catalyst.name +
          " (Owned: " + Number(catalyst.ownedQty || 0) + ")" +
          (option.disabled ? " — None Available" : "");
        catalystSelect.appendChild(option);
      }

      const stillValid = previousValue &&
        catalystData.some(c =>
          String(c.itemId) === previousValue && Number(c.ownedQty || 0) > 0
        );

      catalystSelect.value = stillValid ? previousValue : "";
      refreshCatalystDescription();
    }

    function refreshCatalystDescription() {
      if (!catalystSelect || !catalystDescription) return;

      const catalyst = catalystSelect.value
        ? getCatalyst(Number(catalystSelect.value))
        : null;

      catalystDescription.textContent = catalystEffectText(catalyst);

      if (catalystHint) {
        catalystHint.textContent = catalyst
          ? "Uses 1× " + catalyst.name
          : "Optional";
      }
    }

    catalystSelect?.addEventListener("change", refreshCatalystDescription);

    const partSelect = document.getElementById("gf2Part");
    const focusSelect = document.getElementById("gf2Focus");
    const partHint = document.getElementById("gf2PartHint");
    const oddsEl = document.getElementById("gf2Odds");
    const levelsEl = document.getElementById("gf2Levels");
    const mathEl = document.getElementById("gf2Math");
    function updateBuildPreview(recipe) {
      if (!recipe) return;
      const oldPart = partSelect.value;
      partSelect.innerHTML = '<option value="">No monster component</option>';
      monsterPartData.forEach(part => {
        const option=document.createElement("option");
        option.value=String(part.itemId);
        option.disabled=Number(part.ownedQty)<1 || Number(recipe.familiarity)<Number(part.minFamiliarity);
        option.textContent=part.name+" ("+part.ownedQty+" owned, familiarity "+part.minFamiliarity+"+)";
        partSelect.appendChild(option);
      });
      partSelect.value=[...partSelect.options].some(o=>o.value===oldPart&&!o.disabled)?oldPart:"";
      const part=monsterPartData.find(p=>String(p.itemId)===partSelect.value);
      partHint.textContent=part ? "Consumes 1× "+part.name+"; +"+part.bonusValue+" "+part.statKey+" on eligible equipment; +"+part.qualityBonus+"% to non-Base quality weights." : "No component selected. Hunt components must be in your inventory.";
      const level=Number(recipe.professionLevel);
      levelsEl.textContent="Item level: "+Math.max(1,level-2)+"–"+Math.min(60,level+2)+" (mastery "+level+", roll ±2)";
      const skill=Math.max(.35,Math.min(2,1+(level-(Number(recipe.requiredLevel)+Number(recipe.qualityDifficulty)))*.03));
      const raw=qualityTiers.filter(t=>level>=Number(t.required_level)&&!Number(t.requires_specialization)).map(t=>{
        const name=String(t.quality_key);
        const familiar=1+Math.min(100,Number(recipe.familiarity))/200;
        const mult=name==="base"?1:skill*familiar*(part?1+Number(part.qualityBonus)/100:1)*Math.max(0,1+(recipe.ingredients.some(i=>i.isGraded)?materialBonus(recipe):0)/100);
        return {name,weight:Number(t.base_weight)*mult};
      });
      const total=raw.reduce((n,r)=>n+r.weight,0);
      oddsEl.innerHTML=raw.map(t=>{
        const pct=total>0?100*t.weight/total:0;
        return '<div class="gf2-odd"><span>'+escapeHtml(t.name.charAt(0).toUpperCase()+t.name.slice(1))+'</span><div class="gf2-track"><div style="width:'+pct.toFixed(3)+'%"></div></div><strong>'+pct.toFixed(1)+'%</strong></div>';
      }).join("");
      mathEl.textContent="Quality weights = tier base weight × skill ("+skill.toFixed(2)+") × expertise ("+(1+Math.min(100,Number(recipe.familiarity))/200).toFixed(2)+") × component modifier × material grade modifier. Base weight is unchanged. Chance = tier weight ÷ total weight. Focus costs 5g; component consumes 1 item.";
      const focusCost=focusSelect.value?5:0;
      if (recipe.unlocked && recipe.hasMaterials && currentGold<Number(recipe.goldCost)+focusCost) {
        detailCraftButton.disabled=true;detailCraftButton.textContent="Need "+(Number(recipe.goldCost)+focusCost)+"g";
      }
      if (part && Number(part.ownedQty)<1) {detailCraftButton.disabled=true;detailCraftButton.textContent="Missing Component";}
    }
    partSelect.addEventListener("change",()=>selectRecipe(selectedRecipeId));
    focusSelect.addEventListener("change",()=>selectRecipe(selectedRecipeId));

    function selectRecipe(recipeId) {
      const recipe = getRecipe(recipeId);
      if (!recipe) return;

      selectedRecipeId = Number(recipe.recipeId);
      refreshComputedState(recipe);

      document.querySelectorAll(".craft-recipe-row").forEach(row => {
        row.classList.toggle(
          "is-selected",
          Number(row.dataset.recipeId) === selectedRecipeId
        );
      });

      if (detailLearnButton) {
        detailLearnButton.hidden = !recipe.blueprintRequired || recipe.learnedBlueprint || recipe.blueprintScrolls < 1;
        detailLearnButton.dataset.recipeId = String(recipe.recipeId);
      }
      detailIcon.src = recipe.outputIcon || "/icons/items/default.png";
      detailName.textContent = recipe.outputName || "Recipe";
      detailDescription.textContent =
        recipe.outputDescription || "Craft this item from refined materials.";
      detailKicker.textContent =
        recipe.outputType === "item_base" ? "Equipment Recipe" : "Crafting Recipe";
      gradeControl.hidden = !recipe.ingredients.some(i => i.isGraded);
      detailStats.innerHTML = renderStats(recipe);
      detailStats.hidden = !detailStats.innerHTML.trim();
      refreshCatalystOptions(recipe);

      refreshIngredientSelection(recipe);

      detailCost.textContent = Number(recipe.goldCost || 0) > 0
        ? Number(recipe.goldCost) + "g"
        : "No gold cost";

      detailXp.textContent = "+" + Number(recipe.professionExp || 0) + " XP";

      if (!recipe.unlocked) {
        detailAvailability.textContent =
          "Locked • Requires profession level " + recipe.requiredLevel;
        detailCraftButton.disabled = true;
        detailCraftButton.textContent = "Locked";
      } else if (!recipe.hasMaterials) {
        detailAvailability.textContent = "Unlocked • Missing materials";
        detailCraftButton.disabled = true;
        detailCraftButton.textContent = "Missing Materials";
      } else if (!recipe.canAffordGold) {
        detailAvailability.textContent = "Unlocked • Not enough gold";
        detailCraftButton.disabled = true;
        detailCraftButton.textContent = "Need " + recipe.goldCost + "g";
      } else {
        detailAvailability.textContent = "Ready to craft";
        detailCraftButton.disabled = false;
        detailCraftButton.textContent = "Craft " + recipe.outputName;
      }

      detailCraftButton.dataset.recipeId = String(recipe.recipeId);
      updateBuildPreview(recipe);
    }

    function refreshRecipeRows() {
      let visible = 0;

      recipeData.forEach(recipe => {
        refreshComputedState(recipe);

        const row = document.querySelector(
          '.craft-recipe-row[data-recipe-id="' + recipe.recipeId + '"]'
        );

        if (!row) return;

        const locked = !recipe.unlocked;
        row.hidden = locked && !showLockedRecipes;

        if (!row.hidden) visible++;

        const state = getRecipeState(recipe);
        row.dataset.state = state;
        row.classList.toggle("is-locked", locked);

        const stateEl = row.querySelector(".craft-recipe-state");
        if (stateEl) {
          stateEl.className = "craft-recipe-state " + state;
          stateEl.textContent = locked
            ? (recipe.blueprintRequired && !recipe.learnedBlueprint ? "Blueprint Needed" : "Lv " + recipe.requiredLevel)
            : recipe.canCraft
              ? "Ready"
              : "Missing";
        }
      });

      const visibleCount = document.getElementById("visibleRecipeCount");
      if (visibleCount) visibleCount.textContent = String(visible);

      if (selectedRecipeId) selectRecipe(selectedRecipeId);
    }

    listEl?.addEventListener("click", event => {
      const row = event.target.closest(".craft-recipe-row");
      if (!row) return;
      selectRecipe(Number(row.dataset.recipeId));
    });

    lockedToggle?.addEventListener("click", () => {
      showLockedRecipes = !showLockedRecipes;
      lockedToggle.setAttribute("aria-pressed", showLockedRecipes ? "true" : "false");
      lockedToggle.textContent = showLockedRecipes
        ? "Hide Locked"
        : "Show Locked (${lockedCount})";
      refreshRecipeRows();
    });

    detailLearnButton?.addEventListener("click", async () => {
      const recipeId = Number(detailLearnButton.dataset.recipeId);
      detailLearnButton.disabled = true;
      try {
        const response = await fetch("/workshop/learn-blueprint/" + recipeId, {method:"POST", credentials:"include"});
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.error === "profession_level_too_low"
          ? "Requires Smithing level " + result.requiredLevel + " to learn."
          : (result.error || "Unable to learn blueprint"));
        const recipe = getRecipe(recipeId);
        recipe.learnedBlueprint = true;
        recipe.blueprintScrolls = Math.max(0, recipe.blueprintScrolls - 1);
        GFToast.show("Blueprint Learned", recipe.outputName + " is now permanently unlocked.", {type:"success"});
        refreshRecipeRows();
      } catch (error) {
        GFToast.show("Blueprint Learning Failed", String(error.message || error), {type:"error"});
      } finally { detailLearnButton.disabled = false; }
    });

    detailCraftButton?.addEventListener("click", () => {
      const recipeId = Number(detailCraftButton.dataset.recipeId);
      if (Number.isFinite(recipeId)) startCrafting(recipeId);
    });

    async function startCrafting(recipeId) {
      const recipe = getRecipe(recipeId);
      if (!recipe) return;

      refreshComputedState(recipe);
      if (!recipe.canCraft) {
        selectRecipe(recipeId);
        return;
      }

      const modal = document.getElementById("craftingModal");
      const fill = document.getElementById("craftingProgressFill");
      let workSoundHandle = null;
      const durationMs = Number(recipe.craftTimeMs || 1600);

      detailCraftButton.disabled = true;
      detailCraftButton.textContent = "Crafting...";

      if (modal && fill) {
        modal.classList.remove("hidden");
        fill.style.transition = "none";
        fill.style.width = "0%";

        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            fill.style.transition = "width " + durationMs + "ms linear";
            fill.style.width = "100%";
          });
        });
      }

      if (window.GFAudio?.playLoopingSfx) {
        workSoundHandle = await window.GFAudio.playLoopingSfx(
          craftingWorkSfxKey,
          { volume: 0.6 }
        );
      }

      await new Promise(resolve => setTimeout(resolve, durationMs));

      // The visible crafting action is finished now. Stop the looping work
      // sound before waiting on the server-side craft request.
      if (workSoundHandle?.stop) {
        workSoundHandle.stop();
        workSoundHandle = null;
      }

      try {
        const catalystItemId =
          recipe.outputType === "item_base" && catalystSelect?.value
            ? Number(catalystSelect.value)
            : null;

        const response = await fetch("/workshop/craft/" + recipeId, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ catalystItemId, monsterPartItemId: Number(partSelect.value||0), statFocus: focusSelect.value||null, materialSelection: materialSelectionPayload(recipe) })
        });

        const data = await response.json();

        if (workSoundHandle?.stop) {
          workSoundHandle.stop();
          workSoundHandle = null;
        }

        if (modal) modal.classList.add("hidden");

        if (!response.ok || !data.success) {
          const errorMessages = {
            inventory_full: "Your inventory is full.",
            missing_materials: "You are missing required materials.",
            not_enough_gold: "You do not have enough gold.",
            recipe_not_found: "That recipe no longer exists.",
            blueprint_not_learned: "You must discover and learn this blueprint first.",
            profession_level_too_low: "Your profession level is too low.",
            profession_not_found: "Profession not found.",
            invalid_catalyst: "That catalyst cannot be used for this craft.",
            missing_catalyst: "You no longer have that catalyst.",
            catalyst_not_supported: "Catalysts can only be used on equipment crafts.",
            invalid_monster_component: "That monster component is not available for this blueprint.",
            missing_monster_component: "You no longer have that monster component.",
            invalid_stat_focus: "That stat focus is not available for this equipment."
          };

          GFToast.show(
            "Crafting Failed",
            errorMessages[data.error] || "Unable to craft item.",
            { type: "error", durationMs: 2600 }
          );

          selectRecipe(recipeId);
          return;
        }

        window.GFAudio?.playSfx(
          craftingDoneSfxKey,
          { volume: 0.7 }
        ).catch(() => {});

        const qualityLabel = data.craftingQuality?.quality
          ? String(data.craftingQuality.quality)
              .replace(/_/g, " ")
              .replace(/\b\w/g, c => c.toUpperCase())
          : null;

        const catalystSuffix = data.catalyst?.name
          ? " Catalyst: " + data.catalyst.name + "."
          : "";

        GFToast.show(
          qualityLabel ? qualityLabel + " Craft!" : "Crafting Complete",
          qualityLabel
            ? "Created " + data.craftedName + ". +" + data.professionExp + " XP." + catalystSuffix
            : "Created " + data.outputQty + "× " + data.outputName + ". +" + data.professionExp + " XP." + catalystSuffix,
          { type: "success", durationMs: qualityLabel ? 3200 : 2600 }
        );

        if (Number(recipe.goldCost || 0) > 0) {
          currentGold = Math.max(0, currentGold - Number(recipe.goldCost || 0));
          const goldEl = document.getElementById("craftGold");
          if (goldEl) goldEl.textContent = currentGold + "g";
        }

        if (Array.isArray(data.ingredients)) {
          for (const updated of data.ingredients) {
            recipeData.forEach(candidate => {
              candidate.ingredients.forEach(ingredient => {
                if (Number(ingredient.itemId) === Number(updated.itemId)) {
                  ingredient.owned = Number(updated.remainingQty || 0);
                }
              });
            });
          }
        }

        if (data.catalyst?.itemId) {
          const catalyst = getCatalyst(Number(data.catalyst.itemId));
          if (catalyst) {
            catalyst.ownedQty = Number(data.catalyst.remainingQty || 0);
          }
        }

        if (data.professionResult?.leveledUp) {
          window.GFAudio?.playSfx(
            "profession_level",
            { volume: 0.8 }
          ).catch(() => {});

          GFToast.show(
            data.professionResult.professionName + " Level Up!",
            "Reached level " + data.professionResult.newLevel + ".",
            { type: "success", durationMs: 3600 }
          );

          recipeData.forEach(candidate => {
            candidate.professionLevel = Number(data.professionResult.newLevel);
          });
        }

        if (data.monsterPart?.itemId) {
          const part=monsterPartData.find(p=>Number(p.itemId)===Number(data.monsterPart.itemId));
          if (part) part.ownedQty=Number(data.monsterPart.remainingQty);
          partSelect.value="";
        }
        if (typeof data.familiarity === "number") recipe.familiarity = data.familiarity;
        window.location.reload(); // Refresh every grade count and recipe readiness.
      } catch (error) {
        console.error("Crafting failed", error);

        if (workSoundHandle?.stop) {
          workSoundHandle.stop();
          workSoundHandle = null;
        }

        if (modal) modal.classList.add("hidden");

        GFToast.show("Crafting Failed", "Something went wrong.", {
          type: "error",
          durationMs: 2600
        });

        selectRecipe(recipeId);
      }
    }

    refreshRecipeRows();

    const firstVisibleRecipe = recipeData.find(r => r.unlocked) || recipeData[0];
    if (firstVisibleRecipe) selectRecipe(firstVisibleRecipe.recipeId);
  </script>
</body>
</html>`);
});

// Learn a tradable blueprint scroll. The item is consumed only when learning succeeds.
router.post("/learn-blueprint/:recipeId", requireLogin, async (req: any, res: any) => {
  const playerId = Number(req.session.playerId);
  const recipeId = Number(req.params.recipeId);
  if (!Number.isSafeInteger(recipeId) || recipeId <= 0) return res.status(400).json({error:"invalid_recipe"});
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[recipe]]: any = await conn.query(
      `SELECT cr.id, cr.blueprint_required, cr.blueprint_item_id, cr.required_level,
              cr.profession_key, pb.recipe_id AS known,
              COALESCE(pp.level,1) AS profession_level
       FROM crafting_recipes cr
       JOIN professions p ON LOWER(p.name)=LOWER(cr.profession_key)
       LEFT JOIN player_professions pp ON pp.player_id=? AND pp.profession_id=p.id
       LEFT JOIN player_crafting_blueprints pb ON pb.recipe_id=cr.id AND pb.player_id=?
       WHERE cr.id=? AND cr.is_active=1 AND (cr.material_id IS NOT NULL OR LOWER(cr.profession_key) IN ('carpentry', 'alchemy')) LIMIT 1`, [playerId,playerId, recipeId]);
    if (!recipe || !Number(recipe.blueprint_required)) {
      await conn.rollback(); return res.status(404).json({error:"blueprint_not_found"});
    }
    if (recipe.known) { await conn.rollback(); return res.status(409).json({error:"already_learned"}); }
    if (Number(recipe.profession_level) < Number(recipe.required_level)) { await conn.rollback(); return res.status(403).json({error:"profession_level_too_low",requiredLevel:Number(recipe.required_level)}); }
    if (!recipe.blueprint_item_id) { await conn.rollback(); return res.status(400).json({error:"blueprint_not_obtainable"}); }
    const consumed = await consumeItemStacks(conn, playerId, Number(recipe.blueprint_item_id), 1);
    if (!consumed) { await conn.rollback(); return res.status(400).json({error:"missing_blueprint_scroll"}); }
    await conn.query(`INSERT INTO player_crafting_blueprints (player_id,recipe_id,familiarity) VALUES (?,?,0)`, [playerId,recipeId]);
    await conn.commit();
    return res.json({success:true,recipeId});
  } catch (error:any) {
    await conn.rollback();
    if (error?.code === "ER_DUP_ENTRY") return res.status(409).json({error:"already_learned"});
    console.error("Blueprint learning failed", error);
    return res.status(500).json({error:"server_error"});
  } finally { conn.release(); }
});

router.post("/craft/:recipeId", requireLogin, async (req: any, res: any) => {
  const pid = req.session.playerId as number;
  const recipeId = Number(req.params.recipeId);
  const requestedCatalystItemId = Number(req.body?.catalystItemId || 0);
  const requestedMonsterPartId = Number(req.body?.monsterPartItemId || 0);
  const statFocus = String(req.body?.statFocus || "");
  const materialSelection = req.body?.materialSelection;
  if (!materialSelection || typeof materialSelection !== "object" || Array.isArray(materialSelection)) return res.status(400).json({error:"invalid_material_selection"});
  const allowedFocus = new Set(["", "attack", "crit", "agility", "vitality", "intellect"]);
  if (!allowedFocus.has(statFocus) || !Number.isSafeInteger(requestedMonsterPartId) || requestedMonsterPartId<0)
    return res.status(400).json({error:"invalid_stat_focus"});

  if (!Number.isFinite(recipeId)) {
    return res.status(400).json({ error: "invalid_recipe" });
  }

  const [[recipe]]: any = await db.query(
    `
    SELECT
      cr.*,
      mat.name AS materialName,
      COALESCE(outItem.name, outBase.name) AS outputName
    FROM crafting_recipes cr
    LEFT JOIN crafting_materials mat ON mat.id = cr.material_id
    LEFT JOIN items outItem
      ON cr.output_type = 'item'
     AND outItem.id = cr.output_id
    LEFT JOIN item_bases outBase
      ON cr.output_type = 'item_base'
     AND outBase.id = cr.output_id
    WHERE cr.id = ?
      AND cr.is_active = 1
      AND (cr.material_id IS NOT NULL OR LOWER(cr.profession_key) IN ('carpentry', 'alchemy'))
    LIMIT 1
    `,
    [recipeId]
  );

  if (!recipe) {
    return res.status(404).json({ error: "recipe_not_found" });
  }

const [ingredients]: any = await db.query(
  `
  SELECT item_id, quantity
  FROM crafting_recipe_ingredients
  WHERE recipe_id = ?
  `,
  [recipeId]
);

const space = await hasInventorySpace(pid, Number(recipe.output_qty || 1));

if (!space.hasSpace) {
  return res.status(400).json({ error: "inventory_full" });
}

const [[professionRow]]: any = await db.query(
  `
  SELECT
    p.id,
    COALESCE(pp.level, 1) AS professionLevel,
    COALESCE(pp.is_specialized, 0) AS isSpecialized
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

try {
  await conn.beginTransaction();

    // Lock the learned blueprint record inside the same transaction as resource consumption.
    let familiarity = 0;
    if (Number(recipe.blueprint_required) === 1) {
      if (Number(recipe.is_starter_blueprint) === 1) {
        await conn.query(`INSERT IGNORE INTO player_crafting_blueprints
          (player_id,recipe_id,familiarity) VALUES (?,?,0)`, [pid, recipeId]);
      }
      const [[known]]: any = await conn.query(
        `SELECT familiarity FROM player_crafting_blueprints WHERE player_id=? AND recipe_id=? FOR UPDATE`,
        [pid, recipeId]);
      if (!known) { await conn.rollback(); return res.status(403).json({error:"blueprint_not_learned"}); }
      familiarity = Number(known.familiarity || 0);
    }

    let monsterPart: any = null;
    if (requestedMonsterPartId > 0) {
      const [[part]]: any = await conn.query(`SELECT item_id AS itemId,stat_key AS statKey,bonus_value AS bonusValue,quality_bonus AS qualityBonus,min_familiarity AS minFamiliarity FROM crafting_monster_components WHERE item_id=? AND is_active=1 LIMIT 1`,[requestedMonsterPartId]);
      if (!part || recipe.output_type!=="item_base" || familiarity<Number(part.minFamiliarity)) {
        await conn.rollback();return res.status(400).json({error:"invalid_monster_component"});
      }
      monsterPart=part;
    }
    if (statFocus && recipe.output_type!=="item_base") {
      await conn.rollback();return res.status(400).json({error:"invalid_stat_focus"});
    }
    const gradedIds = await gradedBaseIds(conn, ingredients.map((i:any)=>Number(i.item_id)));
    const expectedIds = new Set(ingredients.filter((i:any)=>gradedIds.has(Number(i.item_id))).map((i:any)=>String(i.item_id)));
    if (Object.keys(materialSelection).some(k=>!expectedIds.has(k))) {
      await conn.rollback(); return res.status(400).json({error:'invalid_material_selection'});
    }
    const resolvedIngredients: Array<{item_id:number;quantity:number;isGraded:boolean;counts:GradeCounts}> = [];
    try {
      for (const ing of ingredients) {
        const itemId=Number(ing.item_id), needed=Number(ing.quantity);
        const isGraded=gradedIds.has(itemId);
        const counts:GradeCounts=isGraded?parseCounts(materialSelection[String(itemId)],needed):[0,needed,0];
        resolvedIngredients.push({item_id:itemId,quantity:needed,isGraded,counts});
      }
    } catch {
      await conn.rollback(); return res.status(400).json({error:'invalid_material_selection'});
    }
    for (const ing of resolvedIngredients) {
      if (!await consumeQualityStacks(conn,pid,ing.item_id,ing.counts,ing.isGraded)) {
        await conn.rollback(); return res.status(400).json({error:'missing_materials'});
      }
    }
    const materialQualityBonus = qualityBonus(resolvedIngredients.map(i=>({counts:i.counts,graded:i.isGraded})));

    if (monsterPart) {
      const ok=await consumeItemStacks(conn,pid,Number(monsterPart.itemId),1);
      if (!ok) {await conn.rollback();return res.status(400).json({error:"missing_monster_component"});}
    }

    const [goldUpdate]: any = await conn.query(
      `
      UPDATE players
      SET gold = gold - ?
      WHERE id = ?
        AND gold >= ?
      `,
      [Number(recipe.gold_cost || 0)+(statFocus?5:0), pid, Number(recipe.gold_cost || 0)+(statFocus?5:0)]
    );

    if (!goldUpdate?.affectedRows) {
      await conn.rollback();
      return res.status(400).json({ error: "not_enough_gold" });
    }

    let craftingQuality: CraftingQualityRoll | null = null;
    let appliedCatalyst: AppliedCraftingCatalyst | null = null;

    if (requestedCatalystItemId > 0 && recipe.output_type !== "item_base") {
      await conn.rollback();
      return res.status(400).json({ error: "catalyst_not_supported" });
    }

    if (requestedCatalystItemId > 0) {
      try {
        appliedCatalyst = await validateAndConsumeCraftingCatalyst({
          conn,
          playerId: pid,
          catalystItemId: requestedCatalystItemId,
          professionKey: String(recipe.profession_key),
          professionLevel: Number(professionRow.professionLevel || 1)
        });
      } catch (error: any) {
        await conn.rollback();

        if (String(error?.message) === "MISSING_CATALYST") {
          return res.status(400).json({ error: "missing_catalyst" });
        }

        if (String(error?.message) === "INVALID_CATALYST") {
          return res.status(400).json({ error: "invalid_catalyst" });
        }

        throw error;
      }
    }

    if (recipe.output_type === "item") {
      await addItemWithConn(
        conn,
        pid,
        Number(recipe.output_id),
        Number(recipe.output_qty || 1)
      );
    } else if (recipe.output_type === "item_base") {
      craftingQuality = await rollCraftingQuality({
        conn,
        professionLevel: Number(professionRow.professionLevel || 1),
        isSpecialized: Number(professionRow.isSpecialized || 0) === 1,
        recipeRequiredLevel: Number(recipe.required_level || 1),
        qualityDifficulty: Number(recipe.quality_difficulty || 0),
        qualityWeightBonuses: Object.fromEntries(["crafted","forged","tempered","masterworked"].map(k=>[k, Number((appliedCatalyst?.qualityWeightBonuses as Record<string,number> | undefined)?.[k] || 0)+Number(monsterPart?.qualityBonus||0)+materialQualityBonus])) as any,
        familiarity
      });

      const playerItemId = await createPlayerItemFromBase(
        conn,
        pid,
        Number(recipe.output_id),
        recipeId,
        craftingQuality,
        Number(professionRow.professionLevel || 1),
        familiarity,
        String(recipe.materialName || ""),
        String(recipe.equipment_name || ""),
        monsterPart,
        statFocus
      );

      await conn.query(
        `
        INSERT INTO inventory
          (player_id, player_item_id, item_id, quantity, equipped)
        VALUES
          (?, ?, NULL, 1, 0)
        `,
        [pid, playerItemId]
      );
    }

    if (Number(recipe.blueprint_required) === 1) {
      await conn.query(`UPDATE player_crafting_blueprints SET familiarity=LEAST(100,familiarity+1), crafts_completed=crafts_completed+1 WHERE player_id=? AND recipe_id=?`, [pid,recipeId]);
      familiarity = Math.min(100, familiarity + 1);
    }

    const professionResult = await grantProfessionExperience(
      conn,
      pid,
      String(recipe.profession_key),
      Number(recipe.profession_exp || 0)
    );

    await conn.commit();

    const [remainingRows]: any = await conn.query(
  `
  SELECT
    cri.item_id AS itemId,
    ing.name,
    cri.quantity AS neededQty,
    COALESCE(inv.quantity, 0) AS remainingQty
  FROM crafting_recipe_ingredients cri
  JOIN items ing ON ing.id = cri.item_id
  LEFT JOIN (
    SELECT item_id, SUM(quantity) AS quantity
    FROM inventory
    WHERE player_id = ?
      AND equipped = 0
    GROUP BY item_id
  ) inv ON inv.item_id = cri.item_id
  WHERE cri.recipe_id = ?
  ORDER BY cri.id ASC
  `,
  [pid, recipeId]
);

    let monsterPartRemainingQty: number | null = null;
    if (monsterPart) {
      const [[remaining]]: any = await conn.query(`SELECT COALESCE(SUM(quantity),0) AS qty FROM inventory WHERE player_id=? AND item_id=? AND equipped=0`,[pid,monsterPart.itemId]);
      monsterPartRemainingQty=Number(remaining.qty);
    }
    let catalystRemainingQty: number | null = null;

    if (appliedCatalyst) {
      const [[catalystInventory]]: any = await conn.query(
        `
        SELECT COALESCE(SUM(quantity), 0) AS quantity
        FROM inventory
        WHERE player_id = ?
          AND item_id = ?
          AND equipped = 0
        `,
        [pid, appliedCatalyst.itemId]
      );

      catalystRemainingQty = Number(catalystInventory?.quantity || 0);
    }

    return res.json({
  success: true,
  outputName: recipe.outputName,
  outputQty: Number(recipe.output_qty || 1),
  professionExp: Number(recipe.profession_exp || 0),
  professionResult,
  craftedName: craftingQuality && recipe.materialName && recipe.equipment_name
    ? craftedName(String(recipe.materialName), String(recipe.equipment_name), craftingQuality.craftQuality)
    : null,
  familiarity,
  monsterPart:monsterPart ? {itemId:Number(monsterPart.itemId),remainingQty:monsterPartRemainingQty}:null,
  craftingQuality: craftingQuality
    ? {
        quality: craftingQuality.craftQuality,
        rarity: craftingQuality.rarity,
        chancePercent: craftingQuality.chancePercent,
        pool: craftingQuality.pool
      }
    : null,
  catalyst: appliedCatalyst
    ? {
        itemId: appliedCatalyst.itemId,
        name: appliedCatalyst.name,
        effectKey: appliedCatalyst.effectKey,
        effectValue: appliedCatalyst.effectValue,
        remainingQty: catalystRemainingQty
      }
    : null,
  ingredients: remainingRows.map((r: any) => ({
    itemId: Number(r.itemId),
    name: String(r.name),
    neededQty: Number(r.neededQty || 1),
    remainingQty: Number(r.remainingQty || 0)
  }))
});
  } catch (err) {
    await conn.rollback();
    console.error("Crafting failed:", err);
    return res.status(500).json({ error: "server_error" });
  } finally {
    conn.release();
  }
});


async function consumeItemStacks(conn: any, playerId: number, itemId: number, qtyNeeded: number) {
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


async function createPlayerItemFromBase(
  conn: any,
  playerId: number,
  baseId: number,
  recipeId: number | undefined,
  qualityRoll: CraftingQualityRoll,
  professionLevel: number,
  familiarity: number,
  materialName: string,
  equipmentName: string,
  monsterPart: any = null,
  statFocus: string = ""
) {
  const [[base]]: any = await conn.query(
    `
    SELECT *
    FROM item_bases
    WHERE id = ?
      AND is_active = 1
    LIMIT 1
    `,
    [baseId]
  );

  if (!base) throw new Error("ITEM_BASE_NOT_FOUND");

  const itemLevel = materialName && equipmentName
    ? craftedLevel(professionLevel, familiarity)
    : Number(base.required_level || 1);

  const affixes = await rollCraftedEquipmentAffixes({
    conn,
    baseItemId: baseId,
    itemLevel,
    rarity: qualityRoll.rarity
  });

  // Reuse the existing affix representation. A focus replaces an existing
  // affix slot rather than adding an extra one. Base items have no affix slots.
  if (statFocus && affixes.length) {
    const existing=affixes.find((a:any)=>a.stat===statFocus);
    if (!existing) {
      const baseAffix=affixes[0];
      affixes[0]={stat:statFocus,label:statFocus.charAt(0).toUpperCase()+statFocus.slice(1),value:baseAffix.value,isPercent:false};
    }
  }
  if (monsterPart && affixes.length) {
    const match=affixes.find((a:any)=>a.stat===monsterPart.statKey);
    if (match) match.value+=Number(monsterPart.bonusValue);
    else {
      const replacementIndex=affixes.findIndex((a:any)=>a.stat!==statFocus);
      const index=replacementIndex>=0?replacementIndex:affixes.length-1;
      affixes[index]={stat:String(monsterPart.statKey),label:String(monsterPart.statKey).charAt(0).toUpperCase()+String(monsterPart.statKey).slice(1),value:Number(monsterPart.bonusValue),isPercent:false};
    }
  }

  const qualityLabels: Record<string, string> = {
    base: "",
    crafted: "Crafted",
    forged: "Forged",
    tempered: "Tempered",
    masterworked: "Masterworked"
  };

  const qualityLabel = qualityLabels[qualityRoll.craftQuality] || "";
  const generatedName = materialName && equipmentName
    ? craftedName(materialName, equipmentName, qualityRoll.craftQuality)
    : qualityLabel ? `${qualityLabel} ${base.name}` : base.name;

  const [result]: any = await conn.query(
    `
    INSERT INTO player_items
      (
        player_id,
        item_base_id,
        name,
        item_level,
        rarity,
        craft_quality,
        is_equipped,
        is_claimed,
        roll_json,
        source_type,
        source_id
      )
    VALUES
      (?, ?, ?, ?, ?, ?, 0, 1, ?, 'crafting', ?)
    `,
    [
      playerId,
      baseId,
      generatedName,
      itemLevel,
      qualityRoll.rarity,
      qualityRoll.craftQuality,
      affixes.length ? JSON.stringify(affixes) : null,
      recipeId ?? null
    ]
  );

  return Number(result.insertId);
}

export default router;