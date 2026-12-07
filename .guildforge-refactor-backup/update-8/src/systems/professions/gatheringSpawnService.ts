import { db } from "../../db/index";

// Keep encounter frequency unchanged while fixing resource selection.
// Tune this separately after playtesting; called once per movement attempt.
const RESOURCE_SPAWN_CHANCE = 0.015;
const NODE_DESPAWN_MINUTES = 4;
const MAX_ACTIVE_NODES_PER_PLAYER = 5;
const SPAWN_RANGE = 2;

const BLOCKED_TERRAINS = ["town", "water", "dungeon", "road"];

type Candidate = {
  id: number;
  name: string;
  base_spawn_chance: string | number;
  rarity: string;
};

type EligibleTile = {
  x: number;
  y: number;
  terrain: string;
  region_id: number;
};

export async function cleanupExpiredResourceNodes() {
  await db.query(`
    DELETE FROM spawned_resource_nodes
    WHERE despawns_at IS NOT NULL AND despawns_at <= NOW()
  `);
}

function weightedChoice<T>(items: T[], getWeight: (item: T) => number): T | null {
  const weighted = items.map((item) => ({ item, weight: Math.max(0, getWeight(item)) }))
    .filter(({ weight }) => Number.isFinite(weight) && weight > 0);
  const total = weighted.reduce((sum, entry) => sum + entry.weight, 0);
  if (total <= 0) return null;
  let roll = Math.random() * total;
  for (const entry of weighted) {
    roll -= entry.weight;
    if (roll < 0) return entry.item;
  }
  return weighted[weighted.length - 1].item;
}

async function rollResourceAffixId(): Promise<number | null> {
  if (Math.random() >= 0.25) return null;
  const [rows]: any = await db.query(
    `SELECT id, spawn_weight FROM resource_node_affixes WHERE spawn_weight > 0`
  );
  const chosen = weightedChoice(rows, (row: any) => Number(row.spawn_weight));
  return chosen ? Number(chosen.id) : null;
}

async function eligibleNodesForTile(tile: EligibleTile): Promise<Candidate[]> {
  // resource_nodes.terrain may be a single terrain or a comma-separated list.
  // Empty/NULL, 'any', and 'all' are treated as unrestricted for legacy nodes.
  const [rows]: any = await db.query(
    `SELECT DISTINCT rn.id, rn.name, rn.base_spawn_chance, rn.rarity
       FROM resource_nodes rn
       JOIN resource_node_regions rnr ON rnr.node_id = rn.id
      WHERE rnr.region_id = ?
        AND rn.base_spawn_chance > 0
        AND (
          rn.terrain IS NULL OR TRIM(rn.terrain) = ''
          OR LOWER(TRIM(rn.terrain)) IN ('any', 'all')
          OR FIND_IN_SET(?, REPLACE(LOWER(rn.terrain), ' ', '')) > 0
        )`,
    [tile.region_id, tile.terrain.toLowerCase()]
  );
  return rows;
}

export async function maybeSpawnResourceNodeForPlayer(playerId: number) {
  if (Math.random() >= RESOURCE_SPAWN_CHANCE) return null;

  const [[player]]: any = await db.query(
    `SELECT id, map_x, map_y FROM players WHERE id = ?`, [playerId]
  );
  if (!player) return null;

  await cleanupExpiredResourceNodes();
  const [[activeCount]]: any = await db.query(
    `SELECT COUNT(*) AS count FROM spawned_resource_nodes
      WHERE player_id = ? AND remaining_uses > 0
        AND (despawns_at IS NULL OR despawns_at > NOW())`, [playerId]
  );
  if (Number(activeCount.count) >= MAX_ACTIVE_NODES_PER_PLAYER) return null;

  const placeholders = BLOCKED_TERRAINS.map(() => "?").join(",");
  const [tiles]: any = await db.query(
    `SELECT x, y, terrain, region_id FROM world_map
      WHERE x BETWEEN ? AND ? AND y BETWEEN ? AND ?
        AND region_id IS NOT NULL
        AND terrain NOT IN (${placeholders})
      ORDER BY RAND()`,
    [player.map_x - SPAWN_RANGE, player.map_x + SPAWN_RANGE,
      player.map_y - SPAWN_RANGE, player.map_y + SPAWN_RANGE,
      ...BLOCKED_TERRAINS]
  );

  // Pick a valid tile, then a node weighted by its base_spawn_chance.
  // Prevents the previous behavior where every node had equal odds.
  for (const tile of tiles as EligibleTile[]) {
    const nodes = await eligibleNodesForTile(tile);
    const node = weightedChoice(nodes, (n) => Number(n.base_spawn_chance));
    if (!node) continue;

    const affixId = await rollResourceAffixId();
    const remainingUses = Math.floor(Math.random() * 3) + 1;
    const [result]: any = await db.query(
      `INSERT INTO spawned_resource_nodes
       (player_id, node_id, affix_id, map_x, map_y, despawns_at, remaining_uses)
       VALUES (?, ?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? MINUTE), ?)`,
      [playerId, node.id, affixId, tile.x, tile.y, NODE_DESPAWN_MINUTES, remainingUses]
    );
    return {
      spawnedNodeId: result.insertId,
      nodeName: node.name,
      map_x: tile.x,
      map_y: tile.y,
    };
  }
  return null;
}
