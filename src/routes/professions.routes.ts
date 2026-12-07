import express from "express";
import path from "path";
import { db } from "../db/index";

const router = express.Router();

function requireLogin(req: any, res: any, next: any) {
  if (!req.session || !req.session.playerId) return res.redirect("/login.html");
  next();
}

function requireLoginApi(req: any, res: any, next: any) {
  if (!req.session || !req.session.playerId) {
    return res.status(401).json({ error: "not_logged_in" });
  }
  next();
}

function professionXpNeeded(level: number) {
  return Math.floor(50 + level * level * 25);
}

function toolColumnForProfession(name: string) {
  switch (String(name || "").toLowerCase()) {
    case "mining":
      return "equip_tool_mining_inventory_id";
    case "herbalism":
      return "equip_tool_herbalism_inventory_id";
    case "woodcutting":
      return "equip_tool_woodcutting_inventory_id";
    case "fishing":
      return "equip_tool_fishing_inventory_id";
    default:
      return null;
  }
}

// =======================
// PROFESSIONS PAGE
// =======================
router.get("/professions", requireLogin, async (req, res) => {
  res.sendFile(path.join(process.cwd(), "public", "professions.html"));
});

// =======================
// PROFESSIONS SUMMARY API
// =======================
router.get("/api/professions/summary", requireLoginApi, async (req, res) => {
  const pid = Number((req.session as any).playerId);

  try {
    const [professionRows]: any = await db.query(`
      SELECT
        p.id,
        p.name,
        p.type,
        p.description,
        COALESCE(pp.level, 1) AS level,
        COALESCE(pp.experience, 0) AS experience,
        COALESCE(pp.is_specialized, 0) AS isSpecialized
      FROM professions p
      LEFT JOIN player_professions pp
        ON pp.profession_id = p.id
       AND pp.player_id = ?
      ORDER BY
        CASE p.type
          WHEN 'gathering' THEN 1
          WHEN 'crafting' THEN 2
          ELSE 3
        END,
        p.name ASC
    `, [pid]);

    const [playerRows]: any = await db.query(
      `
      SELECT
        equip_tool_mining_inventory_id,
        equip_tool_herbalism_inventory_id,
        equip_tool_woodcutting_inventory_id,
        equip_tool_fishing_inventory_id
      FROM players
      WHERE id = ?
      `,
      [pid]
    );

    const player = playerRows[0] || {};

    const professions = [];

    for (const p of professionRows) {
      const level = Number(p.level || 1);
      const toolColumn = toolColumnForProfession(p.name);
      let tool = null;

      if (toolColumn && player[toolColumn]) {
        const [toolRows]: any = await db.query(
          `
          SELECT
            inv.inventory_id,
            i.id AS itemId,
            i.name,
            i.icon,
            i.item_type
          FROM inventory inv
          JOIN items i ON i.id = inv.item_id
          WHERE inv.inventory_id = ?
            AND inv.player_id = ?
          LIMIT 1
          `,
          [player[toolColumn], pid]
        );

        tool = toolRows[0] || null;
      }

      const [nodeRows]: any = await db.query(
        `
        SELECT
          id,
          name,
          description,
          required_level AS requiredLevel,
          rarity,
          base_xp AS baseXp,
          base_gather_time_ms AS baseGatherTimeMs
        FROM resource_nodes
        WHERE profession_id = ?
          AND required_level <= ?
        ORDER BY required_level ASC, name ASC
        `,
        [p.id, level]
      );

      professions.push({
        id: Number(p.id),
        name: p.name,
        type: p.type,
        description: p.description,
        level,
        experience: Number(p.experience || 0),
        xpNeeded: professionXpNeeded(level),
        isSpecialized: Number(p.isSpecialized || 0) === 1,
        tool,
        nodes: nodeRows,
      });
    }

    res.json({ professions });
  } catch (err) {
    console.error("GET /api/professions/summary error:", err);
    res.status(500).json({ error: "failed_to_load_professions" });
  }
});


// Read-only recipe catalogue for the native profession panel.
router.get("/api/professions/recipes", requireLoginApi, async (req: any, res: any) => {
  const pid = Number(req.session.playerId);
  try {
    const [craft]: any = await db.query(`SELECT cr.id, cr.profession_key AS profession, cr.required_level AS requiredLevel,
      cr.output_qty AS outputQty, cr.gold_cost AS goldCost, cr.profession_exp AS xp,
      cr.blueprint_required AS blueprintRequired, COALESCE(pb.familiarity,0) AS expertise,
      CASE WHEN mat.name IS NOT NULL AND cr.equipment_name IS NOT NULL THEN CONCAT(mat.name,' ',cr.equipment_name)
      ELSE COALESCE(i.name,b.name) END AS name, COALESCE(i.icon,b.icon) AS icon,
      ing.id AS itemId, ing.name AS ingredient, ci.quantity AS needed
      FROM crafting_recipes cr
      LEFT JOIN player_crafting_blueprints pb ON pb.recipe_id=cr.id AND pb.player_id=?
      LEFT JOIN crafting_materials mat ON mat.id=cr.material_id
      LEFT JOIN items i ON cr.output_type='item' AND i.id=cr.output_id
      LEFT JOIN item_bases b ON cr.output_type='item_base' AND b.id=cr.output_id
      LEFT JOIN crafting_recipe_ingredients ci ON ci.recipe_id=cr.id
      LEFT JOIN items ing ON ing.id=ci.item_id
      WHERE cr.is_active=1 AND (cr.material_id IS NOT NULL OR LOWER(cr.profession_key) IN ('carpentry','alchemy'))
      AND (cr.blueprint_required=0 OR cr.is_starter_blueprint=1 OR pb.recipe_id IS NOT NULL)
      ORDER BY cr.required_level,cr.display_order,cr.id,ci.id`, [pid]);
    const [refine]: any = await db.query(`SELECT rr.id,rr.profession_key AS profession,rr.required_level AS requiredLevel,
      rr.output_qty AS outputQty,rr.gold_cost AS goldCost,rr.profession_exp AS xp,
      o.name,o.icon,rr.input_item_id AS itemId,a.name AS ingredient,rr.input_qty AS needed,
      rr.input_item_id_2 AS itemId2,b.name AS ingredient2,rr.input_qty_2 AS needed2
      FROM refining_recipes rr JOIN items o ON o.id=rr.output_item_id
      JOIN items a ON a.id=rr.input_item_id LEFT JOIN items b ON b.id=rr.input_item_id_2
      WHERE rr.is_active=1 ORDER BY rr.required_level,rr.display_order,rr.id`);
    const [stock]: any = await db.query(`SELECT item_id, SUM(quantity) AS owned FROM inventory WHERE player_id=? AND equipped=0 AND item_id IS NOT NULL GROUP BY item_id`,[pid]);
    const owned = new Map<number,number>(stock.map((r:any)=>[Number(r.item_id),Number(r.owned)]));
    const recipes = new Map<string,any>();
    function add(r:any, kind:string) {
      const key=kind+':'+r.id;
      if(!recipes.has(key)) recipes.set(key,{key,kind,profession:r.profession,name:r.name,icon:r.icon,requiredLevel:Number(r.requiredLevel),outputQty:Number(r.outputQty),goldCost:Number(r.goldCost),xp:Number(r.xp),expertise:kind==='craft'&&Number(r.blueprintRequired)?Number(r.expertise):null,ingredients:[]});
      const recipe=recipes.get(key);
      for(const [id,name,qty] of [[r.itemId,r.ingredient,r.needed],[r.itemId2,r.ingredient2,r.needed2]]) {
        if(!id||Number(qty)<=0) continue;
        const existing=recipe.ingredients.find((i:any)=>i.itemId===Number(id));
        if(existing) existing.needed+=Number(qty); else recipe.ingredients.push({itemId:Number(id),name,needed:Number(qty),owned:owned.get(Number(id))||0});
      }
    }
    for(const r of craft) add(r,'craft');
    for(const r of refine) add(r,'refine');
    res.json({recipes:Array.from(recipes.values())});
  } catch(err) { console.error('Profession recipes:',err); res.status(500).json({error:'failed_to_load_recipes'}); }
});

export default router;