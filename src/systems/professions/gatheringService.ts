import {herbQuality,HerbSession} from '../minigames/herbalism';
import {woodQuality,WoodSession} from '../minigames/woodcutting';
import {miningQuality,MiningSession} from '../minigames/mining';
// src/services/gatheringService.ts
import { db } from "../../db/index";
import { hasInventorySpace } from "../inventory/inventoryCapacityService";
import { addItemWithConn, DEFAULT_MAX_STACK_SIZE } from "../inventory/inventoryService";

type GatherResult = {
  success: true;
  nodeName: string;
  professionName: string;
  gatherTimeMs: number;
  xpGained: number;
  gatheredItems: {
    itemId: number;
    name: string;
    quantity: number;
    materialGrade?: "blemished" | "standard" | "pristine";
  }[];
  leveledUp?: boolean;
  newLevel?: number;
  levelsGained?: number;
};

type MaterialGrade = "blemished" | "standard" | "pristine";
const gradeToQuality = (grade?: MaterialGrade): 0 | 1 | 2 =>
  grade === "blemished" ? 0 : grade === "pristine" ? 2 : 1;

async function countNewGatheringSlots(
  conn: any,
  playerId: number,
  rewards: GatherResult["gatheredItems"]
) {
  if (!rewards.length) return 0;

  const neededByItem = new Map<string, { itemId: number; quality: number; quantity: number }>();

  for (const reward of rewards) {
    const itemId = Number(reward.itemId);
    const qty = Math.max(1, Number(reward.quantity || 1));

    if (!itemId) continue;

    const quality = gradeToQuality(reward.materialGrade);
    const key = `${itemId}:${quality}`;
    const prior = neededByItem.get(key);
    neededByItem.set(key, { itemId, quality, quantity: (prior?.quantity || 0) + qty });
  }

  let newSlotsNeeded = 0;

  for (const { itemId, quality, quantity: qtyNeeded } of neededByItem.values()) {
    const [stackRows]: any = await conn.query(
      `
      SELECT quantity
      FROM inventory
      WHERE player_id = ?
        AND item_id = ?
        AND material_quality = ?
        AND player_item_id IS NULL
        AND equipped = 0
        AND randid IS NULL
        AND durability IS NULL
      ORDER BY inventory_id ASC
      FOR UPDATE
      `,
      [playerId, itemId, quality]
    );

    let remaining = qtyNeeded;

    for (const stack of stackRows) {
      const currentQty = Math.max(0, Number(stack.quantity || 0));
      const room = Math.max(0, DEFAULT_MAX_STACK_SIZE - currentQty);

      if (room <= 0) continue;

      const addedToExisting = Math.min(room, remaining);
      remaining -= addedToExisting;

      if (remaining <= 0) break;
    }

    if (remaining > 0) {
      newSlotsNeeded += Math.ceil(remaining / DEFAULT_MAX_STACK_SIZE);
    }
  }

  return newSlotsNeeded;
}

function professionToolColumn(professionName: string) {
  switch (professionName.toLowerCase()) {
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

function professionToolType(professionName: string) {
  switch (professionName.toLowerCase()) {
    case "mining":
      return "mining_tool";
    case "herbalism":
      return "herbalism_tool";
    case "woodcutting":
      return "woodcutting_tool";
    case "fishing":
      return "fishing_tool";
    default:
      return null;
  }
}

function professionXpNeeded(level: number) {
  return Math.floor(50 + level * level * 25);
}


export async function gatherNode(playerId: number, spawnedNodeId: number, seamless?: { valid: () => boolean; bonusFish?: boolean; mining?: MiningSession; wood?: WoodSession; herb?: HerbSession }): Promise<GatherResult> {
  const conn = await db.getConnection();

  try {
    await conn.beginTransaction();

    const [playerRows]: any = await conn.query(
      `SELECT id, map_x, map_y,
              equip_tool_mining_inventory_id,
              equip_tool_herbalism_inventory_id,
              equip_tool_woodcutting_inventory_id,
              equip_tool_fishing_inventory_id
       FROM players
       WHERE id = ?
       FOR UPDATE`,
      [playerId]
    );

    if (!playerRows.length) {
      throw new Error("player_not_found");
    }

    const player = playerRows[0];

    const [nodeRows]: any = seamless ? await conn.query(`SELECT rn.id AS nodeId,rn.name AS nodeName,rn.required_level,rn.base_xp,rn.base_gather_time_ms,p.id AS professionId,p.name AS professionName FROM resource_nodes rn JOIN professions p ON p.id=rn.profession_id WHERE rn.id=?`,[spawnedNodeId]) : await conn.query(
      `
      SELECT
        srn.id AS spawnedNodeId,
        srn.map_x,
        srn.map_y,
        srn.remaining_uses,

        rn.id AS nodeId,
        rn.name AS nodeName,
        rn.required_level,
        rn.base_xp,
        rn.base_gather_time_ms,

        p.id AS professionId,
        p.name AS professionName,

        a.xp_multiplier,
        a.yield_multiplier
      FROM spawned_resource_nodes srn
      JOIN resource_nodes rn ON rn.id = srn.node_id
      JOIN professions p ON p.id = rn.profession_id
      LEFT JOIN resource_node_affixes a ON a.id = srn.affix_id
      WHERE srn.id = ?
        AND srn.player_id = ?
        AND srn.remaining_uses > 0
        AND (srn.despawns_at IS NULL OR srn.despawns_at > NOW())
      FOR UPDATE
      `,
      [spawnedNodeId, playerId]
    );

    if (!nodeRows.length) {
      throw new Error("node_not_found_or_expired");
    }

    const node = nodeRows[0];

    const distance =
      Math.abs(Number(player.map_x) - Number(node.map_x)) +
      Math.abs(Number(player.map_y) - Number(node.map_y));

    if (seamless ? !seamless.valid() : distance > 0) {
      throw new Error("too_far_from_node");
    }

    const toolColumn = professionToolColumn(node.professionName);
    const requiredToolType = professionToolType(node.professionName);

    if (!toolColumn || !requiredToolType) {
      throw new Error("invalid_profession_tool_type");
    }

    const equippedToolInventoryId = player[toolColumn];

    if (!equippedToolInventoryId) {
      throw new Error("missing_gathering_tool");
    }

    const [toolRows]: any = await conn.query(
      `
      SELECT
        inv.inventory_id,
        inv.player_id,
        inv.item_id,
        i.name,
        i.item_type
      FROM inventory inv
      JOIN items i ON i.id = inv.item_id
      WHERE inv.inventory_id = ?
        AND inv.player_id = ?
        AND i.item_type = ?
      LIMIT 1
      `,
      [equippedToolInventoryId, playerId, requiredToolType]
    );

    if (!toolRows.length) {
      throw new Error("invalid_gathering_tool");
    }

    const [professionRows]: any = await conn.query(
      `
      SELECT level, experience
      FROM player_professions
      WHERE player_id = ? AND profession_id = ?
      FOR UPDATE
      `,
      [playerId, node.professionId]
    );

    let professionLevel = 1;
    let professionExperience = 0;

    if (!professionRows.length) {
      await conn.query(
        `
        INSERT INTO player_professions
        (player_id, profession_id, level, experience, is_specialized)
        VALUES (?, ?, 1, 0, 0)
        `,
        [playerId, node.professionId]
      );
    } else {
      professionLevel = Number(professionRows[0].level);
      professionExperience = Number(professionRows[0].experience);
    }

    if (professionLevel < Number(node.required_level)) {
      throw new Error("profession_level_too_low");
    }

    const [dropRows]: any = await conn.query(
      `
      SELECT
        rnd.item_id,
        rnd.min_quantity,
        rnd.max_quantity,
        rnd.drop_chance,
        i.name AS itemName
      FROM resource_node_drops rnd
      JOIN items i ON i.id = rnd.item_id
      WHERE rnd.node_id = ?
      `,
      [node.nodeId]
    );

    // During migration the mapping identifies which resource IDs are graded.
    // Award only the base item ID; quality lives on the inventory stack.
    // Also handle legacy drop rows pointing at a variant ID.
    const dropIds = [...new Set(dropRows.map((row: any) => Number(row.item_id)))];
    const gradedBaseByItem = new Map<number, number>();
    if (dropIds.length) {
      const placeholders = dropIds.map(() => "?").join(",");
      const [gradeRows]: any = await conn.query(
        `SELECT item_id, base_item_id FROM crafting_material_grades
         WHERE item_id IN (${placeholders}) OR base_item_id IN (${placeholders})`,
        [...dropIds, ...dropIds]
      );
      for (const row of gradeRows) {
        gradedBaseByItem.set(Number(row.item_id), Number(row.base_item_id));
        gradedBaseByItem.set(Number(row.base_item_id), Number(row.base_item_id));
      }
    }

    const mining = String(node.professionName).toLowerCase() === 'mining';
    if (mining && seamless && seamless.mining?.phase !== 'won') throw new Error('mining_requires_completed_session');
    const wood = String(node.professionName).toLowerCase() === 'woodcutting';
    if (wood && seamless && seamless.wood?.phase !== 'won') throw new Error('woodcutting_requires_completed_session');
    const herb = String(node.professionName).toLowerCase() === 'herbalism';
    if (herb && seamless && seamless.herb?.phase !== 'won') throw new Error('herbalism_requires_completed_session');
    const qualityScore = herb && seamless?.herb ? herbQuality(seamless.herb, professionLevel, Number(node.required_level)) : wood && seamless?.wood ? woodQuality(seamless.wood, professionLevel, Number(node.required_level)) : mining && seamless?.mining ? miningQuality(seamless.mining, professionLevel, Number(node.required_level)) : null;
    const gatheredItems: GatherResult["gatheredItems"] = [];
    const yieldMultiplier = Number(node.yield_multiplier ?? 1);

    // Fishing uses one weighted catch, not independent gathering drop rolls.
    const fishing = String(node.professionName).toLowerCase() === "fishing";
    if (fishing && !seamless) throw new Error("fishing_requires_world_session");
    let selectedDrops = dropRows;
    if (fishing) {
      const weights = dropRows.filter((d: any) => Number(d.drop_chance) > 0);
      const total = weights.reduce((sum: number, d: any) => sum + Number(d.drop_chance), 0);
      if (!total) throw new Error("fishing_pool_has_no_catches");
      let roll = Math.random() * total;
      selectedDrops = [weights.find((d: any) => (roll -= Number(d.drop_chance)) < 0) || weights[weights.length - 1]];
    }
    for (const drop of selectedDrops) {
      if (fishing || Math.random() <= Number(drop.drop_chance)) {
        const min = Number(drop.min_quantity);
        const max = Number(drop.max_quantity);
        const baseQty = Math.floor(Math.random() * (max - min + 1)) + min;
        const quantity = Math.max(1, Math.floor(baseQty * yieldMultiplier)) + (fishing && seamless?.bonusFish ? 1 : 0) + (wood && seamless?.wood && seamless.wood.score >= 2.6 && Number(drop.drop_chance) >= 1 ? 1 : 0) + (herb && seamless?.herb?.score === 3 && Number(drop.drop_chance) >= 1 ? 1 : 0);

        const baseId = gradedBaseByItem.get(Number(drop.item_id));
        if (!baseId) {
          gatheredItems.push({
            itemId: Number(drop.item_id),
            name: drop.itemName,
            quantity,
          });
        } else {
          const gradeCounts = { blemished: 0, standard: 0, pristine: 0 };
          for (let n = 0; n < quantity; n++) {
            const roll = Math.random();
            if (roll < (qualityScore === null ? .50 : .65*(1-qualityScore))) gradeCounts.blemished++;
            else if (roll < (qualityScore === null ? .85 : 1-.65*qualityScore)) gradeCounts.standard++;
            else gradeCounts.pristine++;
          }
          for (const grade of ["blemished", "standard", "pristine"] as const) {
            const amount = gradeCounts[grade];
            if (!amount) continue;
            gatheredItems.push({
              itemId: baseId,
              name: `${grade === "standard" ? "" : grade === "blemished" ? "Blemished " : "Pristine "}${drop.itemName.replace(/^(Blemished|Pristine) /, "")}`,
              quantity: amount,
              materialGrade: grade,
            });
          }
        }
      }
    }

    const slotsNeeded = await countNewGatheringSlots(conn, playerId, gatheredItems);
    const space = await hasInventorySpace(playerId, slotsNeeded);

    if (!space.hasSpace) {
      throw new Error(`inventory_full:${space.used}:${space.capacity}`);
    }

    for (const item of gatheredItems) {
      await addItemWithConn(conn, playerId, item.itemId, item.quantity, gradeToQuality(item.materialGrade));
    }

    let xpGained = Math.floor(Number(node.base_xp) * Number(node.xp_multiplier ?? 1));
    professionExperience += xpGained;

    let levelsGained = 0;

    while (professionExperience >= professionXpNeeded(professionLevel)) {
      professionExperience -= professionXpNeeded(professionLevel);
      professionLevel += 1;
      levelsGained += 1;
    }

    await conn.query(
      `
      UPDATE player_professions
      SET level = ?, experience = ?
      WHERE player_id = ? AND profession_id = ?
      `,
      [professionLevel, professionExperience, playerId, node.professionId]
    );

    if (!seamless) {
    await conn.query(
      `
      UPDATE spawned_resource_nodes
      SET remaining_uses = remaining_uses - 1
      WHERE id = ?
      `,
      [spawnedNodeId]
    );

    await conn.query(
      `
      DELETE FROM spawned_resource_nodes
      WHERE id = ? AND remaining_uses <= 0
      `,
      [spawnedNodeId]
    );

    }
    if (seamless && !seamless.valid()) throw new Error("gathering_interrupted");
    await conn.commit();

    return {
      success: true,
      nodeName: node.nodeName,
      professionName: node.professionName,
      gatherTimeMs: Number(node.base_gather_time_ms || 1800),
      xpGained,
      gatheredItems,
      ...(levelsGained > 0
        ? {
            leveledUp: true,
            newLevel: professionLevel,
            levelsGained,
          }
        : {}),
    }
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}