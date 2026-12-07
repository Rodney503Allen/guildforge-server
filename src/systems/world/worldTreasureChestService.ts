import { db } from "../../db/index";

const RESPAWN_MS = 5 * 60 * 1000;
const RARITIES = ["common", "uncommon", "rare", "epic", "legendary"] as const;
type Rarity = typeof RARITIES[number];
const rarityWeights = [65, 23, 9, 2.5, 0.5];
function randomRarity(): Rarity {
  const roll = Math.random() * 100;
  let sum = 0;
  for (let i = 0; i < rarityWeights.length; i++) {
    sum += rarityWeights[i];
    if (roll < sum) return RARITIES[i];
  }
  return "common";
}
const chestName = (rarity: string) => `${rarity[0].toUpperCase()}${rarity.slice(1)} Treasure Chest`;
function present(row: any, x: number, y: number) {
  const distance = Math.abs(Number(row.map_x) - x) + Math.abs(Number(row.map_y) - y);
  return {
    id: Number(row.id), name: chestName(String(row.rarity)), object_type: "treasure_chest",
    rarity: String(row.rarity), icon: "📦", x: Number(row.map_x), y: Number(row.map_y),
    interaction_radius: 0, distance, inRange: distance === 0,
    image: `/images/chests/${row.rarity}.webp`, generation: Number(row.generation)
  };
}

// A transaction protects the two slots per region from concurrent requests.
// Lock order is region -> chest slots, matching the opening path.
export async function maintainWorldTreasureChests(regionId: number) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [regions]: any = await conn.query('SELECT id FROM regions WHERE id=? FOR UPDATE', [regionId]);
    if (!regions.length) { await conn.rollback(); return; }
    for (const slot of [1, 2]) {
      await conn.query(`INSERT IGNORE INTO world_treasure_chests (region_id,slot_number,map_x,map_y,available_at)
        VALUES (?,?,NULL,NULL,NOW(3))`, [regionId, slot]);
    }
    const [slots]: any = await conn.query(
      'SELECT * FROM world_treasure_chests WHERE region_id=? ORDER BY slot_number FOR UPDATE', [regionId]);
    for (const slot of slots) {
      if (slot.map_x != null || new Date(slot.available_at).getTime() > Date.now()) continue;
      const [candidates]: any = await conn.query(`SELECT wm.x,wm.y FROM world_map wm
        WHERE wm.region_id=? AND LOWER(wm.terrain) NOT IN ('water','town','dungeon')
        AND NOT EXISTS (SELECT 1 FROM world_treasure_chests wc WHERE wc.map_x=wm.x AND wc.map_y=wm.y)
        AND NOT EXISTS (SELECT 1 FROM locations l WHERE l.map_x=wm.x AND l.map_y=wm.y)
        ORDER BY RAND() LIMIT 1`, [regionId]);
      if (!candidates.length) continue;
      await conn.query(`UPDATE world_treasure_chests SET map_x=?,map_y=?,rarity=?,generation=generation+1,
        opened_by=NULL,opened_at=NULL WHERE id=?`,
        [candidates[0].x, candidates[0].y, randomRarity(), slot.id]);
    }
    await conn.commit();
  } catch (err) { await conn.rollback(); throw err; }
  finally { conn.release(); }
}

export async function getNearbyWorldTreasureChests(playerId: number, x: number, y: number, radius=5) {
  const [[tile]]: any = await db.query('SELECT region_id FROM world_map WHERE x=? AND y=? LIMIT 1', [x,y]);
  if (tile?.region_id != null) await maintainWorldTreasureChests(Number(tile.region_id));
  const [rows]: any = await db.query(`SELECT id,map_x,map_y,rarity,generation FROM world_treasure_chests
    WHERE map_x BETWEEN ? AND ? AND map_y BETWEEN ? AND ?`, [x-radius,x+radius,y-radius,y+radius]);
  return rows.map((row: any) => present(row,x,y));
}

export async function openWorldTreasureChest(playerId: number, chestId: number, generation: number) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[player]]: any = await conn.query('SELECT map_x,map_y FROM players WHERE id=? FOR UPDATE', [playerId]);
    if (!player) { await conn.rollback(); return { status:404, error:'player_not_found' }; }
    const [[chest]]: any = await conn.query(`SELECT wc.*,r.level_min,r.level_max,r.loot_gold_mult
      FROM world_treasure_chests wc JOIN regions r ON r.id=wc.region_id WHERE wc.id=? FOR UPDATE`, [chestId]);
    if (!chest || chest.map_x == null || Number(chest.generation)!==generation) {
      await conn.rollback(); return { status:409, error:'chest_already_opened' };
    }
    if (Math.abs(Number(player.map_x)-Number(chest.map_x)) + Math.abs(Number(player.map_y)-Number(chest.map_y)) > 0) {
      await conn.rollback(); return { status:400, error:'too_far_away' };
    }
    const rarity = chest.rarity as Rarity;
    const multiplier: Record<Rarity, number> = { common:1, uncommon:1.5, rare:2.5, epic:4, legendary:8 };
    const level = Math.max(1, Number(chest.level_min));
    const levelMax = Math.max(level, Number(chest.level_max));
    const loot: Array<{ kind: string; id?: number; name: string; quantity: number; icon?: string | null; itemLevel?: number }> = [];
    let gold = 0;
    const extraRolls: Record<Rarity, [number, number]> = {
      common:[2,3], uncommon:[2,4], rare:[3,5], epic:[4,6], legendary:[5,8]
    };
    const [minimum, maximum] = extraRolls[rarity];
    const rollCount = minimum + Math.floor(Math.random() * (maximum - minimum + 1));
    // Per-roll: gold 30%, vendor trash 30%, potions 15%, materials 15%,
    // equipment 3.33%, blueprints 3.33%, sanctuary relics 3.34%.
    const categories = [
      { kind:'gold', limit:3000 }, { kind:'vendor_trash', limit:6000 },
      { kind:'potion', limit:7500 }, { kind:'material', limit:9000 },
      { kind:'equipment', limit:9333 }, { kind:'blueprint', limit:9666 },
      { kind:'sanctuary_relic', limit:10000 }
    ];
    const grantItem = async (kind: string, item: any, quantity: number) => {
      await conn.query(`INSERT INTO inventory (player_id,item_id,player_item_id,quantity,equipped)
        VALUES (?,?,NULL,?,0)`, [playerId, item.id, quantity]);
      loot.push({kind, id:Number(item.id), name:String(item.name), quantity, icon:item.icon ?? null});
    };
    const selectItem = async (sql: string, params: any[] = []) => {
      const [rows]: any = await conn.query(sql, params);
      return rows[0] ?? null;
    };
    for (let roll = 0; roll < rollCount; roll++) {
      const random = Math.floor(Math.random() * 10000);
      const kind = categories.find(c => random < c.limit)!.kind;
      if (kind === 'gold') {
        const amount = Math.max(1, Math.round((5 + level * 3) * (0.8 + Math.random() * 0.4) *
          multiplier[rarity] * Number(chest.loot_gold_mult || 1)));
        await conn.query('UPDATE players SET gold=gold+? WHERE id=?', [amount, playerId]);
        gold += amount;
        const existing = loot.find(entry => entry.kind === 'gold');
        if (existing) existing.quantity += amount;
        else loot.push({kind:'gold', name:'Gold', quantity:amount});
        continue;
      }
      if (kind === 'equipment') {
        const base = await selectItem(`SELECT id,name,required_level,icon FROM item_bases
          WHERE is_active=1 AND required_level<=? AND (max_level IS NULL OR max_level>=?)
          ORDER BY RAND() LIMIT 1`, [levelMax, level]);
        if (base) {
          const itemLevel = Math.max(level, Math.min(levelMax, level + Math.floor(Math.random() * 3)));
          const [insert]: any = await conn.query(`INSERT INTO player_items
            (player_id,item_base_id,name,item_level,rarity,is_equipped,is_claimed,roll_json,source_type,source_id)
            VALUES (?,?,?,?, 'base',0,1,'[]','world_chest',?)`,
            [playerId,base.id,base.name,itemLevel,chestId]);
          await conn.query(`INSERT INTO inventory (player_id,item_id,player_item_id,quantity,equipped)
            VALUES (?,NULL,?,1,0)`, [playerId,insert.insertId]);
          loot.push({kind:'equipment',id:Number(insert.insertId),name:String(base.name),quantity:1,itemLevel,icon:base.icon??null});
        }
        continue;
      }
      let item: any = null;
      let quantity = 1;
      if (kind === 'vendor_trash') {
        // Higher-level regions favor higher-value junk; all trash remains sellable.
        const maxValue = Math.max(10, levelMax * 8);
        item = await selectItem(`SELECT id,name,icon FROM items
          WHERE item_type='vendor_trash' AND category='misc' AND slot='none' AND value<=?
          ORDER BY RAND() LIMIT 1`, [maxValue]);
      } else if (kind === 'potion') {
        // Potions are identified by family, not just the broad consumable category.
        item = await selectItem(`SELECT id,name,icon FROM items
          WHERE category='consumable' AND consumable_family='potion' AND slot='none'
            AND (location IS NULL OR location='' OR location=?)
          ORDER BY RAND() LIMIT 1`, [String(chest.region_id)]);
        quantity = 1 + Math.floor(Math.random() * (rarity === 'legendary' ? 3 : 2));
      } else if (kind === 'material') {
        // Exclude sacred relics, quest/event currencies, and blueprint items.
        item = await selectItem(`SELECT id,name,icon FROM items
          WHERE category='material' AND slot='none'
            AND (item_type IS NULL OR item_type NOT IN ('sacred_relic','blueprint'))
            AND (location IS NULL OR location='' OR location=?)
            AND LOWER(name) NOT LIKE '%candy corn%'
          ORDER BY RAND() LIMIT 1`, [String(chest.region_id)]);
        quantity = 1 + Math.floor(Math.random() * (rarity === 'legendary' ? 5 : 3));
      } else if (kind === 'blueprint') {
        item = await selectItem(`SELECT i.id,i.name,i.icon FROM crafting_recipes cr
          JOIN items i ON i.id=cr.blueprint_item_id
          WHERE cr.is_active=1 AND cr.blueprint_required=1 AND cr.is_starter_blueprint=0
            AND i.item_type='blueprint' AND cr.required_level<=?
            AND cr.required_level>=GREATEST(1,?-10)
          ORDER BY RAND() LIMIT 1`, [levelMax + 5, level]);
      } else if (kind === 'sanctuary_relic') {
        // Favor lower-value relics while preserving a chance for exceptional finds.
        item = await selectItem(`SELECT id,name,icon FROM items
          WHERE item_type='sacred_relic' AND slot='none'
          ORDER BY (-LOG(GREATEST(RAND(),0.0000001)) / (1 / POW(GREATEST(1,COALESCE(effect_value,10))/10, 2))) ASC
          LIMIT 1`);
      }
      // Empty categories are not silently replaced with another reward type.
      if (item) await grantItem(kind,item,quantity);
    }
    await conn.query(`UPDATE world_treasure_chests SET map_x=NULL,map_y=NULL,
      available_at=DATE_ADD(NOW(3),INTERVAL 5 MINUTE),opened_by=?,opened_at=NOW(3) WHERE id=?`,
      [playerId,chestId]);
    await conn.commit();
    return { status:200, success:true, gold, loot, rarity:chest.rarity, respawnMs:RESPAWN_MS };
  } catch(err) { await conn.rollback(); throw err; }
  finally { conn.release(); }
}
