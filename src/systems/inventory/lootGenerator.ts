// services/lootGenerator.ts
import { db } from "../../db/index";
import { createHavenReport } from "../world/havenReportService";

type Creature = {
  id: number;
  name: string;
  level: number;
  rarity?: string;
};

type Player = {
  id: number;
  level?: number;
};

type ItemType = "weapon" | "armor" | "offhand";

type ItemBaseRow = {
  id: number;
  name: string;
  slot: string;
  item_type: ItemType;
  armor_weight: string | null;
  weapon_class: "sword" | "axe" | "ranged" | "staff" | "mace" | null;
  required_level: number;
  max_level: number | null;
  base_attack: number | null;
  base_defense: number | null;
  icon: string | null;
  sell_value: number | null;
};

type AffixRow = {
  id: number;
  stat_key: string;
  label: string;
  value_type: "flat" | "percent";
  applies_to: "any" | "weapon" | "armor" | "offhand";
  min_level: number;
  max_level: number;
  slot: string | null;
  armor_weight: string | null;
  rarity_min: string | null;
  value_min: number;
  value_max: number;
  weight: number;
};

type RolledAffix = {
  stat: string;
  label: string;
  value: number;
  isPercent: boolean;
  resonant?: boolean;
  baseValue?: number;
};

export type GeneratedItem = {
  itemBaseId: number;
  name: string;
  slot: string;
  itemType: ItemType;
  armorWeight: string | null;
  itemLevel: number;
  rarity: LootRarity;
  baseAttack: number;
  baseDefense: number;
  affixes: RolledAffix[];
  icon: string | null;
  sellValue: number;
  relicId?: number | null;
  uniqueAffix?: { key: string; name: string; description: string; params: Record<string, unknown> } | null;
};

type SavedItem = GeneratedItem & {
  playerItemId: number;
};

export type LootRarity = "base" | "dormant" | "awakened" | "empowered" | "transcendent" | "relic";

const RARITY_ORDER: Record<LootRarity, number> = {
  base: 0,
  dormant: 1,
  awakened: 2,
  empowered: 3,
  transcendent: 4,
  relic: 4,
};

const RARITY_LABELS: Record<LootRarity, string> = {
  base: "",
  dormant: "Dormant",
  awakened: "Awakened",
  empowered: "Empowered",
  transcendent: "Transcendent",
  relic: "Relic",
};

const RARITY_CONFIG: Record<LootRarity, { affixCount: number }> = {
  base: { affixCount: 0 },
  dormant: { affixCount: 1 },
  awakened: { affixCount: 2 },
  empowered: { affixCount: 3 },
  transcendent: { affixCount: 3 },
  relic: { affixCount: 3 },
};

const TRANSCENDENT_RESONANCE_MULTIPLIER = 1.2;

const DEFAULT_GEAR_DROP_CHANCES = {
  common: 0.25,
  uncommon: 0.40,
  elite: 0.50,
  boss: 0.60,
};


const CATEGORY_WEIGHTS = [
  { key: "armor" as const, weight: 55 },
  { key: "weapon" as const, weight: 35 },
  { key: "offhand" as const, weight: 10 },
];

const SLOT_WEIGHTS_BY_CATEGORY: Record<string, { key: string; weight: number }[]> = {
  armor: [
    { key: "chest", weight: 30 },
    { key: "legs", weight: 20 },
    { key: "head", weight: 18 },
    { key: "hands", weight: 16 },
    { key: "feet", weight: 16 },
  ],
  weapon: [
    { key: "weapon", weight: 100 },
  ],
  offhand: [
    { key: "offhand", weight: 100 },
  ],
};

const ARMOR_WEIGHT_RULES = {
  light: {
    blockedStat: "defense",
    bestSourceStat: "agility",
    minMultiplier: 1.1,
    maxMultiplier: 1.25,
  },
  medium: {
    blockedStat: null,
    bestSourceStat: null,
    minMultiplier: 1,
    maxMultiplier: 1,
  },
  heavy: {
    blockedStat: "agility",
    bestSourceStat: "defense",
    minMultiplier: 1.1,
    maxMultiplier: 1.25,
  },
} as const;

function getArmorWeightRule(weight: string | null) {
  if (!weight) return null;
  if (weight === "light" || weight === "medium" || weight === "heavy") {
    return ARMOR_WEIGHT_RULES[weight];
  }
  return null;
}

function getItemLevelMultiplier(itemLevel: number): number {
  const safeLevel = Math.max(1, Number(itemLevel) || 1);

  // Preserve the old +50% per 5-level affix curve, but distribute it
  // smoothly across every level so each item level can matter.
  return 1 + (safeLevel / 5) * 0.5;
}

export function getScaledBaseStats(args: {
  baseAttack: number | null | undefined;
  baseDefense: number | null | undefined;
  requiredLevel: number | null | undefined;
  itemLevel: number | null | undefined;
}): { baseAttack: number; baseDefense: number; scalingTiers: number } {
  const baseAttack = Math.max(0, Number(args.baseAttack) || 0);
  const baseDefense = Math.max(0, Number(args.baseDefense) || 0);

  const requiredLevel = Math.max(1, Number(args.requiredLevel) || 1);
  const itemLevel = Math.max(requiredLevel, Number(args.itemLevel) || requiredLevel);

  // Base items begin at their own required level. The previous system added
  // 20% of the original base stat + 2 flat points every 5 levels. Keep that
  // same overall curve, but distribute it continuously across every level.
  const levelsAboveBase = Math.max(0, itemLevel - requiredLevel);
  const scalingTiers = levelsAboveBase / 5;

  const scaleStat = (baseValue: number): number => {
    if (baseValue <= 0) return 0;
    if (levelsAboveBase <= 0) return Math.round(baseValue);

    return Math.max(
      1,
      Math.round(
        baseValue * (1 + 0.20 * scalingTiers) +
        2 * scalingTiers
      )
    );
  };

  return {
    baseAttack: scaleStat(baseAttack),
    baseDefense: scaleStat(baseDefense),
    scalingTiers,
  };
}

function getAdjustedAffixRange(
  affix: AffixRow,
  armorWeight: string | null,
  itemLevel: number
): { min: number; max: number } {
  const levelMultiplier = getItemLevelMultiplier(itemLevel);
  const rule = getArmorWeightRule(armorWeight);

  let min = Number(affix.value_min || 0);
  let max = Number(affix.value_max || 0);

  min = Math.max(1, Math.floor(min * levelMultiplier));
  max = Math.max(min, Math.floor(max * levelMultiplier));

  if (rule?.bestSourceStat && affix.stat_key === rule.bestSourceStat) {
    min = Math.max(1, Math.floor(min * rule.minMultiplier));
    max = Math.max(min, Math.floor(max * rule.maxMultiplier));
  }

  return { min, max };
}

type RelicDefinition = {
  id: number;
  item_base_id: number;
  name: string;
  icon: string | null;
  sell_value: number | null;
  stats_json: string | Array<{stat:string;label:string;min:number;max:number;isPercent?:boolean}>;
  affix_key: string;
  affix_name: string;
  affix_description: string;
  affix_params_json: string | Record<string, unknown> | null;
};

function parseRelicJson<T>(value: string | T | null): T | null {
  if (value == null) return null;
  if (typeof value !== "string") return value;
  try { return JSON.parse(value) as T; } catch { return null; }
}

async function buildRelicItem(
  base: ItemBaseRow,
  itemLevel: number,
  conn: any = db
): Promise<GeneratedItem | null> {
  const [rows]: any = await conn.query(`
    SELECT id, item_base_id, name, icon, sell_value, stats_json,
           affix_key, affix_name, affix_description, affix_params_json
    FROM item_relics WHERE item_base_id = ? AND is_active = 1 LIMIT 1
  `, [base.id]);
  const relic = rows?.[0] as RelicDefinition | undefined;
  if (!relic) return null;
  const stats = parseRelicJson<Array<{stat:string;label:string;min:number;max:number;isPercent?:boolean}>>(relic.stats_json);
  if (!Array.isArray(stats) || stats.length !== 3 || new Set(stats.map(x => x.stat)).size !== 3 ||
      stats.some(x => !x.stat || !x.label || !Number.isFinite(Number(x.min)) || !Number.isFinite(Number(x.max)) || Number(x.max) < Number(x.min))) {
    throw new Error(`Invalid three-stat configuration for relic ${relic.id}`);
  }
  // Relics retain their fixed stat types, but use the same item-level
  // multiplier and armor-weight bonuses as ordinary equipment affixes.
  const affixes: RolledAffix[] = stats.map(stat => {
    const adjustedRange = getAdjustedAffixRange({
      stat_key: stat.stat,
      value_min: Number(stat.min),
      value_max: Number(stat.max),
    } as AffixRow, base.armor_weight, itemLevel);

    return {
      stat: stat.stat,
      label: stat.label,
      value: randomInt(adjustedRange.min, adjustedRange.max),
      isPercent: Boolean(stat.isPercent),
    };
  });
  const baseItem = buildFinalItem({base, itemLevel, rarity:"relic", affixes});
  return {
    ...baseItem, name: relic.name, icon: relic.icon || base.icon,
    sellValue: relic.sell_value == null ? baseItem.sellValue : Number(relic.sell_value),
    relicId: Number(relic.id),
    uniqueAffix: {
      key: relic.affix_key, name: relic.affix_name,
      description: relic.affix_description,
      params: parseRelicJson<Record<string, unknown>>(relic.affix_params_json) || {},
    },
  };
}

// Conditional probability AFTER a normal gear drop and item base have been selected.
const RELIC_CHANCE_PER_GEAR_DROP = 0.005;

export async function generateLootForCreature(
  creature: Creature,
  player: Player,
  lootMult: number = 1,
  options?: {
    sourceType?: string;
    sourceId?: number | null;
    conn?: any;
  }
): Promise<SavedItem[]> {
  const results: SavedItem[] = [];

  const gearDropChance = Math.min(
    1,
    getGearDropChance(creature) * lootMult
  );
  if (!rollChance(gearDropChance)) {
    return results;
  }

  const itemLevel = pickItemLevel(creature);
  const availableCategories = await getAvailableCategories(itemLevel);

  const filteredWeights = CATEGORY_WEIGHTS.filter((c) =>
    availableCategories.includes(c.key)
  );

  if (!filteredWeights.length) {
    return results;
  }

  const category = rollWeighted(filteredWeights);
  const slot = rollWeighted(
    SLOT_WEIGHTS_BY_CATEGORY[category] || [{ key: "chest", weight: 100 }]
  );
  const rarity = rollRarity(creature);


  const base = await pickItemBase({
    itemLevel,
    category,
    slot,
  });

  if (!base) {
    return results;
  }

  // Relics are a separate roll and never dilute the normal rarity weights.
  // No relic definition on this base means ordinary loot proceeds unchanged.
  const relicItem = rollChance(RELIC_CHANCE_PER_GEAR_DROP)
    ? await buildRelicItem(base, itemLevel, options?.conn ?? db)
    : null;
  if (relicItem) {
    const savedRelic = await saveItemInstance(player.id, relicItem,
      options?.sourceType ?? "combat", options?.sourceId ?? creature.id, options?.conn);
    return [savedRelic];
  }

  const affixPool = await getEligibleAffixes({
    base,
    itemLevel,
    rarity,
  });

  const affixes = rollAffixes(affixPool, rarity, base.armor_weight, itemLevel);

  const item = buildFinalItem({
    base,
    itemLevel,
    rarity,
    affixes,
  });

const saved = await saveItemInstance(
  player.id,
  item,
  options?.sourceType ?? "combat",
  options?.sourceId ?? creature.id,
  options?.conn
);

  results.push(saved);

  if (saved.rarity === "transcendent") {
    try {
      const [playerRows]: any = await db.query(
        `
          SELECT name
          FROM players
          WHERE id = ?
          LIMIT 1
        `,
        [player.id]
      );

      const playerName =
        String(playerRows?.[0]?.name || "An adventurer");

      await createHavenReport({
        type: "RARE_DROP",
        title: "An Extraordinary Discovery",
        message:
          `${playerName} has discovered ${saved.name}, ` +
          `a Transcendent piece of equipment.`,
        playerId: player.id,
        entityType: "player_item",
        entityId: saved.playerItemId,
        importance: 3
      });
    } catch (err: any) {
      console.error(
        "Failed to create Transcendent Haven Report:",
        err?.message || err
      );
    }
  }

  return results;
}

function getGearDropChance(creature: Creature): number {
  const rarity = (creature.rarity || "common").toLowerCase();

  switch (rarity) {
    case "boss":
    case "mini-boss":
    case "miniboss":
      return DEFAULT_GEAR_DROP_CHANCES.boss;
    case "elite":
      return DEFAULT_GEAR_DROP_CHANCES.elite;
    case "uncommon":
      return DEFAULT_GEAR_DROP_CHANCES.uncommon;
    case "common":
    default:
      return DEFAULT_GEAR_DROP_CHANCES.common;
  }
}

function pickItemLevel(creature: Creature): number {
  return creature.level;
}

function rollRarity(creature: Creature): LootRarity {
  const rarity = (creature.rarity || "common").toLowerCase();

  let weights: { key: LootRarity; weight: number }[];

  switch (rarity) {
    case "boss":
    case "mini-boss":
    case "miniboss":
      weights = [
        { key: "base", weight: 15 },
        { key: "dormant", weight: 30 },
        { key: "awakened", weight: 27 },
        { key: "empowered", weight: 18 },
        { key: "transcendent", weight: 10 },
      ];
      break;

    case "elite":
      weights = [
        { key: "base", weight: 35 },
        { key: "dormant", weight: 30 },
        { key: "awakened", weight: 20 },
        { key: "empowered", weight: 10 },
        { key: "transcendent", weight: 5 },
      ];
      break;

    case "uncommon":
      weights = [
        { key: "base", weight: 50 },
        { key: "dormant", weight: 28 },
        { key: "awakened", weight: 14 },
        { key: "empowered", weight: 6 },
        { key: "transcendent", weight: 2 },
      ];
      break;

    case "common":
      default:
      weights = [
        { key: "base", weight: 68 },
        { key: "dormant", weight: 22 },
        { key: "awakened", weight: 7 },
        { key: "empowered", weight: 2 },
        { key: "transcendent", weight: 1 },
      ];
      break;
  }

  return rollWeighted(weights);
}

function rollShopRarity(): LootRarity {
  return rollWeighted([
    { key: "base", weight: 55 },
    { key: "dormant", weight: 28 },
    { key: "awakened", weight: 12 },
    { key: "empowered", weight: 4 },
    { key: "transcendent", weight: 1 },
  ]);
}

async function pickItemBase(args: {
  itemLevel: number;
  category: string;
  slot: string;
}): Promise<ItemBaseRow | null> {
  const { itemLevel, category, slot } = args;

  const [rows]: any = await db.query(
    `
    SELECT
      id,
      name,
      slot,
      item_type,
      armor_weight,
      weapon_class,
      required_level,
      max_level,
      COALESCE(base_attack, 0) AS base_attack,
      COALESCE(base_defense, 0) AS base_defense,
      icon,
      COALESCE(sell_value, 0) AS sell_value
    FROM item_bases
    WHERE is_active = 1
      AND item_type = ?
      AND slot = ?
      AND required_level <= ?
      AND max_level >= ?
    `,
    [category, slot, itemLevel, itemLevel]
  );

  const pool = rows as ItemBaseRow[];
  if (!pool.length) return null;

  return randomFrom(pool);
}

async function getEligibleAffixes(args: {
  base: ItemBaseRow;
  itemLevel: number;
  rarity: LootRarity;
}): Promise<AffixRow[]> {
  const { base, itemLevel, rarity } = args;

  const [rows]: any = await db.query(
    `
    SELECT
      id,
      stat_key,
      label,
      value_type,
      applies_to,
      min_level,
      max_level,
      slot,
      armor_weight,
      rarity_min,
      value_min,
      value_max,
      weight
    FROM item_affixes
    WHERE is_active = 1
      AND min_level <= ?
      AND max_level >= ?
      AND (applies_to = 'any' OR applies_to = ?)
      AND (slot IS NULL OR slot = ?)
      AND (armor_weight IS NULL OR armor_weight = ?)
    `,
    [itemLevel, itemLevel, base.item_type, base.slot, base.armor_weight]
  );

  const all = rows as AffixRow[];
  const weightRule = getArmorWeightRule(base.armor_weight);

  return all
    .filter((affix) => {
      if (affix.rarity_min) {
        return (
          RARITY_ORDER[rarity] >=
          RARITY_ORDER[normalizeRarity(affix.rarity_min)]
        );
      }
      return true;
    })
    .filter((affix) => {
      if (!weightRule?.blockedStat) return true;
      return affix.stat_key !== weightRule.blockedStat;
    });
}

function rollAffixes(
  pool: AffixRow[],
  rarity: LootRarity,
  armorWeight: string | null,
  itemLevel: number
): RolledAffix[] {
  const affixCount = RARITY_CONFIG[rarity].affixCount;

  const selected: RolledAffix[] = [];
  const usedStatKeys = new Set<string>();

  let remainingPool = [...pool];
  const resonantIndex =
    rarity === "transcendent" && affixCount > 0
      ? randomInt(0, affixCount - 1)
      : -1;

  for (let i = 0; i < affixCount; i++) {
    remainingPool = remainingPool.filter((a) => !usedStatKeys.has(a.stat_key));
    if (!remainingPool.length) break;

    const chosen = rollWeighted(
      remainingPool.map((a) => ({
        key: a,
        weight: Math.max(1, a.weight || 1),
      }))
    );

    const isResonant = rarity === "transcendent" && i === resonantIndex;
    const adjustedRange = getAdjustedAffixRange(chosen, armorWeight, itemLevel);

    const rawValue = isResonant
      ? adjustedRange.max
      : randomInt(adjustedRange.min, adjustedRange.max);

    const finalValue = isResonant
      ? Math.max(1, Math.round(rawValue * TRANSCENDENT_RESONANCE_MULTIPLIER))
      : Math.max(1, rawValue);

    selected.push({
      stat: chosen.stat_key,
      label: chosen.label,
      value: finalValue,
      isPercent: chosen.value_type === "percent",
      resonant: isResonant || undefined,
      baseValue: isResonant ? rawValue : undefined,
    });

    usedStatKeys.add(chosen.stat_key);
  }

  return selected;
}

function buildFinalItem(args: {
  base: ItemBaseRow;
  itemLevel: number;
  rarity: LootRarity;
  affixes: RolledAffix[];
}): GeneratedItem {
  const { base, itemLevel, rarity, affixes } = args;

  const rarityLabel = RARITY_LABELS[rarity];
  const name = rarityLabel ? `${rarityLabel} ${base.name}` : base.name;

  const {
    baseAttack,
    baseDefense,
  } = getScaledBaseStats({
    baseAttack: base.base_attack,
    baseDefense: base.base_defense,
    requiredLevel: base.required_level,
    itemLevel,
  });

  const sellValueBase = Number(base.sell_value || 0);
  const sellValue =
    sellValueBase +
    Math.floor(itemLevel * 2) +
    affixes.reduce((sum, a) => sum + a.value, 0) +
    (rarity === "dormant" ? 2 : 0) +
    (rarity === "awakened" ? 5 : 0) +
    (rarity === "empowered" ? 12 : 0) +
    (rarity === "transcendent" ? 25 : 0);

  return {
    itemBaseId: base.id,
    name,
    slot: base.slot,
    itemType: base.item_type,
    armorWeight: base.armor_weight,
    itemLevel,
    rarity,
    baseAttack,
    baseDefense,
    affixes,
    icon: base.icon,
    sellValue,
  };
}

async function saveItemInstance(
  playerId: number,
  item: GeneratedItem,
  sourceType: string = "combat",
  sourceId?: number | null,
  conn?: any
): Promise<SavedItem> {

  const runner =
    conn ?? db;

  const [result]: any =
    await runner.query(
      `
      INSERT INTO player_items (
        player_id,
        item_base_id,
        name,
        item_level,
        rarity,
        is_equipped,
        is_claimed,
        roll_json,
        relic_id,
        source_type,
        source_id
      )
      VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?)
      `,
      [
        playerId,
        item.itemBaseId,
        item.name,
        item.itemLevel,
        mapLootRarityToDb(
          item.rarity
        ),
        JSON.stringify(
          item.affixes
        ),
        item.relicId ?? null,
        sourceType,
        sourceId ?? null
      ]
    );

  return {
    ...item,
    playerItemId:
      Number(
        result.insertId
      )
  };
}

async function getAvailableCategories(itemLevel: number): Promise<string[]> {
  const [rows]: any = await db.query(
    `
    SELECT DISTINCT item_type
    FROM item_bases
    WHERE is_active = 1
      AND required_level <= ?
      AND max_level >= ?
    `,
    [itemLevel, itemLevel]
  );

  return (rows ?? []).map((r: any) => String(r.item_type));
}

function mapLootRarityToDb(rarity: LootRarity): LootRarity {
  return rarity;
}

function normalizeRarity(value: string): LootRarity {
  const v = value.toLowerCase().trim();
  if (
    v === "base" ||
    v === "dormant" ||
    v === "awakened" ||
    v === "empowered" ||
    v === "transcendent" ||
    v === "relic"
  ) {
    return v;
  }
  return "base";
}

function rollChance(chance: number): boolean {
  return Math.random() < chance;
}

function randomInt(min: number, max: number): number {
  const lo = Math.ceil(min);
  const hi = Math.floor(max);
  return Math.floor(Math.random() * (hi - lo + 1)) + lo;
}

function randomFrom<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function rollWeighted<T>(entries: readonly { key: T; weight: number }[]): T {
  if (!entries.length) {
    throw new Error("rollWeighted called with empty entries array");
  }

  const total = entries.reduce((sum, e) => sum + Math.max(0, e.weight), 0);

  if (total <= 0) {
    return entries[0].key;
  }

  let roll = Math.random() * total;

  for (const entry of entries) {
    roll -= Math.max(0, entry.weight);
    if (roll <= 0) return entry.key;
  }

  return entries[entries.length - 1].key;
}


export async function generateLootPreviewFromBaseItem(args: {
  baseItemId: number;
  itemLevel: number;
  rarityOverride?: LootRarity;
  conn?: any;
}): Promise<GeneratedItem | null> {
  const {
    baseItemId,
    itemLevel,
  } = args;

  const runner =
    args.conn ?? db;

  const [rows]: any =
    await runner.query(
      `
        SELECT
          id,
          name,
          slot,
          item_type,
          armor_weight,
          weapon_class,
          required_level,
          max_level,
          COALESCE(base_attack, 0) AS base_attack,
          COALESCE(base_defense, 0) AS base_defense,
          icon,
          COALESCE(sell_value, 0) AS sell_value

        FROM item_bases

        WHERE id = ?
          AND is_active = 1
          AND required_level <= ?
          AND max_level >= ?

        LIMIT 1
      `,
      [
        baseItemId,
        itemLevel,
        itemLevel,
      ],
    );

  const base =
    rows?.[0] as
      | ItemBaseRow
      | undefined;

  if (!base) {
    return null;
  }

  const rarity =
    args.rarityOverride ??
    rollShopRarity();

  if (rarity === "relic") {
    // Explicit relic preview; undefined if this base has no relic definition.
    return buildRelicItem(base, itemLevel, runner);
  }

  const affixPool =
    await getEligibleAffixes({
      base,
      itemLevel,
      rarity,
    });

  const affixes =
    rollAffixes(
      affixPool,
      rarity,
      base.armor_weight,
      itemLevel,
    );

  return buildFinalItem({
    base,
    itemLevel,
    rarity,
    affixes,
  });
}

export async function generateLootFromBaseItem(args: {
  playerId: number;
  baseItemId: number;
  itemLevel: number;
  sourceType?: string;
  sourceId?: number | null;
  isClaimed?: boolean;
  rarityOverride?: LootRarity;
  conn?: any;
}): Promise<SavedItem | null> {
  const runner =
    args.conn ?? db;

  const item =
    await generateLootPreviewFromBaseItem({
      baseItemId:
        args.baseItemId,
      itemLevel:
        args.itemLevel,
      rarityOverride:
        args.rarityOverride,
      conn:
        args.conn,
    });

  if (!item) {
    return null;
  }

  const saved =
    await saveItemInstance(
      args.playerId,
      item,
      args.sourceType ??
        "shop",
      args.sourceId ??
        null,
      args.conn,
    );

  if (args.isClaimed) {
    await runner.query(
      `
        UPDATE player_items
        SET is_claimed = 1
        WHERE id = ?
      `,
      [
        saved.playerItemId
      ],
    );
  }

  return saved;
}


/**
 * Persist an already-rolled equipment reward without rerolling its affixes.
 * Dungeon completion chests store GeneratedItem snapshots at completion time
 * and claim those exact snapshots later, within the claim transaction.
 */
export async function savePreRolledLootFromBaseItem(args: {
  playerId: number;
  item: GeneratedItem;
  sourceType?: string;
  sourceId?: number | null;
  isClaimed?: boolean;
  conn?: any;
}): Promise<SavedItem> {
  const runner = args.conn ?? db;
  const item = args.item;

  if (!item || !Number.isInteger(Number(item.itemBaseId)) || Number(item.itemBaseId) <= 0) {
    throw new Error("Invalid pre-rolled equipment reward.");
  }

  const saved = await saveItemInstance(
    args.playerId,
    item,
    args.sourceType ?? "dungeon",
    args.sourceId ?? null,
    args.conn
  );

  if (args.isClaimed) {
    await runner.query(
      `UPDATE player_items SET is_claimed = 1 WHERE id = ?`,
      [saved.playerItemId]
    );
  }

  return saved;
}

export async function rollWorldEquipment(creature: Creature, lootMult=1, forceDrop=false): Promise<GeneratedItem|null> {
  const gearDropChance = Math.min(
    1,
    forceDrop ? 1 : getGearDropChance(creature) * lootMult
  );
  if (!rollChance(gearDropChance)) {
    return null;
  }

  const itemLevel = pickItemLevel(creature);
  const availableCategories = await getAvailableCategories(itemLevel);

  const filteredWeights = CATEGORY_WEIGHTS.filter((c) =>
    availableCategories.includes(c.key)
  );

  if (!filteredWeights.length) {
    return null;
  }

  const category = rollWeighted(filteredWeights);
  const slot = rollWeighted(
    SLOT_WEIGHTS_BY_CATEGORY[category] || [{ key: "chest", weight: 100 }]
  );
  const rarity = rollRarity(creature);


  let base = await pickItemBase({
    itemLevel,
    category,
    slot,
  });

  if (!base) {
    for (const c of filteredWeights) {
      for (const sl of SLOT_WEIGHTS_BY_CATEGORY[c.key] || []) {
        base = await pickItemBase({itemLevel, category:c.key, slot:sl.key});
        if (base) break;
      }
      if (base) break;
    }
    if (!base) return null;
  }

  // Relics are a separate roll and never dilute the normal rarity weights.
  // No relic definition on this base means ordinary loot proceeds unchanged.
  const relicItem = rollChance(RELIC_CHANCE_PER_GEAR_DROP)
    ? await buildRelicItem(base, itemLevel, db)
    : null;
  if (relicItem) {
    return relicItem;
  }

  const affixPool = await getEligibleAffixes({
    base,
    itemLevel,
    rarity,
  });

  const affixes = rollAffixes(affixPool, rarity, base.armor_weight, itemLevel);

  const item = buildFinalItem({
    base,
    itemLevel,
    rarity,
    affixes,
  });

return item;
}
