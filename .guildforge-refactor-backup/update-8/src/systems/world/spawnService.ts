// services/spawnService.ts

import { db } from "../../db/index";
import { recordCreatureSeen } from "../players/bestiaryService";

// Halloween 2026 seasonal event switch. Set to false to immediately stop
// new Hallowed creatures from spawning without removing event data/rewards.
const HALLOWED_EVENT_ACTIVE = false;
const HALLOWED_SPAWN_CHANCE = 0.10;
const HALLOWED_HP_MULT = 1.15;
const HALLOWED_ATTACK_MULT = 1.10;

const regionalCache = new Map<number,{until:number,rows:any[]}>();
async function regionalCandidates(regionId:number) {
 const cached=regionalCache.get(regionId);
 if(cached && cached.until>Date.now()) return cached.rows;
 const [rows]:any=await db.query(`SELECT c.*, c.image AS img, csr.spawn_weight AS regional_weight FROM creature_spawn_regions csr JOIN creatures c ON c.id=csr.creature_id WHERE csr.region_id=? AND csr.enabled=1 AND csr.spawn_weight>0 AND c.spawn_context IN ('world','both')`,[regionId]);
 regionalCache.set(regionId,{until:Date.now()+60000,rows});return rows;
}
export async function trySpawnEnemy(
  playerId: number,
  mapX: number | null,
  mapY: number | null,
  terrain: string,
  regionId?: number
) {
  // 1) Do not spawn another creature while the player has an active encounter.
  const [[existing]]: any = await db.query(
    `
    SELECT id
    FROM player_creatures
    WHERE player_id = ?
    LIMIT 1
    `,
    [playerId]
  );

  if (existing) return null;

  // 2) Load the region's level range from the player's current tile.
  const [[tile]]: any = regionId ? await db.query("SELECT level_min,level_max FROM regions WHERE id=?",[regionId]) : await db.query(
    `
    SELECT
      COALESCE(r.level_min, 1) AS level_min,
      COALESCE(r.level_max, 1) AS level_max
    FROM world_map wm
    LEFT JOIN regions r ON r.id = wm.region_id
    WHERE wm.x = ?
      AND wm.y = ?
    LIMIT 1
    `,
    [mapX, mapY]
  );

  if (!tile) return null;

  const zoneMin = Math.max(1, Number(tile.level_min) || 1);
  const zoneMax = Math.max(zoneMin, Number(tile.level_max) || zoneMin);

  // 3) Load the player's level for soft spawn weighting.
  const [[player]]: any = await db.query(
    `
    SELECT level
    FROM players
    WHERE id = ?
    LIMIT 1
    `,
    [playerId]
  );

  const playerLevel = Math.max(1, Number(player?.level) || 1);

  // 4) Load every terrain-compatible creature within the region's level band.
  //
  // Player level does not exclude creatures. It only slightly influences
  // their final spawn weight below.
const [candidates]: any = regionId ? [await regionalCandidates(regionId)] : await db.query(
  `
    SELECT
      c.*,
      ca.img AS img
    FROM creatures c
    LEFT JOIN creature_archetypes ca
      ON ca.id = c.archetype_id
    WHERE (c.terrain = ? OR c.terrain = 'any')
      AND c.level BETWEEN ? AND ?
      AND c.spawn_context IN ('world', 'both')
      AND COALESCE(c.base_spawn_chance, 0) > 0
  `,
  [terrain, zoneMin, zoneMax]
);

if (!candidates.length) return null;

// Load creature IDs required by active, unfinished kill quests.
// Load creatures relevant to the player's unfinished quest objectives.
//
// This includes:
// 1. Creatures directly required by KILL objectives.
// 2. Creatures that drop an item required by an objective.
const [questCreatureRows]: any = await db.query(
  `
  SELECT DISTINCT relevant_creatures.creature_id
  FROM (
    SELECT
      qo.target_creature_id AS creature_id
    FROM player_quests pq
    INNER JOIN player_quest_objectives pqo
      ON pqo.player_quest_id = pq.id
    INNER JOIN quest_objectives qo
      ON qo.id = pqo.objective_id
    WHERE pq.player_id = ?
      AND qo.type = 'KILL'
      AND qo.target_creature_id IS NOT NULL
      AND pqo.is_complete = 0

    UNION

    SELECT
      cli.creature_id
    FROM player_quests pq
    INNER JOIN player_quest_objectives pqo
      ON pqo.player_quest_id = pq.id
    INNER JOIN quest_objectives qo
      ON qo.id = pqo.objective_id
    INNER JOIN creature_loot_items cli
      ON cli.item_id = qo.target_item_id
    WHERE pq.player_id = ?
      AND qo.target_item_id IS NOT NULL
      AND pqo.is_complete = 0
  ) AS relevant_creatures
  WHERE relevant_creatures.creature_id IS NOT NULL
  `,
  [playerId, playerId]
);

const questCreatureIds = new Set<number>(
  questCreatureRows.map((row: any) => Number(row.creature_id))
);

function getLevelWeight(creatureLevel: number) {
  const diff = Math.abs(creatureLevel - playerLevel);

  if (diff === 0) return 1.25;
  if (diff === 1) return 1.15;
  if (diff === 2) return 1.0;
  if (diff === 3) return 0.85;

  return 0.7;
}

const QUEST_SPAWN_MULTIPLIER = 1.5;

const weightedCandidates = candidates.map((creature: any) => {
  const rawSpawnChance = Number(creature.regional_weight ?? creature.base_spawn_chance);

  const baseWeight =
    Number.isFinite(rawSpawnChance) && rawSpawnChance > 0
      ? rawSpawnChance
      : 0;

  const levelWeight = getLevelWeight(Number(creature.level));

  const questWeight = questCreatureIds.has(Number(creature.id))
    ? QUEST_SPAWN_MULTIPLIER
    : 1;

  return {
    ...creature,
    finalSpawnWeight: baseWeight * levelWeight * questWeight
  };
});

  const totalWeight = weightedCandidates.reduce(
    (sum: number, creature: any) =>
      sum + Number(creature.finalSpawnWeight || 0),
    0
  );

  let chosen: any = null;

  if (totalWeight <= 0) {
    chosen =
      weightedCandidates[
        Math.floor(Math.random() * weightedCandidates.length)
      ];
  } else {
    let roll = Math.random() * totalWeight;

    for (const creature of weightedCandidates) {
      roll -= Number(creature.finalSpawnWeight || 0);

      if (roll <= 0) {
        chosen = creature;
        break;
      }
    }

    if (!chosen) {
      chosen = weightedCandidates[weightedCandidates.length - 1];
    }
  }

  // 6) Roll the active seasonal variant before ordinary creature affixes.
  // Halloween 2026: Hallowed creatures are intentionally mutually exclusive
  // with ordinary creature affixes so their identity/rewards remain clear.
  const isHallowed =
    HALLOWED_EVENT_ACTIVE &&
    Math.random() < HALLOWED_SPAWN_CHANCE;

  let affix: any = null;
  const affixSpawnChance = 0.12;

  if (!isHallowed && Math.random() < affixSpawnChance) {
    const [affixes]: any = await db.query(
      `
      SELECT *
      FROM creature_affixes
      ORDER BY RAND() * spawn_weight DESC
      LIMIT 1
      `
    );

    affix = affixes?.[0] || null;
  }

  const hpMult = isHallowed ? HALLOWED_HP_MULT : (affix ? Number(affix.hp_mult || 1) : 1);
  const attackMult = isHallowed ? HALLOWED_ATTACK_MULT : (affix ? Number(affix.attack_mult || 1) : 1);
  const defenseMult = affix ? Number(affix.defense_mult || 1) : 1;
  const speedMult = affix ? Number(affix.speed_mult || 1) : 1;

  const spawnedHp = Math.floor(Number(chosen.maxhp) * hpMult);
  const finalAttack = Math.floor(Number(chosen.attack) * attackMult);
  const finalDefense = Math.floor(Number(chosen.defense) * defenseMult);
  const finalAgility = Math.floor(Number(chosen.agility) * speedMult);

  // 7) Create the player's active encounter.
  await db.query(
    `
    INSERT INTO player_creatures
      (player_id, creature_id, affix_id, hp, map_x, map_y, seasonal_variant, world_region_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `,
    [
      playerId,
      chosen.id,
      affix?.id || null,
      spawnedHp,
      mapX,
      mapY,
      isHallowed ? 'HALLOWED' : null, regionId ?? null
    ]
  );

  await recordCreatureSeen(
    playerId,
    chosen.id,
    affix?.id || null
  );

  const displayName = isHallowed
    ? `Hallowed ${chosen.name}`
    : affix
      ? `${affix.name} ${chosen.name}`
      : chosen.name;

  return {
    id: chosen.id,
    name: displayName,
    baseName: chosen.name,

    affix: affix
      ? {
          id: affix.id,
          name: affix.name,
          rarity: affix.rarity,
          description: affix.description,

          hpMult,
          attackMult,
          defenseMult,
          speedMult,

          xpMult: Number(affix.xp_mult || 1),
          goldMult: Number(affix.gold_mult || 1),
          lootMult: Number(affix.loot_mult || 1)
        }
      : null,

    level: chosen.level,
    description: chosen.description,

    hp: spawnedHp,
    maxHP: spawnedHp,
    maxhp: spawnedHp,

    img:
      chosen.img ||
      chosen.creatureimage ||
      chosen.image ||
      "/images/default_creature.png",

    attack: finalAttack,
    defense: finalDefense,
    agility: finalAgility,
    crit: chosen.crit,

    creatureId: chosen.id,
    affixId: affix?.id || null,
    seasonalVariant: isHallowed ? 'HALLOWED' : null,
    isHallowed,

    zoneMin,
    zoneMax
  };
}

/**
 * Create a world-combat encounter for an exact creature selected by
 * an active world-event spawn.
 *
 * Event creatures do not use the normal random candidate pool and do
 * not roll creature affixes. This keeps the event definition authoritative.
 *
 * The eventSpawnId is returned to the client as encounter metadata. The
 * persistent completion lookup can also use creature_id + map_x/map_y,
 * so this does not require changing player_creatures yet.
 */
export async function spawnSpecificWorldEventEnemy(
  playerId: number,
  mapX: number,
  mapY: number,
  creatureId: number,
  eventSpawnId: number
) {
  // Never replace an encounter the player already has.
  const [[existing]]: any = await db.query(
    `
      SELECT id
      FROM player_creatures
      WHERE player_id = ?
      LIMIT 1
    `,
    [playerId]
  );

  if (existing) {
    return null;
  }

  // Validate that this exact active event spawn still exists on this tile
  // and still points at the requested creature.
  const [[eventSpawn]]: any = await db.query(
    `
      SELECT
        aws.id,
        aws.spawn_type,
        aws.target_id
      FROM active_world_event_spawns aws
      JOIN active_world_events awe
        ON awe.id = aws.active_event_id
      WHERE aws.id = ?
        AND aws.x = ?
        AND aws.y = ?
        AND aws.target_id = ?
        AND aws.state = 'ACTIVE'
        AND aws.removed_at IS NULL
        AND awe.status = 'ACTIVE'
      LIMIT 1
    `,
    [
      eventSpawnId,
      mapX,
      mapY,
      creatureId
    ]
  );

  if (!eventSpawn) {
    return null;
  }

  const spawnType =
    String(eventSpawn.spawn_type || "")
      .toUpperCase();

  if (
    spawnType !== "CREATURE" &&
    spawnType !== "BOSS"
  ) {
    return null;
  }

  // Load the exact creature. base_spawn_chance is deliberately irrelevant.
  const [[creature]]: any = await db.query(
    `
      SELECT
        c.*,
        ca.img AS archetype_img
      FROM creatures c
      LEFT JOIN creature_archetypes ca
        ON ca.id = c.archetype_id
      WHERE c.id = ?
      LIMIT 1
    `,
    [creatureId]
  );

  if (!creature) {
    console.warn(
      "World-event spawn references missing creature:",
      {
        eventSpawnId,
        creatureId
      }
    );

    return null;
  }

  const spawnedHp =
    Math.max(
      1,
      Number(creature.maxhp) || 1
    );

  // Event creatures intentionally receive no random affix.
  await db.query(
    `
      INSERT INTO player_creatures
        (
          player_id,
          creature_id,
          affix_id,
          hp,
          map_x,
          map_y
        )
      VALUES (?, ?, NULL, ?, ?, ?)
    `,
    [
      playerId,
      creatureId,
      spawnedHp,
      mapX,
      mapY
    ]
  );

  await recordCreatureSeen(
    playerId,
    creatureId,
    null
  );

  return {
    id: Number(creature.id),
    name: String(creature.name),
    baseName: String(creature.name),

    affix: null,

    level: Number(creature.level),
    description:
      creature.description ?? null,

    hp: spawnedHp,
    maxHP: spawnedHp,
    maxhp: spawnedHp,

    img:
      creature.archetype_img ||
      creature.creatureimage ||
      creature.image ||
      "/images/default_creature.png",

    attack:
      Number(creature.attack),

    defense:
      Number(creature.defense),

    agility:
      Number(creature.agility || 0),

    crit:
      Number(creature.crit || 0),

    creatureId:
      Number(creature.id),

    affixId: null,

    isWorldEventEncounter: true,
    worldEventSpawnId:
      Number(eventSpawnId),

    worldEventSpawnType:
      spawnType
  };
}
