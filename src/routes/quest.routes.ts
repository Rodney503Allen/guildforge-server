// routes/quest.routes.ts
import express from "express";
import path from "path";
const questSpawnAreas: any[] = require(path.join(process.cwd(), "public/world-v3/world-design.json")).spawnAreas || [];
import { db } from "../db/index";
import { advanceTutorial, TutorialStep } from "../systems/quests/tutorialService";
import { Router } from "express";
import {
  acceptQuest,
  getQuestLog,
  turnInAllAtOnce,
  claimQuestRewards,
  getJournalQuests,
  syncTurnInObjectivesFromInventory
} from "../systems/quests/questService";


const router = Router();

// Accept quest
router.post("/quests/:questId/accept", async (req, res) => {
  try {
    const pid = (req.session as any).playerId;
    if (!pid) return res.status(401).json({ error: "Not logged in" });

    const questId = Number(req.params.questId);
    if (!Number.isFinite(questId)) return res.status(400).json({ error: "Invalid questId" });

    const out = await acceptQuest(pid, questId, "tavern");

    /*
     * Automatically track every newly accepted quest.
     *
     * We resolve the player_quests row here instead of depending on the
     * return shape of acceptQuest(), which keeps this route compatible
     * with the existing quest service.
     *
     * INSERT IGNORE preserves the current multi-track behavior and also
     * makes this safe if the quest was already tracked elsewhere.
     */
    const [[acceptedPlayerQuest]]: any = await db.query(
      `
        SELECT id
        FROM player_quests
        WHERE player_id = ?
          AND quest_id = ?
        ORDER BY id DESC
        LIMIT 1
      `,
      [pid, questId]
    );

    if (acceptedPlayerQuest?.id) {
      await db.query(
        `
          INSERT IGNORE INTO player_tracked_quests (
            player_id,
            player_quest_id
          )
          VALUES (?, ?)
        `,
        [pid, Number(acceptedPlayerQuest.id)]
      );
    }

    await advanceTutorial(
      Number(pid),
      TutorialStep.ACCEPT_FIRST_QUEST,
      TutorialStep.LEAVE_PORT_HAVEN
    );

    res.json(out);
  } catch (err: any) {
    // duplicate accept (unique constraint)
    if (String(err?.code) === "ER_DUP_ENTRY") {
      return res.status(400).json({ error: "Quest already accepted" });
    }
    const msg = String(err?.message || "");
    if (msg === "QUEST_LEVEL_TOO_LOW") return res.status(400).json({ error: "quest_level_too_low" });
    if (msg === "QUEST_PREREQUISITE_NOT_MET") return res.status(400).json({ error: "quest_prerequisite_not_met" });
    if (msg === "BOUNTY_EXPIRED") return res.status(400).json({ error: "bounty_expired" });
    if (msg === "QUEST_NOT_FOUND") return res.status(404).json({ error: "quest_not_found" });
    console.error("🔥 /quests/:questId/accept ERROR:", err);
    res.status(500).json({ error: "server_error" });
  }
});

// Quest log
router.get("/quests/log", async (req, res) => {
  try {
    const pid = (req.session as any).playerId;
    if (!pid) return res.status(401).json({ error: "Not logged in" });

    await syncTurnInObjectivesFromInventory(pid);

    const rows = await getQuestLog(pid);
    res.json(rows);
  } catch (err) {
    console.error("🔥 /quests/log ERROR:", err);
    res.status(500).json({ error: "server_error" });
  }
});

// Journal quests
router.get("/journal/quests", async (req, res) => {
  try {
    const pid = (req.session as any).playerId;
    if (!pid) return res.status(401).json({ error: "Not logged in" });

    await syncTurnInObjectivesFromInventory(pid);

    const data = await getJournalQuests(pid);
    res.json(data);
  } catch (err) {
    console.error("🔥 GET /journal/quests ERROR:", err);
    res.status(500).json({ error: "server_error" });
  }
});

// GET tracked quests
router.get("/quests/tracked", async (req, res) => {
  try {
    const pid = (req.session as any)?.playerId;
    if (!pid) return res.status(401).json({ error: "Not logged in" });

    await syncTurnInObjectivesFromInventory(pid);

    const [rows]: any = await db.query(
      `
      SELECT
        pq.id AS playerQuestId,
        pq.status,
        q.title,
        q.description,
        o.type AS objectiveType,
        o.objective_text,
        o.step_order,
        o.is_optional,
        o.is_hidden,
        o.required_count,
        o.region_name,
        o.target_item_id,
        o.target_creature_id,
        o.target_world_object_id,
        o.target_object_def_id,
        o.params_json,
        pqo.progress_count,
        pqo.is_complete,

        i.name AS item_name,
        i.icon AS item_icon,

        c.name AS creature_name,
        c.creatureimage AS creature_icon,

        wo.name AS world_object_name,
        wo.icon AS world_object_icon,
        wo.region_name AS world_object_region_name,
        wo.x AS world_object_x,
        wo.y AS world_object_y,
        wo.forge_object_key AS world_object_key

      FROM player_tracked_quests ptq
      JOIN player_quests pq
        ON pq.id = ptq.player_quest_id
       AND pq.player_id = ptq.player_id

      JOIN quests q ON q.id = pq.quest_id
      JOIN player_quest_objectives pqo ON pqo.player_quest_id = pq.id
      JOIN quest_objectives o ON o.id = pqo.objective_id

      LEFT JOIN items i ON i.id = o.target_item_id
      LEFT JOIN creatures c ON c.id = o.target_creature_id
      LEFT JOIN world_objects wo ON wo.id = o.target_world_object_id

      WHERE ptq.player_id=?
        AND pq.status IN ('active','accepted','in_progress','completed')
        AND (
          pq.status <> 'active'
          OR o.step_order <= COALESCE((
            SELECT MIN(o2.step_order)
            FROM player_quest_objectives pqo2
            JOIN quest_objectives o2 ON o2.id = pqo2.objective_id
            WHERE pqo2.player_quest_id = pq.id
              AND pqo2.is_complete = 0
              AND COALESCE(o2.is_optional, 0) = 0
          ), o.step_order)
        )

      ORDER BY ptq.created_at ASC, pq.id ASC, o.step_order ASC, o.id ASC
      `,
      [pid]
    );

    res.json({
      trackedIds: [...new Set((rows || []).map((r: any) => Number(r.playerQuestId)))],
      rows: (rows || []).map((r:any)=>{let p:any={};try{p=typeof r.params_json==='string'?JSON.parse(r.params_json):r.params_json||{};}catch{}const area=questSpawnAreas.find(a=>a.id===p.spawnAreaId);return area?{...r,marker_x:area.x,marker_y:area.y}:r;})
    });
  } catch (err) {
    console.error("🔥 GET /quests/tracked ERROR:", err);
    res.status(500).json({ error: "server_error" });
  }
});

// GET quests that can be turned in at a location (tavern)
router.get("/quests/turnins/:locationId", async (req, res) => {
  try {
    const pid = (req.session as any).playerId;
    if (!pid) return res.status(401).json({ error: "Not logged in" });

    const locationId = Number(req.params.locationId);
    if (!Number.isFinite(locationId)) return res.status(400).json({ error: "Invalid locationId" });

    const [rows]: any = await db.query(
      `
      SELECT
        pq.id AS playerQuestId,
        pq.status,
        q.id AS questId,
        q.title,
        q.description,

        o.type AS objectiveType,
        o.objective_text,
        o.step_order,
        o.is_optional,
        o.is_hidden,
        o.required_count,
        pqo.progress_count,
        pqo.is_complete,

        o.target_item_id,
        i.name AS item_name,
        i.icon AS item_icon,

        -- ✅ how many the player currently has (unequipped)
        COALESCE((
          SELECT SUM(inv.quantity)
          FROM inventory inv
          WHERE inv.player_id = pq.player_id
            AND inv.item_id = o.target_item_id
            AND inv.equipped = 0
        ), 0) AS have_qty

      FROM player_quests pq
      JOIN quests q ON q.id = pq.quest_id
      JOIN player_quest_objectives pqo ON pqo.player_quest_id = pq.id
      JOIN quest_objectives o ON o.id = pqo.objective_id
      LEFT JOIN items i ON i.id = o.target_item_id
      WHERE pq.player_id = ?
        AND pq.status IN ('active','accepted','in_progress','completed')

        AND q.turn_in_location_id = ?
        AND (
          pq.status <> 'active'
          OR o.step_order <= COALESCE((
            SELECT MIN(o2.step_order)
            FROM player_quest_objectives pqo2
            JOIN quest_objectives o2 ON o2.id = pqo2.objective_id
            WHERE pqo2.player_quest_id = pq.id
              AND pqo2.is_complete = 0
              AND COALESCE(o2.is_optional, 0) = 0
          ), o.step_order)
        )
      ORDER BY pq.id DESC, o.step_order ASC, o.id ASC
      `,
      [pid, locationId]
    );

    res.json(rows || []);
  } catch (err) {
    console.error("🔥 GET /quests/turnins/:locationId ERROR:", err);
    res.status(500).json({ error: "server_error" });
  }
});


router.post("/quests/:playerQuestId/turn-in", async (req, res) => {
  try {
    const pid = (req.session as any).playerId;
    if (!pid) return res.status(401).json({ error: "not_logged_in" });

    const playerQuestId = Number(req.params.playerQuestId);
    if (!Number.isFinite(playerQuestId)) return res.status(400).json({ error: "invalid_id" });

    // Try TURN_IN (items) first
    try {
      const out = await turnInAllAtOnce(pid, playerQuestId);

      // If the turn-in completed the quest, immediately claim rewards
      if (out.completed) {
        const claim = await claimQuestRewards(pid, playerQuestId);
        return res.json({ ...claim, removed: out.removed });
      }

      return res.json(out);
    } catch (err: any) {
      const msg = String(err?.message || "");
      if (msg !== "NO_TURNIN_OBJECTIVE" && msg !== "QUEST_NOT_ACTIVE") {
        throw err;
      }
    }

    // Claim rewards path (KILL quests + already-completed quests)
    const out2 = await claimQuestRewards(pid, playerQuestId);
    return res.json(out2);

  } catch (err: any) {
    console.error("🔥 POST /quests/:playerQuestId/turn-in ERROR:", err);

    const msg = String(err?.message || "");
    if (msg === "NOT_ENOUGH_ITEMS") return res.status(400).json({ error: "not_enough" });
    if (msg === "PLAYER_QUEST_NOT_FOUND") return res.status(404).json({ error: "not_found" });
    if (msg === "QUEST_EXPIRED") return res.status(400).json({ error: "expired" });
    if (msg === "QUEST_NOT_COMPLETED") return res.status(400).json({ error: "not_completed" });
    if (msg === "ALREADY_CLAIMED") return res.status(400).json({ error: "already_claimed" });

    return res.status(500).json({ error: "server_error" });
  }
});

// POST toggle/clear tracked quests
router.post("/quests/track", async (req, res) => {
  try {
    const pid = (req.session as any)?.playerId;
    if (!pid) return res.status(401).json({ error: "Not logged in" });

    const raw = req.body?.playerQuestId;
    const mode = String(req.body?.mode || "toggle");

    // clear all
    if (raw === null || raw === undefined || raw === "") {
      await db.query(`DELETE FROM player_tracked_quests WHERE player_id=?`, [pid]);
      return res.json({ success: true, trackedIds: [] });
    }

    const playerQuestId = Number(raw);
    if (!Number.isFinite(playerQuestId)) {
      return res.status(400).json({ error: "Invalid playerQuestId" });
    }

    const [[pq]]: any = await db.query(
      `SELECT id, status FROM player_quests WHERE id=? AND player_id=? LIMIT 1`,
      [playerQuestId, pid]
    );

    if (!pq) return res.status(404).json({ error: "Quest not found" });

    const status = String(pq.status || "").toLowerCase();
    if (!["active", "accepted", "in_progress", "completed"].includes(status)) {
      return res.status(400).json({ error: "Quest not trackable" });
    }

    if (mode === "untrack") {
      await db.query(
        `DELETE FROM player_tracked_quests WHERE player_id=? AND player_quest_id=?`,
        [pid, playerQuestId]
      );
    } else {
      await db.query(
        `
        INSERT IGNORE INTO player_tracked_quests (player_id, player_quest_id)
        VALUES (?, ?)
        `,
        [pid, playerQuestId]
      );
    }

    const [tracked]: any = await db.query(
      `SELECT player_quest_id FROM player_tracked_quests WHERE player_id=? ORDER BY created_at ASC`,
      [pid]
    );

    res.json({
      success: true,
      trackedIds: (tracked || []).map((r: any) => Number(r.player_quest_id))
    });
  } catch (err) {
    console.error("🔥 POST /quests/track ERROR:", err);
    res.status(500).json({ error: "server_error" });
  }
});

export default router;
