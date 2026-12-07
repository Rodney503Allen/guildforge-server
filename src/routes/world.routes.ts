import { interactWithPuzzleNode } from "../systems/quests/puzzleWorldService";
import { discoverTown } from "../systems/world/caravanService";
//world.routes.ts
import express from "express";

import { db } from "../db/index";
import { openWorldTreasureChest } from "../systems/world/worldTreasureChestService";

import { recordPlayerWorldEventSpawnInteraction } from "../systems/events/worldEventSpawnService";
import { recordWorldEventProgress } from "../systems/events/worldEventProgressService";
import { applyInteractProgress, applyDestroyObjectProgress, acceptQuest, claimQuestRewards } from "../systems/quests/questService";


const router = express.Router();


router.get("/world/current-region", async (req, res) => {
  const pid = (req.session as any).playerId;
  if (!pid) return res.status(401).json({ error: "Not logged in" });

  const [[player]]: any = await db.query(
    `SELECT map_x, map_y, level FROM players WHERE id = ? LIMIT 1`,
    [pid]
  );
  if (!player) return res.status(404).json({ error: "Player not found" });

  const [[row]]: any = await db.query(
    `
    SELECT
      wm.region_id,
      COALESCE(r.name, wm.region_name, 'Unknown Region') AS region_name,
      COALESCE(r.level_min, 1) AS level_min,
      COALESCE(r.level_max, 1) AS level_max,
      r.controlling_guild_id
    FROM world_map wm
    LEFT JOIN regions r ON r.id = wm.region_id
    WHERE wm.x = ? AND wm.y = ?
    LIMIT 1
    `,
    [player.map_x, player.map_y]
  );

  const levelMin = Number(row?.level_min ?? 1);
  const levelMax = Number(row?.level_max ?? levelMin);
  const playerLevel = Number(player.level ?? 1);

  // difficulty banding:
  // - hard = player below zone min
  // - easy = player above zone max
  // - even = in the band
  const difficulty =
    playerLevel < levelMin ? "hard" :
    playerLevel > levelMax ? "easy" :
    "even";

  if (!row) {
    return res.json({
      region_id: null,
      region_name: "Unknown Region",
      level_min: 1,
      level_max: 1,
      player_level: playerLevel,
      difficulty: "even",
      controlling_guild_id: null
    });
  }

  res.json({
    region_id: row.region_id ?? null,
    region_name: row.region_name,
    level_min: levelMin,
    level_max: levelMax,
    player_level: playerLevel,
    difficulty,
    controlling_guild_id: row.controlling_guild_id ?? null
  });
});


// Puzzle-controlled objects are invisible by default until explicitly revealed.
// Apply this before decorating objects or constructing tile sprites.
async function filterPuzzleObjectsForPlayer(playerId: number, objects: any[]): Promise<any[]> {
  if (!Array.isArray(objects) || objects.length === 0) return objects || [];
  const ids = objects.map((o: any) => Number(o.id)).filter((id: number) => Number.isSafeInteger(id) && id > 0);
  if (!ids.length) return objects;
  const [rows]: any = await db.query(`
    SELECT wo.id,
      pv.visibility AS player_visibility,
      EXISTS (
        SELECT 1 FROM puzzles p
        JOIN JSON_TABLE(p.config_json, '$.onSuccess.revealObjectIds[*]'
          COLUMNS (object_id INT PATH '$')) AS jt ON jt.object_id = wo.id
        WHERE p.is_active = 1
      ) AS requires_reveal
    FROM world_objects wo
    LEFT JOIN player_puzzle_object_visibility pv
      ON pv.world_object_id = wo.id AND pv.player_id = ?
    WHERE wo.id IN (?)
  `, [playerId, ids]);
  const byId = new Map<number, any>((rows || []).map((r: any) => [Number(r.id), r]));
  return objects.filter((obj: any) => {
    const visibility = byId.get(Number(obj.id));
    if (!visibility) return false;
    if (visibility.player_visibility === 'hide') return false;
    return !Number(visibility.requires_reveal) || visibility.player_visibility === 'reveal';
  });
}

async function canPlayerSeePuzzleObject(playerId: number, objectId: number): Promise<boolean> {
  const [[obj]]: any = await db.query('SELECT id FROM world_objects WHERE id=? AND is_active=1 LIMIT 1', [objectId]);
  if (!obj) return false;
  return (await filterPuzzleObjectsForPlayer(playerId, [obj])).length === 1;
}

// =======================
// WORLD VIEW
// =======================
// Compatibility entry point: the seamless world is authoritative.
router.get("/world", (req, res) => {
  if (!(req.session as any).playerId) return res.redirect("/login.html");
  return res.redirect("/world/v3");
});


router.get("/town/enter", async (req, res) => {
  const pid = (req.session as any).playerId;
  if (!pid) return res.redirect("/login.html");

  const [[player]]: any = await db.query(
    "SELECT map_x, map_y FROM players WHERE id=?",
    [pid]
  );

  const [[tile]]: any = await db.query(
    `
    SELECT terrain
    FROM world_map
    WHERE x=? AND y=?
    LIMIT 1
    `,
    [player.map_x, player.map_y]
  );

  if (!tile || tile.terrain !== "town") {
    return res.status(403).send("You are not in a town.");
  }


  await discoverTown(Number(pid),Number(player.map_x),Number(player.map_y));
  res.redirect("/town");
});

/*
 * Resolve the dungeon attached to the player's current
 * world-map tile.
 *
 * Dungeon locations mirror towns:
 *   world_map.terrain = 'dungeon'
 *   locations.map_x/map_y = same tile
 *   locations.name = dungeons.name
 */
router.get("/world/current-dungeon", async (req, res) => {
  try {
    const pid =
      (req.session as any)?.playerId;

    if (!pid) {
      return res
        .status(401)
        .json({
          ok: false,
          error: "not_logged_in"
        });
    }

    const [[player]]: any =
      await db.query(
        `
          SELECT
            map_x,
            map_y

          FROM players

          WHERE id = ?

          LIMIT 1
        `,
        [pid]
      );

    if (!player) {
      return res
        .status(404)
        .json({
          ok: false,
          error: "player_not_found"
        });
    }

    const [[row]]: any =
      await db.query(
        `
          SELECT
            wm.x,
            wm.y,
            wm.terrain,

            l.id AS location_id,
            l.name AS location_name,
            l.description AS location_description,
            l.image AS location_image,

            d.id AS dungeon_id,
            d.name AS dungeon_name,
            d.slug,
            d.min_level,
            d.max_level,
            d.recommended_level,
            d.min_party_size,
            d.max_party_size,
            d.image AS dungeon_image

          FROM world_map wm

          LEFT JOIN locations l
            ON l.map_x = wm.x
           AND l.map_y = wm.y

          LEFT JOIN dungeons d
            ON d.name COLLATE utf8mb4_unicode_ci =
              l.name COLLATE utf8mb4_unicode_ci
          AND d.is_active = 1

          WHERE wm.x = ?
            AND wm.y = ?

          LIMIT 1
        `,
        [
          Number(player.map_x),
          Number(player.map_y)
        ]
      );

    if (
      !row ||
      String(row.terrain || "")
        .toLowerCase() !== "dungeon"
    ) {
      return res
        .status(403)
        .json({
          ok: false,
          error: "not_on_dungeon_tile"
        });
    }

    if (!row.dungeon_id) {
      return res
        .status(404)
        .json({
          ok: false,
          error: "dungeon_not_configured"
        });
    }

    return res.json({
      ok: true,

      dungeon: {
        id:
          Number(row.dungeon_id),

        name:
          String(
            row.dungeon_name ||
            row.location_name ||
            "Dungeon"
          ),

        slug:
          row.slug ?? null,

        description:
          row.location_description ?? null,

        image:
          row.dungeon_image ??
          row.location_image ??
          null,

        minLevel:
          Number(
            row.min_level ?? 1
          ),

        maxLevel:
          row.max_level == null
            ? null
            : Number(row.max_level),

        recommendedLevel:
          row.recommended_level == null
            ? null
            : Number(
                row.recommended_level
              ),

        minPartySize:
          Number(
            row.min_party_size ?? 1
          ),

        maxPartySize:
          Number(
            row.max_party_size ?? 4
          ),

        x:
          Number(row.x),

        y:
          Number(row.y)
      }
    });

  } catch (err) {
    console.error(
      "GET /world/current-dungeon failed:",
      err
    );

    return res
      .status(500)
      .json({
        ok: false,
        error: "server_error"
      });
  }
});


router.post("/api/world-event/interact/:spawnId", async (req, res) => {
  try {
    const pid =
      (req.session as any)?.playerId;

    if (!pid) {
      return res.status(401).json({
        error: "not_logged_in"
      });
    }

    const spawnId =
      Number(req.params.spawnId);

    if (
      !Number.isInteger(spawnId) ||
      spawnId <= 0
    ) {
      return res.status(400).json({
        error: "invalid_spawn_id"
      });
    }

    const [[player]]: any =
      await db.query(
        `
          SELECT
            map_x,
            map_y
          FROM players
          WHERE id = ?
          LIMIT 1
        `,
        [pid]
      );

    if (!player) {
      return res.status(404).json({
        error: "player_not_found"
      });
    }

    const [[spawn]]: any =
      await db.query(
        `
          SELECT
            aws.id,
            aws.active_event_id,
            aws.spawn_definition_id,
            aws.x,
            aws.y,
            aws.spawn_type,

            awe.region_id,

            ws.spawn_key

          FROM active_world_event_spawns aws

          JOIN active_world_events awe
            ON awe.id = aws.active_event_id

          JOIN world_event_spawns ws
            ON ws.id = aws.spawn_definition_id

          WHERE aws.id = ?
            AND aws.spawn_type = 'INTERACT'
            AND aws.state = 'ACTIVE'
            AND aws.removed_at IS NULL

            AND awe.status = 'ACTIVE'
            AND awe.ends_at > NOW()

            AND NOT EXISTS (
              SELECT 1
              FROM player_world_event_spawn_interactions pwesi
              WHERE pwesi.active_event_id = aws.active_event_id
                AND pwesi.player_id = ?
                AND pwesi.spawn_id = aws.id
            )

            AND NOT EXISTS (
              SELECT 1
              FROM player_world_event_state pwes
              JOIN world_event_outcomes chosen_outcome
                ON chosen_outcome.id = pwes.chosen_outcome_id
              WHERE pwes.active_event_id = aws.active_event_id
                AND pwes.player_id = ?
                AND pwes.chosen_outcome_id IS NOT NULL
                AND chosen_outcome.phase_id = awe.phase_id
            )

          LIMIT 1
        `,
        [spawnId, Number(pid), Number(pid)]
      );

    if (!spawn) {
      return res.status(404).json({
        error: "world_event_interaction_not_found"
      });
    }

    const distance =
      Math.abs(
        Number(player.map_x) -
        Number(spawn.x)
      ) +
      Math.abs(
        Number(player.map_y) -
        Number(spawn.y)
      );

    if (distance !== 0) {
      return res.status(400).json({
        error: "too_far_away"
      });
    }

    /*
     * Each INTERACT spawn definition is used as the objective target_id.
     * This keeps Reinforce the Seal and Follow the Resonance independent
     * instead of allowing one interaction to advance both objectives.
     */
    const progress =
      await recordWorldEventProgress({
        playerId: Number(pid),
        regionId: Number(spawn.region_id),
        type: "INTERACT",
        targetId: Number(spawn.spawn_definition_id),
        amount: 1
      });

    if (!progress.matched) {
      return res.status(409).json({
        error: "world_event_objective_not_active"
      });
    }

    /*
     * Consume this spawn for THIS PLAYER only. The physical spawn remains
     * ACTIVE globally so other players can still use the same event object.
     */
    const completed =
      await recordPlayerWorldEventSpawnInteraction(
        Number(spawn.active_event_id),
        Number(pid),
        Number(spawn.id)
      );


    return res.json({
      success: true,

      interaction: {
        spawnId: Number(spawn.id),
        spawnKey: String(spawn.spawn_key),
        completed
      },

      worldEventProgress: progress
    });

  } catch (err) {
    console.error(
      "POST /api/world-event/interact/:spawnId ERROR:",
      err
    );

    return res.status(500).json({
      error: "server_error"
    });
  }
});


// =======================
// HALLOWED SEASONAL VENDOR
// =======================
const HALLOWED_VENDOR_OBJECT_TYPE = "seasonal_vendor";
const HALLOWED_VENDOR_KEY = "headless_horseman";
const HALLOWED_CANDY_CORN_ITEM_ID = 61;
const HALLOWED_PORTRAIT_AVATAR_ID = 12;
const HALLOWED_PORTRAIT_COST = 50;
const HALLOWED_TRICK_OR_TREAT_BAG_NAME = "Trick-or-Treat Bag";
const HALLOWED_TRICK_OR_TREAT_BAG_COST = 100;
const HALLOWED_SMASH_QUEST_TITLE = "Smashing Good Fun";
const HALLOWED_PUMPKIN_KEY = "hallowed_smashable_pumpkin";

async function getHallowedVendorForPlayer(playerId: number, objectId: number, executor: any = db) {
  const [[row]]: any = await executor.query(
    `
      SELECT
        wo.id,
        wo.name,
        wo.object_type,
        wo.x,
        wo.y,
        wo.interaction_radius,
        wo.params_json,
        p.map_x,
        p.map_y
      FROM world_objects wo
      JOIN players p ON p.id = ?
      WHERE wo.id = ?
        AND wo.is_active = 1
        AND wo.object_type = ?
      LIMIT 1
    `,
    [playerId, objectId, HALLOWED_VENDOR_OBJECT_TYPE]
  );

  if (!row) throw new Error("SEASONAL_VENDOR_NOT_FOUND");

  let params: any = row.params_json || {};
  if (typeof params === "string") {
    try { params = JSON.parse(params); } catch { params = {}; }
  }

  if (String(params?.vendor_key || "") !== HALLOWED_VENDOR_KEY) {
    throw new Error("SEASONAL_VENDOR_NOT_FOUND");
  }

  const distance =
    Math.abs(Number(row.map_x) - Number(row.x)) +
    Math.abs(Number(row.map_y) - Number(row.y));
  const radius = Math.max(0, Number(row.interaction_radius) || 1);

  if (distance > radius) throw new Error("TOO_FAR_AWAY");
  return row;
}

async function getHallowedSmashQuestState(playerId: number) {
  const [[quest]]: any = await db.query(
    `SELECT id, title, description, dialog_intro, dialog_complete FROM quests WHERE title=? AND is_active=1 LIMIT 1`,
    [HALLOWED_SMASH_QUEST_TITLE]
  );
  if (!quest) return null;

  const [[pq]]: any = await db.query(
    `SELECT id, status FROM player_quests WHERE player_id=? AND quest_id=? ORDER BY id DESC LIMIT 1`,
    [playerId, Number(quest.id)]
  );

  let progress = 0;
  let required = 10;
  if (pq?.id) {
    const [[obj]]: any = await db.query(
      `SELECT pqo.progress_count, qo.required_count
       FROM player_quest_objectives pqo
       JOIN quest_objectives qo ON qo.id=pqo.objective_id
       WHERE pqo.player_quest_id=? AND qo.type='DESTROY_OBJECT'
       ORDER BY qo.step_order ASC, qo.id ASC LIMIT 1`,
      [Number(pq.id)]
    );
    progress = Number(obj?.progress_count || 0);
    required = Math.max(1, Number(obj?.required_count || 10));
  }

  return {
    questId: Number(quest.id),
    playerQuestId: pq?.id ? Number(pq.id) : null,
    title: String(quest.title),
    description: quest.description || null,
    dialogIntro: quest.dialog_intro || null,
    dialogComplete: quest.dialog_complete || null,
    status: pq?.status || "available",
    progress,
    required,
    canAccept: !pq
  };
}

router.get("/api/seasonal-vendor/:objectId", async (req, res) => {
  try {
    const pid = Number((req.session as any)?.playerId);
    if (!pid) return res.status(401).json({ error: "not_logged_in" });

    const objectId = Number(req.params.objectId);
    if (!Number.isInteger(objectId) || objectId <= 0) {
      return res.status(400).json({ error: "invalid_object_id" });
    }

    const vendor = await getHallowedVendorForPlayer(pid, objectId);
    const quest = await getHallowedSmashQuestState(pid);

    const [[currency]]: any = await db.query(
      `SELECT COALESCE(SUM(quantity), 0) AS quantity FROM inventory WHERE player_id = ? AND item_id = ?`,
      [pid, HALLOWED_CANDY_CORN_ITEM_ID]
    );

    const [[owned]]: any = await db.query(
      `SELECT 1 AS owned FROM player_avatars WHERE player_id = ? AND avatar_id = ? LIMIT 1`,
      [pid, HALLOWED_PORTRAIT_AVATAR_ID]
    );

    const [[avatar]]: any = await db.query(
      `SELECT id, name, image_url, rarity, description FROM avatars WHERE id = ? AND is_active = 1 LIMIT 1`,
      [HALLOWED_PORTRAIT_AVATAR_ID]
    );

    if (!avatar) return res.status(404).json({ error: "seasonal_reward_not_found" });

    const [[bag]]: any = await db.query(
      `SELECT id, name, icon, rarity, description, inventory_slots FROM items WHERE name = ? AND slot = 'backpack' LIMIT 1`,
      [HALLOWED_TRICK_OR_TREAT_BAG_NAME]
    );

    const [[bagOwned]]: any = bag ? await db.query(
      `SELECT 1 AS owned FROM inventory WHERE player_id = ? AND item_id = ? LIMIT 1`,
      [pid, Number(bag.id)]
    ) : [[]];

    return res.json({
      success: true,
      vendor: {
        id: Number(vendor.id),
        name: String(vendor.name || "The Headless Horseman"),
        dialogue: "The silent rider extends a gloved hand toward your collection of Candy Corn..."
      },
      quest,
      currency: {
        itemId: HALLOWED_CANDY_CORN_ITEM_ID,
        name: "Candy Corn",
        quantity: Number(currency?.quantity || 0)
      },
      reward: {
        avatarId: Number(avatar.id),
        name: avatar.name || "Hallowed Alpha Portrait",
        imageUrl: avatar.image_url || null,
        rarity: avatar.rarity || "rare",
        description: avatar.description || "An exclusive portrait from the Guildforge Alpha Hallowed event.",
        cost: HALLOWED_PORTRAIT_COST,
        owned: !!owned
      },
      bag: bag ? {
        itemId: Number(bag.id),
        name: String(bag.name || HALLOWED_TRICK_OR_TREAT_BAG_NAME),
        icon: bag.icon || null,
        rarity: bag.rarity || "epic",
        description: bag.description || "A suspiciously spacious sack smelling faintly of caramel, candle wax, and poor decisions.",
        inventorySlots: Number(bag.inventory_slots || 10),
        cost: HALLOWED_TRICK_OR_TREAT_BAG_COST,
        owned: !!bagOwned,
        unlocked: String(quest?.status || "") === "claimed"
      } : null
    });
  } catch (err: any) {
    const msg = String(err?.message || "");
    if (msg === "SEASONAL_VENDOR_NOT_FOUND") return res.status(404).json({ error: "seasonal_vendor_not_found" });
    if (msg === "TOO_FAR_AWAY") return res.status(400).json({ error: "too_far_away" });
    console.error("GET /api/seasonal-vendor/:objectId ERROR:", err);
    return res.status(500).json({ error: "server_error" });
  }
});

router.post("/api/seasonal-vendor/:objectId/purchase", async (req, res) => {
  const pid = Number((req.session as any)?.playerId);
  if (!pid) return res.status(401).json({ error: "not_logged_in" });

  const objectId = Number(req.params.objectId);
  if (!Number.isInteger(objectId) || objectId <= 0) {
    return res.status(400).json({ error: "invalid_object_id" });
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await getHallowedVendorForPlayer(pid, objectId, conn);

    const [[owned]]: any = await conn.query(
      `SELECT 1 AS owned FROM player_avatars WHERE player_id = ? AND avatar_id = ? LIMIT 1 FOR UPDATE`,
      [pid, HALLOWED_PORTRAIT_AVATAR_ID]
    );
    if (owned) {
      await conn.rollback();
      return res.status(409).json({ error: "already_owned" });
    }

    const [stacks]: any = await conn.query(
      `
        SELECT inventory_id, quantity
        FROM inventory
        WHERE player_id = ? AND item_id = ? AND quantity > 0
        ORDER BY inventory_id ASC
        FOR UPDATE
      `,
      [pid, HALLOWED_CANDY_CORN_ITEM_ID]
    );

    const total = (stacks || []).reduce((sum: number, stack: any) => sum + Number(stack.quantity || 0), 0);
    if (total < HALLOWED_PORTRAIT_COST) {
      await conn.rollback();
      return res.status(400).json({
        error: "not_enough_candy_corn",
        required: HALLOWED_PORTRAIT_COST,
        current: total
      });
    }

    let remaining = HALLOWED_PORTRAIT_COST;
    for (const stack of stacks || []) {
      if (remaining <= 0) break;
      const qty = Number(stack.quantity || 0);
      const spend = Math.min(qty, remaining);
      const left = qty - spend;

      if (left <= 0) {
        await conn.query(`DELETE FROM inventory WHERE inventory_id = ? AND player_id = ?`, [stack.inventory_id, pid]);
      } else {
        await conn.query(`UPDATE inventory SET quantity = ? WHERE inventory_id = ? AND player_id = ?`, [left, stack.inventory_id, pid]);
      }
      remaining -= spend;
    }

    await conn.query(
      `INSERT INTO player_avatars (player_id, avatar_id) VALUES (?, ?)`,
      [pid, HALLOWED_PORTRAIT_AVATAR_ID]
    );

    await conn.commit();

    return res.json({
      success: true,
      message: "Hallowed Alpha Portrait unlocked!",
      avatarId: HALLOWED_PORTRAIT_AVATAR_ID,
      candyCornSpent: HALLOWED_PORTRAIT_COST,
      candyCornRemaining: total - HALLOWED_PORTRAIT_COST
    });
  } catch (err: any) {
    try { await conn.rollback(); } catch (_) {}
    const msg = String(err?.message || "");
    if (msg === "SEASONAL_VENDOR_NOT_FOUND") return res.status(404).json({ error: "seasonal_vendor_not_found" });
    if (msg === "TOO_FAR_AWAY") return res.status(400).json({ error: "too_far_away" });
    console.error("POST /api/seasonal-vendor/:objectId/purchase ERROR:", err);
    return res.status(500).json({ error: "server_error" });
  } finally {
    conn.release();
  }
});

router.post("/api/seasonal-vendor/:objectId/purchase-bag", async (req, res) => {
  const pid = Number((req.session as any)?.playerId);
  if (!pid) return res.status(401).json({ error: "not_logged_in" });

  const objectId = Number(req.params.objectId);
  if (!Number.isInteger(objectId) || objectId <= 0) {
    return res.status(400).json({ error: "invalid_object_id" });
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await getHallowedVendorForPlayer(pid, objectId, conn);

    const [[questRow]]: any = await conn.query(
      `SELECT pq.status
       FROM quests q
       JOIN player_quests pq ON pq.quest_id = q.id AND pq.player_id = ?
       WHERE q.title = ? AND q.is_active = 1
       ORDER BY pq.id DESC
       LIMIT 1
       FOR UPDATE`,
      [pid, HALLOWED_SMASH_QUEST_TITLE]
    );

    if (String(questRow?.status || "") !== "claimed") {
      await conn.rollback();
      return res.status(403).json({ error: "quest_required" });
    }

    const [[bag]]: any = await conn.query(
      `SELECT id, name, inventory_slots FROM items WHERE name = ? AND slot = 'backpack' LIMIT 1`,
      [HALLOWED_TRICK_OR_TREAT_BAG_NAME]
    );
    if (!bag) {
      await conn.rollback();
      return res.status(404).json({ error: "seasonal_bag_not_found" });
    }

    const [[owned]]: any = await conn.query(
      `SELECT 1 AS owned FROM inventory WHERE player_id = ? AND item_id = ? LIMIT 1 FOR UPDATE`,
      [pid, Number(bag.id)]
    );
    if (owned) {
      await conn.rollback();
      return res.status(409).json({ error: "already_owned" });
    }

    const [stacks]: any = await conn.query(
      `SELECT inventory_id, quantity
       FROM inventory
       WHERE player_id = ? AND item_id = ? AND quantity > 0
       ORDER BY inventory_id ASC
       FOR UPDATE`,
      [pid, HALLOWED_CANDY_CORN_ITEM_ID]
    );

    const total = (stacks || []).reduce((sum: number, stack: any) => sum + Number(stack.quantity || 0), 0);
    if (total < HALLOWED_TRICK_OR_TREAT_BAG_COST) {
      await conn.rollback();
      return res.status(400).json({
        error: "not_enough_candy_corn",
        required: HALLOWED_TRICK_OR_TREAT_BAG_COST,
        current: total
      });
    }

    let remaining = HALLOWED_TRICK_OR_TREAT_BAG_COST;
    for (const stack of stacks || []) {
      if (remaining <= 0) break;
      const qty = Number(stack.quantity || 0);
      const spend = Math.min(qty, remaining);
      const left = qty - spend;

      if (left <= 0) {
        await conn.query(`DELETE FROM inventory WHERE inventory_id = ? AND player_id = ?`, [stack.inventory_id, pid]);
      } else {
        await conn.query(`UPDATE inventory SET quantity = ? WHERE inventory_id = ? AND player_id = ?`, [left, stack.inventory_id, pid]);
      }
      remaining -= spend;
    }

    await conn.query(
      `INSERT INTO inventory (player_id, item_id, player_item_id, quantity, equipped, durability, randid)
       VALUES (?, ?, NULL, 1, 0, NULL, NULL)`,
      [pid, Number(bag.id)]
    );

    await conn.commit();
    return res.json({
      success: true,
      message: `${String(bag.name)} purchased!`,
      itemId: Number(bag.id),
      inventorySlots: Number(bag.inventory_slots || 10),
      candyCornSpent: HALLOWED_TRICK_OR_TREAT_BAG_COST,
      candyCornRemaining: total - HALLOWED_TRICK_OR_TREAT_BAG_COST
    });
  } catch (err: any) {
    try { await conn.rollback(); } catch (_) {}
    const msg = String(err?.message || "");
    if (msg === "SEASONAL_VENDOR_NOT_FOUND") return res.status(404).json({ error: "seasonal_vendor_not_found" });
    if (msg === "TOO_FAR_AWAY") return res.status(400).json({ error: "too_far_away" });
    console.error("POST /api/seasonal-vendor/:objectId/purchase-bag ERROR:", err);
    return res.status(500).json({ error: "server_error" });
  } finally {
    conn.release();
  }
});

router.post("/api/seasonal-vendor/:objectId/quest/accept", async (req, res) => {
  try {
    const pid = Number((req.session as any)?.playerId);
    if (!pid) return res.status(401).json({ error: "not_logged_in" });
    const objectId = Number(req.params.objectId);
    if (!Number.isInteger(objectId) || objectId <= 0) return res.status(400).json({ error: "invalid_object_id" });

    await getHallowedVendorForPlayer(pid, objectId);
    const [[quest]]: any = await db.query(`SELECT id FROM quests WHERE title=? AND is_active=1 LIMIT 1`, [HALLOWED_SMASH_QUEST_TITLE]);
    if (!quest) return res.status(404).json({ error: "seasonal_quest_not_found" });

    const out = await acceptQuest(pid, Number(quest.id), "tavern");

    return res.json({ success: true, ...out, quest: await getHallowedSmashQuestState(pid) });
  } catch (err: any) {
    const msg = String(err?.message || "");
    if (String(err?.code) === "ER_DUP_ENTRY") return res.status(409).json({ error: "quest_already_accepted" });
    if (msg === "SEASONAL_VENDOR_NOT_FOUND") return res.status(404).json({ error: "seasonal_vendor_not_found" });
    if (msg === "TOO_FAR_AWAY") return res.status(400).json({ error: "too_far_away" });
    console.error("POST seasonal Halloween quest accept ERROR:", err);
    return res.status(500).json({ error: "server_error" });
  }
});

router.post("/api/seasonal-vendor/:objectId/quest/turn-in", async (req, res) => {
  try {
    const pid = Number((req.session as any)?.playerId);
    if (!pid) return res.status(401).json({ error: "not_logged_in" });

    const objectId = Number(req.params.objectId);
    if (!Number.isInteger(objectId) || objectId <= 0) {
      return res.status(400).json({ error: "invalid_object_id" });
    }

    // The seasonal quest can only be turned in while standing at the Headless Horseman.
    await getHallowedVendorForPlayer(pid, objectId);

    const [[quest]]: any = await db.query(
      `SELECT id FROM quests WHERE title=? AND is_active=1 LIMIT 1`,
      [HALLOWED_SMASH_QUEST_TITLE]
    );
    if (!quest) return res.status(404).json({ error: "seasonal_quest_not_found" });

    const [[pq]]: any = await db.query(
      `SELECT id, status
       FROM player_quests
       WHERE player_id=? AND quest_id=?
       ORDER BY id DESC
       LIMIT 1`,
      [pid, Number(quest.id)]
    );

    if (!pq) return res.status(404).json({ error: "seasonal_quest_not_accepted" });
    if (String(pq.status) === "claimed") {
      return res.status(409).json({ error: "quest_already_claimed" });
    }
    if (String(pq.status) !== "completed") {
      return res.status(400).json({ error: "quest_not_completed" });
    }

    const reward = await claimQuestRewards(pid, Number(pq.id));


    // It no longer needs to occupy a tracked-quest slot after being handed in.
    await db.query(
      `DELETE FROM player_tracked_quests WHERE player_id=? AND player_quest_id=?`,
      [pid, Number(pq.id)]
    );

    return res.json({
      ...reward,
      message: "Smashing Good Fun turned in!",
      quest: await getHallowedSmashQuestState(pid)
    });
  } catch (err: any) {
    const msg = String(err?.message || "");
    if (msg === "SEASONAL_VENDOR_NOT_FOUND") return res.status(404).json({ error: "seasonal_vendor_not_found" });
    if (msg === "TOO_FAR_AWAY") return res.status(400).json({ error: "too_far_away" });
    if (msg === "PLAYER_QUEST_NOT_FOUND") return res.status(404).json({ error: "seasonal_quest_not_accepted" });
    if (msg === "QUEST_NOT_COMPLETED") return res.status(400).json({ error: "quest_not_completed" });
    if (msg === "ALREADY_CLAIMED") return res.status(409).json({ error: "quest_already_claimed" });
    console.error("POST seasonal Halloween quest turn-in ERROR:", err);
    return res.status(500).json({ error: "server_error" });
  }
});

router.post("/api/world/destroy/:objectId", async (req, res) => {
  try {
    const pid = Number((req.session as any)?.playerId);
    if (!pid) return res.status(401).json({ error: "not_logged_in" });
    const objectId = Number(req.params.objectId);
    if (!Number.isInteger(objectId) || objectId <= 0) return res.status(400).json({ error: "invalid_object_id" });

    const [[row]]: any = await db.query(
      `SELECT wo.id, wo.params_json, wo.interaction_radius, wo.x, wo.y, p.map_x, p.map_y
       FROM world_objects wo JOIN players p ON p.id=?
       WHERE wo.id=? AND wo.is_active=1 LIMIT 1`,
      [pid, objectId]
    );
    if (!row) return res.status(404).json({ error: "world_object_not_found" });
    if (!(await canPlayerSeePuzzleObject(pid, objectId))) {
      return res.status(404).json({ error: "world_object_not_found" });
    }
    let params: any = row.params_json || {};
    if (typeof params === "string") { try { params = JSON.parse(params); } catch { params = {}; } }
    if (String(params?.seasonal_key || "") !== HALLOWED_PUMPKIN_KEY || params?.destroyable !== true) {
      return res.status(400).json({ error: "object_not_destroyable" });
    }

    const [[activeQuest]]: any = await db.query(
      `SELECT pq.id
       FROM player_quests pq
       JOIN quests q ON q.id = pq.quest_id
       WHERE pq.player_id = ?
         AND q.title = ?
         AND q.is_active = 1
         AND pq.status = 'active'
       ORDER BY pq.id DESC
       LIMIT 1`,
      [pid, HALLOWED_SMASH_QUEST_TITLE]
    );

    if (!activeQuest) {
      return res.status(400).json({ error: "no_active_destroy_objective" });
    }
    const distance = Math.abs(Number(row.map_x)-Number(row.x)) + Math.abs(Number(row.map_y)-Number(row.y));
    if (distance > Math.max(0, Number(row.interaction_radius)||1)) return res.status(400).json({ error: "too_far_away" });

    const [[alreadySmashed]]: any = await db.query(
      `SELECT 1 AS smashed FROM player_seasonal_object_interactions WHERE player_id=? AND world_object_id=? AND interaction_key='smash' LIMIT 1`,
      [pid, objectId]
    );
    if (alreadySmashed) return res.status(409).json({ error: "pumpkin_already_smashed" });

    const out = await applyDestroyObjectProgress(pid, objectId);

    if (!out.updatedObjectives.length) return res.status(400).json({ error: "no_active_destroy_objective" });

    await db.query(
      `INSERT INTO player_seasonal_object_interactions (player_id, world_object_id, interaction_key) VALUES (?, ?, 'smash')`,
      [pid, objectId]
    );
    return res.json({ success: true, smashed: true, ...out });
  } catch (err: any) {
    const msg = String(err?.message || "");
    if (msg === "WORLD_OBJECT_NOT_FOUND") return res.status(404).json({ error: "world_object_not_found" });
    console.error("POST /api/world/destroy/:objectId ERROR:", err);
    return res.status(500).json({ error: "server_error" });
  }
});

router.post("/api/world/interact/:objectId", async (req, res) => {
  try {
    const pid = (req.session as any)?.playerId;
    if (!pid) return res.status(401).json({ error: "not_logged_in" });

    const objectId = Number(req.params.objectId);
    if (!Number.isFinite(objectId)) {
      return res.status(400).json({ error: "invalid_object_id" });
    }

    if (!Number.isSafeInteger(objectId) || objectId <= 0) return res.status(400).json({ error: "invalid_object_id" });
    if (!(await canPlayerSeePuzzleObject(Number(pid), objectId))) {
      return res.status(404).json({ error: "world_object_not_found" });
    }
    const [[obj]]: any = await db.query(`SELECT wo.name, wo.lore_title, wo.lore_text, wo.x, wo.y, wo.interaction_radius, pl.map_x, pl.map_y FROM world_objects wo JOIN players pl ON pl.id=? WHERE wo.id=? AND wo.is_active=1`, [pid, objectId]);
    if (!obj) return res.status(404).json({ error: "world_object_not_found" });
    if (Math.abs(Number(obj.x)-Number(obj.map_x)) + Math.abs(Number(obj.y)-Number(obj.map_y)) > Math.max(0, Number(obj.interaction_radius)||1)) return res.status(400).json({ error: "too_far_away" });
    const action = req.body?.action === "puzzle";
    console.log("[Puzzle Debug] Request:", {
    playerId: Number(pid),
    objectId,
    action
});

const node = await interactWithPuzzleNode(
    Number(pid),
    objectId,
    !action
);

console.log("[Puzzle Debug] Result:", node);
    if (node) {

      return res.json({ ...node, lore: node.puzzleFeedback ? { title: node.puzzleFeedback.title, text: node.puzzleFeedback.text } : { title: obj.lore_title || obj.name, text: obj.lore_text || "An ancient mechanism awaits." } });
    }
    if (action) return res.status(409).json({ error: "puzzle_unavailable" });
    const out = await applyInteractProgress(pid, objectId);

    return res.json(out);
  } catch (err: any) {
    const msg = String(err?.message || "");
    console.error("🔥 POST /api/world/interact/:objectId ERROR:", err);

    if (msg === "PLAYER_NOT_FOUND") return res.status(404).json({ error: "player_not_found" });
    if (msg === "WORLD_OBJECT_NOT_FOUND") return res.status(404).json({ error: "world_object_not_found" });
    if (msg === "TOO_FAR_AWAY") return res.status(400).json({ error: "too_far_away" });

    return res.status(500).json({ error: "server_error" });
  }
});


router.post("/api/world/treasure-chest/:chestId/open", async (req, res) => {
  try {
    const pid = Number((req.session as any)?.playerId);
    if (!pid) return res.status(401).json({ error: "not_logged_in" });
    const chestId = Number(req.params.chestId);
    const generation = Number(req.body?.generation);
    if (!Number.isSafeInteger(chestId) || chestId <= 0 || !Number.isSafeInteger(generation) || generation <= 0)
      return res.status(400).json({ error: "invalid_chest" });
    const result = await openWorldTreasureChest(pid, chestId, generation);
    return res.status(result.status).json(result);
  } catch (err) {
    console.error("Treasure chest open failed", err);
    return res.status(500).json({ error: "server_error" });
  }
});

export default router;

