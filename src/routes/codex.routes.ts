//src/codex.routes.ts
import express from "express";
import { db } from "../db/index";
import { grantExperienceTx } from "../systems/players/experienceService";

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

type CodexState = "unknown" | "seen" | "killed" | "studied" | "mastered";

// =======================
// CODEX DATA API
// =======================
router.get("/api/codex", requireLoginApi, async (req, res) => {
  const pid = Number((req.session as any).playerId);

  try {
    const [rows]: any = await db.query(
      `
      SELECT
        c.id AS creatureId,
        COALESCE(NULLIF(c.image, ''), NULLIF(c.creatureimage, ''), ca.img) AS creatureImage,
        c.name AS creatureName,
        c.description AS creatureDescription,
        c.level,
        c.exper,
        c.min_level,
        c.terrain,
        c.rarity,
        c.maxhp,
        c.attack,
        c.defense,
        c.agility,
        c.crit,

        ca.id AS archetypeId,
        ca.name AS archetypeName,
        ca.img AS archetypeImg,

        COALESCE(pbc.seen_count, 0) AS seenCount,
        COALESCE(pbc.kill_count, 0) AS killCount,
        COALESCE(pbmc.claimed_keys, '') AS claimedMilestones,
        pbc.first_seen_at AS firstSeenAt,
        pbc.first_killed_at AS firstKilledAt

      FROM creatures c

      LEFT JOIN creature_archetypes ca
        ON ca.id = c.archetype_id

      LEFT JOIN player_bestiary_creatures pbc
        ON pbc.creature_id = c.id
       AND pbc.player_id = ?

      LEFT JOIN (
        SELECT
          player_id,
          creature_id,
          GROUP_CONCAT(milestone_key) AS claimed_keys
        FROM player_bestiary_milestone_claims
        WHERE player_id = ?
        GROUP BY player_id, creature_id
      ) pbmc
        ON pbmc.creature_id = c.id
       AND pbmc.player_id = ?

      ORDER BY c.id ASC
      `,
      [pid, pid, pid]
    );

    const [affixRows]: any = await db.query(
      `
      SELECT
        pba.creature_id AS creatureId,
        pba.affix_id AS affixId,
        ca.name,
        ca.rarity,
        pba.seen_count AS seenCount,
        pba.kill_count AS killCount,
        pba.first_seen_at AS firstSeenAt,
        pba.first_killed_at AS firstKilledAt
      FROM player_bestiary_affixes pba
      JOIN creature_affixes ca
        ON ca.id = pba.affix_id
      WHERE pba.player_id = ?
      ORDER BY ca.rarity ASC, ca.name ASC
      `,
      [pid]
    );

    const affixesByCreature = new Map<number, any[]>();

    for (const r of affixRows || []) {
      const creatureId = Number(r.creatureId);

      if (!affixesByCreature.has(creatureId)) {
        affixesByCreature.set(creatureId, []);
      }

      affixesByCreature.get(creatureId)!.push({
        id: Number(r.affixId),
        name: String(r.name || "Affix"),
        rarity: String(r.rarity || "common"),
        seenCount: Number(r.seenCount || 0),
        killCount: Number(r.killCount || 0),
        firstSeenAt: r.firstSeenAt,
        firstKilledAt: r.firstKilledAt
      });
    }

    const [regionRows]: any = await db.query(`SELECT DISTINCT s.creature_id, r.name FROM creature_spawn_regions s JOIN regions r ON r.id=s.region_id WHERE s.enabled=1 AND s.spawn_weight>0`);
    const [dropRows]: any = await db.query(`SELECT d.creature_id, i.name, i.icon, d.min_qty, d.max_qty FROM creature_loot_items d JOIN items i ON i.id=d.item_id WHERE d.drop_chance>0`);
    const creatures = (rows || []).map((r: any) => {
      const seenCount = Number(r.seenCount || 0);
      const killCount = Number(r.killCount || 0);
      const creatureLevel = Number(r.level || r.min_level || 1);
      const creatureId = Number(r.creatureId);

      let state: CodexState = "unknown";

      if (killCount >= 100) state = "mastered";
      else if (killCount >= 25) state = "studied";
      else if (killCount >= 1) state = "killed";
      else if (seenCount >= 1) state = "seen";

      const isUnknown = state === "unknown";
      const hasKilled = killCount > 0;

      const claimedMilestones = String(r.claimedMilestones || "")
        .split(",")
        .filter(Boolean);

      const creatureExp = hasKilled ? Number(r.exper || 0) : 0;

      function milestoneReward(key: string) {
        if (key === "studied") return creatureExp * 25;
        if (key === "mastered") return creatureExp * 100;
        return 0;
      }

      function buildMilestone(
        key: string,
        label: string,
        required: number,
        current: number,
        reward: string
      ) {
        const complete = current >= required;
        const claimed = claimedMilestones.includes(key);
        const rewardAmount = milestoneReward(key);

        return {
          key,
          label,
          required,
          current,
          complete,
          claimed,
          claimable: complete && rewardAmount > 0 && !claimed,
          rewardType: rewardAmount > 0 ? "xp" : null,
          rewardAmount,
          reward
        };
      }

      return {
        id: creatureId,
        state,
        regions: regionRows.filter((x:any)=>Number(x.creature_id)===creatureId).map((x:any)=>String(x.name)),
        drops: hasKilled ? dropRows.filter((x:any)=>Number(x.creature_id)===creatureId).map((x:any)=>({name:x.name,icon:x.icon,min:Number(x.min_qty),max:Number(x.max_qty)})) : [],

        name: isUnknown
          ? "Unknown Creature"
          : String(r.creatureName || "Creature"),

        description: hasKilled
          ? String(r.creatureDescription || "No codex entry has been recorded.")
          : isUnknown
            ? "This creature has not yet been discovered."
            : "This creature has been sighted, but not yet studied.",

        level: isUnknown ? null : creatureLevel,
        minLevel: isUnknown ? null : Number(r.min_level || r.level || 1),
        terrain: isUnknown ? null : String(r.terrain || "unknown"),
        rarity: isUnknown ? null : String(r.rarity || "common"),

        stats: hasKilled
          ? {
              maxhp: Number(r.maxhp || 0),
              attack: Number(r.attack || 0),
              defense: Number(r.defense || 0),
              agility: Number(r.agility || 0),
              crit: Number(r.crit || 0)
            }
          : null,

        archetype: isUnknown
          ? {
              id: null,
              name: "Unknown",
              img: null
            }
          : {
              id: r.archetypeId ? Number(r.archetypeId) : null,
              name: String(r.archetypeName || "Unknown Family"),
              img: r.archetypeImg || null
            },

        image: isUnknown
          ? null
          : r.creatureImage || "/images/defaults/creature.webp",

        progress: {
          seenCount,
          killCount,
          firstSeenAt: r.firstSeenAt,
          firstKilledAt: r.firstKilledAt
        },

        variants: isUnknown
          ? []
          : affixesByCreature.get(creatureId) || [],

        milestones: [
          buildMilestone(
            "discovered",
            "Discovered",
            1,
            seenCount,
            "Name and portrait revealed"
          ),
          buildMilestone(
            "first_kill",
            "First Kill",
            1,
            killCount,
            "Codex entry unlocked"
          ),
          buildMilestone(
            "studied",
            "Studied",
            25,
            killCount,
            `${creatureExp * 25} EXP`
          ),
          buildMilestone(
            "mastered",
            "Mastered",
            100,
            killCount,
            `${creatureExp * 100} EXP`
          )
        ]
      };
    });

    res.json({ creatures });
  } catch (err: any) {
    console.error("codex api failed:", err);
    console.error("code:", err?.code);
    console.error("message:", err?.message);
    console.error("sql:", err?.sql);
    res.status(500).json({ error: "server_error" });
  }
});







router.post("/api/codex/claim", requireLoginApi, async (req, res) => {
  const pid = Number((req.session as any).playerId);
  const creatureId = Number(req.body?.creatureId);
  const milestoneKey = String(req.body?.milestoneKey || "").trim();

  const milestoneRequired: Record<string, number> = {
    studied: 25,
    mastered: 100
  };

  const requiredKills = Object.prototype.hasOwnProperty.call(milestoneRequired, milestoneKey) ? milestoneRequired[milestoneKey] : 0;

  if (!Number.isFinite(creatureId) || !requiredKills) {
    return res.status(400).json({ error: "invalid_claim" });
  }

  let conn: any;
  try {
    conn = await db.getConnection();
    await conn.beginTransaction();
    await conn.query("SELECT id FROM players WHERE id=? FOR UPDATE", [pid]);
    const [[row]]: any = await conn.query(
      `
      SELECT
        c.id,
        c.name,
        c.exper,
        COALESCE(pbc.kill_count, 0) AS killCount,
        pbmc.id AS claimId
      FROM creatures c
      LEFT JOIN player_bestiary_creatures pbc
        ON pbc.creature_id = c.id
       AND pbc.player_id = ?
      LEFT JOIN player_bestiary_milestone_claims pbmc
        ON pbmc.creature_id = c.id
       AND pbmc.player_id = ?
       AND pbmc.milestone_key = ?
      WHERE c.id = ?
      LIMIT 1
      `,
      [pid, pid, milestoneKey, creatureId]
    );

    if (!row) { await conn.rollback(); return res.status(404).json({ error: "creature_not_found" }); }

    const killCount = Number(row.killCount || 0);
    if (killCount < requiredKills) {
      await conn.rollback(); return res.status(400).json({ error: "milestone_not_complete" });
    }

    if (row.claimId) {
      await conn.rollback(); return res.status(400).json({ error: "reward_already_claimed" });
    }

    const rewardExp = Math.max(0, Number(row.exper || 0) * requiredKills);



    await conn.query(
      `
      INSERT INTO player_bestiary_milestone_claims (
        player_id,
        creature_id,
        milestone_key,
        reward_type,
        reward_amount
      )
      VALUES (?, ?, ?, ?, ?)
      `,
      [
        pid,
        creatureId,
        milestoneKey,
        "xp",
        rewardExp
      ]
    );
    
    const { levelUp } = await grantExperienceTx(conn, pid, rewardExp);
    await conn.commit();
    res.json({
      success: true,
      creatureId,
      milestoneKey,
      rewardExp,
      levelUp
    });
  } catch (err) {
    if (conn) await conn.rollback();
    console.error("codex claim failed:", err);
    res.status(500).json({ error: "server_error" });
  } finally { if (conn) conn.release(); }
});

// =======================
// CODEX MODAL + FALLBACK PAGE
// =======================
const codexModalMarkup = `
<div class="gf-reference-modal__header">
  <div>
    <div class="gf-reference-modal__kicker">Bestiary</div>
    <h2 class="gf-reference-modal__title">Creature Codex</h2>
    <p class="gf-reference-modal__subtitle">Discover creatures, study variants, and claim mastery rewards.</p>
  </div>
  <button class="gf-reference-modal__close" type="button" data-gf-reference-close aria-label="Close Bestiary">×</button>
</div>

<div class="gf-reference-layout gf-reference-layout--codex">
  <aside class="gf-reference-sidebar">
    <div id="codex-filters" class="gf-reference-filters">
      <button class="gf-reference-chip is-active" type="button" data-filter="all">All</button>
      <button class="gf-reference-chip" type="button" data-filter="seen">Seen</button>
      <button class="gf-reference-chip" type="button" data-filter="killed">Killed</button>
      <button class="gf-reference-chip" type="button" data-filter="studied">Studied</button>
      <button class="gf-reference-chip" type="button" data-filter="mastered">Mastered</button>
      <button class="gf-reference-chip" type="button" data-filter="unknown">Unknown</button>
    </div>
    <div id="codex-status" class="gf-reference-status">Loading creature records…</div>
    <div id="codex-creature-list" class="gf-reference-list"></div>
    <div id="codex-pager" class="gf-reference-pager"></div>
  </aside>

  <section class="gf-reference-detail">
    <div id="codex-detail" class="gf-reference-detail__inner">
      <div class="gf-reference-empty">
        <div class="gf-reference-empty__sigil">☉</div>
        <div>Choose a creature to inspect its record.</div>
      </div>
    </div>
  </section>
</div>`;

router.get("/ui/codex-modal", requireLogin, async (_req, res) => {
  res.type("html").send(codexModalMarkup);
});

router.get("/codex", requireLogin, async (_req, res) => {
  res.send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Guildforge | Bestiary</title>
  <link rel="stylesheet" href="/guildforge-reference-modal.css" />
  <link rel="stylesheet" href="/ui/toast.css" />
</head>
<body class="gf-reference-fallback">
  <script src="/ui/toast.js"></script>
  <script src="/guildforge-reference-modal.js"></script>
  <script>
    window.addEventListener("DOMContentLoaded", () => {
      window.GFReferenceModal?.open("codex");
    });
  </script>
</body>
</html>`);
});

export default router;
