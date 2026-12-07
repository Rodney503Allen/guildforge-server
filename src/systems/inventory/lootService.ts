// src/services/lootService.ts
import { db } from "../../db/index";

export type LootDrop = {
  itemId: number;
  qty: number;
  name?: string;
  icon?: string;
  rarity?: string;
};

type ItemMeta = {
  id: number;
  name: string;
  icon: string | null;
  rarity: string | null;
};

// Universal relic odds per kill. Each rolls independently, preserving the
// original probabilities configured in the first Sanctuary relic migration.
const SANCTUARY_RELIC_RATES: ReadonlyArray<{ name: string; chance: number }> = [
  { name: "Ashen Prayer Seal", chance: 0.0099 },
  { name: "Pilgrim's Last Offering", chance: 0.0075 },
  { name: "Ember of the Vigil", chance: 0.0055 },
  { name: "Icon of the Forgotten Saint", chance: 0.0040 },
  { name: "Reliquary of the Forsaken", chance: 0.0030 },
  { name: "Oath of the Dawnward", chance: 0.0022 },
  { name: "Censer of the Hollow Choir", chance: 0.0017 },
  { name: "Fractured Halo of the Martyr", chance: 0.0013 },
  { name: "Testament of the First Seal", chance: 0.0010 },
  { name: "Tear of Valenyr", chance: 0.0008 }
];


function randInt(min: number, max: number) {
  min = Math.max(1, Math.floor(min));
  max = Math.max(min, Math.floor(max));
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export async function rollCreatureLoot(
  playerId: number,
  creatureId: number,
  lootMult: number = 1
): Promise<LootDrop[]> {
  const [rows]: any = await db.query(
    `SELECT item_id, drop_chance, min_qty, max_qty
     FROM creature_loot_items WHERE creature_id=?`,
    [creatureId]
  );

  const drops: LootDrop[] = [];
  const multiplier = Number.isFinite(lootMult) ? Math.max(0, lootMult) : 1;

  for (const r of rows || []) {
    const chance = Math.max(0, Math.min(1, (Number(r.drop_chance) || 0) * multiplier));
    if (chance <= 0) continue;
    if (Math.random() <= chance) {
      const qty = randInt(Number(r.min_qty) || 1, Number(r.max_qty) || 1);
      if (qty > 0) drops.push({ itemId: Number(r.item_id), qty });
    }
  }

  // Global rare drops do not depend on creature_loot_items or creature IDs.
  // Names are looked up in items, and only registered sacred relics can drop.
  const [relicRows]: any = await db.query(
    `SELECT id, name FROM items WHERE item_type='sacred_relic' AND name IN (?)`,
    [SANCTUARY_RELIC_RATES.map(r => r.name)]
  );
  const relicByName = new Map<string, number>(
    (relicRows || []).map((r: any) => [String(r.name), Number(r.id)])
  );
  for (const relic of SANCTUARY_RELIC_RATES) {
    const itemId = relicByName.get(relic.name);
    if (!itemId) continue;
    const chance = Math.min(1, relic.chance * multiplier);
    if (Math.random() < chance) drops.push({ itemId, qty: 1 });
  }

  if (drops.length === 0) return drops;

  const ids = [...new Set(drops.map(d => d.itemId))];
  const [metaRows] = (await db.query(
    `SELECT id, name, icon, rarity FROM items WHERE id IN (?)`,
    [ids]
  )) as [ItemMeta[], any];
  const metaMap = new Map<number, ItemMeta>(
    (metaRows || []).map(x => [Number(x.id), x])
  );

  return drops.map(d => {
    const meta = metaMap.get(d.itemId);
    return {
      ...d,
      name: meta?.name ?? "Unknown",
      icon: meta?.icon ?? "",
      rarity: meta?.rarity ?? "common"
    };
  });
}
