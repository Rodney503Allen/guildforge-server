// rest.routes.ts
import express from "express";
import { db } from "../db/index";
import { getFinalPlayerStats } from "../systems/players/playerService";
import {
  getActiveConsumableBuffs,
  getRestConsumables,
  useRestConsumable,
} from "../systems/inventory/consumableService";

import { getSurvivalInventory, craftSurvivalItem, consumeCampfireKit, consumeCampfireLog } from "../systems/players/survivalService";

const router = express.Router();

const CAMPFIRE_DURATION = 5 * 60 * 1000;
const REST_TICK_MS = 10 * 1000;

const BASE_REST_PERCENT = 0.05;
const CAMPFIRE_REST_PERCENT = 0.10;

function requireLogin(req: any, res: any, next: any) {
  if (!req.session || !req.session.playerId) return res.redirect("/login.html");
  next();
}

function escapeHtml(value: unknown) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function titleCase(value: unknown) {
  return String(value || "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function formatDuration(seconds: number) {
  const safeSeconds = Math.max(0, Math.ceil(Number(seconds) || 0));

  if (safeSeconds < 60) return `${safeSeconds}s`;

  const minutes = Math.floor(safeSeconds / 60);
  const remainingSeconds = safeSeconds % 60;

  if (remainingSeconds === 0) return `${minutes}m`;
  return `${minutes}m ${remainingSeconds}s`;
}

function formatEffect(effect: any) {
  const amount = Number(effect.effect_value) || 0;
  const duration = Number(effect.duration_seconds) || 0;

  if (effect.effect_type === "heal") {
    return `Restores ${amount} Health`;
  }

  if (effect.effect_type === "restore_sp") {
    return `Restores ${amount} Spirit`;
  }

  if (effect.effect_type === "buff") {
    const stat = titleCase(effect.stat_key || "buff");
    const signed = amount > 0 ? `+${amount}` : `${amount}`;
    const durationText = duration > 0 ? ` for ${formatDuration(duration)}` : "";
    return `${signed} ${stat}${durationText}`;
  }

  return "Provides an alchemical effect";
}

function renderConsumables(consumables: any[], disabled: boolean) {
  if (!consumables.length) {
    return `<div class="rest-empty-state"><div class="rest-empty-icon">🧪</div><div><strong>No usable consumables</strong><p>Potions in your inventory will appear here.</p></div></div>`;
  }

  return consumables.map((item) => {
    const itemId = Number(item.itemId);
    if (!Number.isSafeInteger(itemId) || itemId <= 0) return "";
    const effectLines = item.effects?.length
      ? item.effects.map((effect: any) => formatEffect(effect))
      : ["Consumable effect"];
    const family = titleCase(item.family || "consumable");
    const quantity = Math.max(0, Number(item.quantity) || 0);
    return `
      <button type="button" class="rest-consumable-slot" data-rest-item-id="${itemId}"
        aria-label="${escapeHtml(item.name)}. ${escapeHtml(effectLines.join('; '))}. ${quantity} remaining. Right click to use."
        ${disabled || quantity === 0 ? "disabled" : ""}>
        <span class="rest-consumable-art">${item.icon
          ? `<img src="${escapeHtml(item.icon)}" alt="" loading="lazy">`
          : `<span aria-hidden="true">🧪</span>`}</span>
        <span class="rest-consumable-count">${quantity}</span>
        <span class="rest-consumable-tooltip" role="tooltip">
          <strong>${escapeHtml(item.name)}</strong>
          <span class="rest-consumable-family">${escapeHtml(family)}</span>
          ${item.description ? `<span>${escapeHtml(item.description)}</span>` : ""}
          ${effectLines.map((line: string) => `<span class="rest-consumable-effect">${escapeHtml(line)}</span>`).join("")}
          <em>Right-click to use · Owned: ${quantity}</em>
        </span>
      </button>`;
  }).join("");
}

function renderActiveEffects(buffs: any[]) {
  if (!buffs.length) {
    return `
      <div class="active-effect-empty">
        No active alchemical preparations.
      </div>
    `;
  }

  return buffs
    .map((buff) => {
      const expires = new Date(buff.expires_at).getTime();
      const remaining = Math.max(0, Math.ceil((expires - Date.now()) / 1000));
      const value = Number(buff.value) || 0;
      const signed = value > 0 ? `+${value}` : `${value}`;
      const label = titleCase(buff.stat);

      return `
        <div class="active-effect-row">
          <div>
            <strong>${escapeHtml(label)}</strong>
            <span>${escapeHtml(`${signed} ${label}`)}</span>
          </div>
          <span class="active-effect-time" data-effect-seconds="${remaining}">${formatDuration(remaining)}</span>
        </div>
      `;
    })
    .join("");
}

// World campfires are shared by every player on the exact tile.
async function findTileCampfire(x: number, y: number, executor: any = db) {
  const [[fire]]: any = await executor.query(
    `SELECT id, owner_player_id, expires_at FROM world_campfires
     WHERE map_x=? AND map_y=? AND expires_at > ? LIMIT 1`,
    [x, y, Date.now()]
  );
  return fire || null;
}

async function findPlayerCampfire(playerId: number) {
  const [[player]]: any = await db.query(
    `SELECT map_x, map_y FROM players WHERE id=? LIMIT 1`, [playerId]
  );
  return player ? findTileCampfire(Number(player.map_x), Number(player.map_y)) : null;
}

async function hasActiveCreature(playerId: number) {
  const [[row]]: any = await db.query(
    `SELECT id FROM player_creatures WHERE player_id=? LIMIT 1`,
    [playerId]
  );

  return !!row;
}

async function ensureRestSession(playerId: number) {
  const now = Date.now();

  await db.query(
    `
    INSERT IGNORE INTO player_rest
      (player_id, started_at, campfire_expires_at, last_tick_at, state)
    VALUES (?, ?, 0, ?, 'resting')
    `,
    [playerId, now, now]
  );
}

async function applyRestTicks(playerId: number) {
  const [[camp]]: any = await db.query(
    `SELECT * FROM player_rest WHERE player_id=? LIMIT 1`,
    [playerId]
  );

  if (!camp) return null;

  const now = Date.now();

  const stats = await getFinalPlayerStats(playerId);
  if (!stats) return camp;

  const hasCampfire = Boolean(await findPlayerCampfire(playerId));
  const restorePercent = hasCampfire ? CAMPFIRE_REST_PERCENT : BASE_REST_PERCENT;

  const ticks = Math.floor((now - Number(camp.last_tick_at)) / REST_TICK_MS);
  if (ticks <= 0) return camp;

  const hpGain = Math.max(1, Math.floor(stats.maxhp * restorePercent)) * ticks;
  const spGain = Math.max(1, Math.floor(stats.maxspoints * restorePercent)) * ticks;

  await db.query(
    `
    UPDATE players
    SET hpoints = LEAST(hpoints + ?, ?),
        spoints = LEAST(spoints + ?, ?)
    WHERE id=?
      AND hpoints > 0
    `,
    [hpGain, stats.maxhp, spGain, stats.maxspoints, playerId]
  );

  const newLastTick = Number(camp.last_tick_at) + ticks * REST_TICK_MS;

  await db.query(
    `UPDATE player_rest SET last_tick_at=? WHERE player_id=?`,
    [newLastTick, playerId]
  );

  return {
    ...camp,
    last_tick_at: newLastTick,
  };
}

async function renderRestContent(pid: number, isModal = false) {
  const inCombat = await hasActiveCreature(pid);

  if (!inCombat) {
    await ensureRestSession(pid);
    await applyRestTicks(pid);
  }

  const [[player]]: any = await db.query(
    `
    SELECT id, name, level, hpoints, spoints, gold
    FROM players
    WHERE id=?
    LIMIT 1
    `,
    [pid]
  );

  if (!player) return null;

  const [[camp]]: any = await db.query(
    `SELECT * FROM player_rest WHERE player_id=? LIMIT 1`,
    [pid]
  );

  const consumables = await getRestConsumables(pid);
  const activeConsumableBuffs = await getActiveConsumableBuffs(pid);
  const survival = await getSurvivalInventory(pid);

  const now = Date.now();
  const tileFire = await findPlayerCampfire(pid);
  const hasCampfire = Boolean(tileFire);
  const campfireSeconds = tileFire
    ? Math.max(0, Math.ceil((Number(tileFire.expires_at) - now) / 1000))
    : 0;

  const isDead = Number(player.hpoints) <= 0;
  const consumablesDisabled = inCombat || isDead;

  return `
    <section class="rest-panel" data-rest-active="true">
      <div class="rest-hero">
        <div>
          <div class="rest-kicker">Wilderness Camp</div>
          <h1>Rest & Camp</h1>
          <p>Resting restores 5% Health and Spirit every 10 seconds, or 10% beside a campfire. Fires are shared with fellow adventurers.</p>
        </div>

        ${
          isModal
            ? `<button class="rest-btn ghost" onclick="closeRestModal()">Close</button>`
            : `<a class="rest-btn ghost" href="/world">Return to World</a>`
        }
      </div>

      <div class="rest-grid">
        <section class="rest-scene">
          <div class="scene-overlay">
            <div class="camp-status ${hasCampfire ? "good" : "bad"}">
              ${hasCampfire ? "🔥 Campfire Active" : "🔥 No Campfire"}
            </div>
            <p>
              ${
                hasCampfire
                  ? `Fire expires in <span data-campfire-seconds="${campfireSeconds}">${campfireSeconds}</span>. Recovery increased to 10% every 10 seconds.`
                  : `Base recovery active: 5% Health and Spirit every 10 seconds.`
              }
            </p>
          </div>
        </section>

        <section class="rest-actions">
          <div class="rest-card">
            <div>
              <h2>Campfire</h2>
              <p>Double your recovery rate while resting in the wilderness. Placing a fire requires 1 Campfire Kit; refreshing any fire on this tile requires 1 Log. Fires are shared and remain after you leave. Kits: ${survival.kits} · Logs: ${survival.logs}.</p>
              ${
                inCombat
                  ? `<span class="warn">You cannot start a fire in combat.</span>`
                  : isDead
                    ? `<span class="warn">You cannot start a fire while dead.</span>`
                    : hasCampfire
                      ? `<span class="good-text">Campfire recovery active.</span>`
                      : `<span class="warn">No campfire active.</span>`
              }
            </div>

            <button
              class="rest-btn primary"
              onclick="startCampfire(event)"
              ${hasCampfire ? (survival.logs < 1 ? 'disabled title="Requires a Log to refresh"' : "") : (survival.kits < 1 ? 'disabled title="Requires a Campfire Kit"' : "")}
              ${inCombat || isDead ? "disabled" : ""}
            >
              ${hasCampfire ? "Refresh Fire" : "Start Fire"}
            </button>
          </div>

          <div class="rest-card consumables-card">
            <div class="rest-card-heading">
              <div>
                <h2>Consumables</h2>
                <p>Use potions and alchemical preparations before returning to the road.</p>
              </div>
              <div class="rest-card-icon">🧪</div>
            </div>

            ${
              consumablesDisabled
                ? `<span class="warn">Consumables cannot be used while ${isDead ? "dead" : "in combat"}.</span>`
                : ""
            }

            <div class="consumable-list" aria-label="Rest consumables">
              ${renderConsumables(consumables, consumablesDisabled)}
            </div>
          </div>

          <div class="rest-card active-effects-card">
            <div class="rest-card-heading">
              <div>
                <h2>Active Preparations</h2>
                <p>Timed alchemical effects currently affecting your character.</p>
              </div>
              <div class="rest-card-icon">✨</div>
            </div>

            <div class="active-effect-list">
              ${renderActiveEffects(activeConsumableBuffs)}
            </div>
          </div>

          <div class="activity-grid">
            <div class="activity-card locked">
              <div class="activity-icon">🍖</div>
              <h3>Cook</h3>
              <p>Prepare meals at your campfire.</p>
              <span>Coming Soon</span>
            </div>

            <div class="activity-card survival-craft-toggle" role="button" tabindex="0" onclick="toggleSurvivalCraft()" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();toggleSurvivalCraft()}" >
              <div class="activity-icon">🛠️</div>
              <h3>Craft</h3>
              <p>Create basic survival tools and supplies.</p>
              <span>Open Survival Crafting</span>
            </div>
          </div>
          <div class="survival-modal" id="survivalCrafting" role="dialog" aria-modal="true" aria-label="Survival Crafting" hidden>
             <div class="survival-modal-backdrop" onclick="toggleSurvivalCraft(false)"></div>
             <section class="survival-modal-panel">
            <div class="survival-head"><div><h2>Survival Crafting</h2><span>Logs: ${survival.logs} · Kindling: ${survival.kindling} · Kits: ${survival.kits}</span></div><button type="button" class="rest-btn ghost" onclick="toggleSurvivalCraft(false)" aria-label="Close Survival Crafting">✕</button></div>
            <div class="survival-recipes">
              <div class="survival-recipe"><div><strong>🔥 Kindling</strong><small>Requires 1 Log (any tree)</small></div><button class="rest-btn primary" onclick="craftSurvival('kindling',this)" ${consumablesDisabled || survival.logs < 1 ? "disabled" : ""}>Craft</button><div class="survival-craft-progress" hidden><div class="survival-craft-progress-track"><div class="survival-craft-progress-fill"></div></div><small class="survival-craft-progress-label">Crafting… 3s</small></div></div>
              <div class="survival-recipe"><div><strong>🏕️ Campfire Kit</strong><small>Requires 1 Log (any tree) + 1 Kindling</small></div><button class="rest-btn primary" onclick="craftSurvival('campfire_kit',this)" ${consumablesDisabled || survival.logs < 1 || survival.kindling < 1 ? "disabled" : ""}>Craft</button><div class="survival-craft-progress" hidden><div class="survival-craft-progress-track"><div class="survival-craft-progress-fill"></div></div><small class="survival-craft-progress-label">Crafting… 3s</small></div></div>
            </div>
             </section>
           </div>
        </section>
      </div>
    </section>
  `;
}

router.get("/", requireLogin, async (req, res) => {
  const pid = Number((req.session as any).playerId);
  const content = await renderRestContent(pid, false);

  if (!content) return res.redirect("/login.html");

  res.send(`
<!doctype html>
<html>
<head>
  <title>Guildforge | Rest</title>
  <link rel="stylesheet" href="/statpanel.css">
  <link rel="stylesheet" href="/rest.css">
  <script defer src="/statpanel.js"></script>
  <script defer src="/rest.js"></script>
</head>
<body>
  <div id="statpanel-root"></div>

  <main class="rest-wrap">
    ${content}
  </main>
</body>
</html>
  `);
});

router.get("/modal", requireLogin, async (req, res) => {
  const pid = Number((req.session as any).playerId);
  const content = await renderRestContent(pid, true);

  if (!content) return res.status(401).send("");

  res.send(`
    <div id="restModal" class="rest-modal-shell">
      <div class="rest-modal-backdrop" onclick="closeRestModal()"></div>
      <div class="rest-modal-content">
        ${content}
      </div>
    </div>
  `);
});

router.post("/use-consumable", requireLogin, async (req, res) => {
  const pid = Number((req.session as any).playerId);
  const itemId = Number(req.body?.itemId);

  try {
    if (!Number.isSafeInteger(itemId) || itemId <= 0) throw new Error("INVALID_ITEM");
    if (await hasActiveCreature(pid)) throw new Error("CANNOT_USE_IN_COMBAT");
    const [[restPlayer]]: any = await db.query(`SELECT hpoints FROM players WHERE id=? LIMIT 1`, [pid]);
    if (!restPlayer || Number(restPlayer.hpoints) <= 0) throw new Error("CANNOT_USE_WHILE_DEAD");
    const result = await useRestConsumable(pid, itemId);

    const parts: string[] = [];
    if (result.healed > 0) parts.push(`restored ${result.healed} Health`);
    if (result.restoredSp > 0) parts.push(`restored ${result.restoredSp} Spirit`);
    if (result.appliedBuffs.length > 0) parts.push("applied its preparation effect");

    return res.json({
      success: true,
      message: `${result.itemName} ${parts.length ? parts.join(" and ") : "used"}.`,
      result,
    });
  } catch (error: any) {
    console.error("Rest consumable use failed:", error);

    return res.status(400).json({
      success: false,
      error: error?.message || "Could not use consumable.",
    });
  }
});

router.get("/tick", requireLogin, async (req, res) => {
  const pid = Number((req.session as any).playerId);

  if (!(await hasActiveCreature(pid))) {
    await ensureRestSession(pid);
    await applyRestTicks(pid);
  }

  const [[player]]: any = await db.query(
    `SELECT hpoints, spoints FROM players WHERE id=? LIMIT 1`,
    [pid]
  );

  const stats = await getFinalPlayerStats(pid);

  res.json({
    success: true,
    hpoints: Number(player?.hpoints || 0),
    spoints: Number(player?.spoints || 0),
    maxhp: Number(stats?.maxhp || 0),
    maxspoints: Number(stats?.maxspoints || 0),
  });
});

router.post("/craft-survival", requireLogin, async (req, res) => {
  const pid=Number((req.session as any).playerId);
  try { const result=await craftSurvivalItem(pid,String(req.body?.recipe || "")); return res.json({success:true,message:`Crafted ${result.name}.`}); }
  catch(error:any) {return res.status(400).json({success:false,error:error?.message || "Craft failed."});}
});

// The world renderer polls this compact endpoint so new and expired fires
// appear/disappear without forcing a full 11x11 world refresh.
router.get("/world-campfires", requireLogin, async (req, res) => {
  const pid = Number((req.session as any).playerId);
  try {
    const [[player]]: any = await db.query(
      `SELECT map_x, map_y FROM players WHERE id=? LIMIT 1`, [pid]
    );
    if (!player) return res.status(404).json({ success: false });
    const x = Number(player.map_x), y = Number(player.map_y);
    await db.query(`DELETE FROM world_campfires WHERE expires_at <= ?`, [Date.now()]);
    const [fires]: any = await db.query(
      `SELECT id, map_x AS x, map_y AS y, expires_at AS expiresAt
       FROM world_campfires WHERE map_x BETWEEN ? AND ?
       AND map_y BETWEEN ? AND ? AND expires_at > ?`,
      [x - 5, x + 5, y - 5, y + 5, Date.now()]
    );
    res.json({ success: true, fires });
  } catch (error) {
    console.error("World campfire query failed", error);
    res.status(500).json({ success: false });
  }
});

router.post("/start-fire", requireLogin, async (req, res) => {
  const pid = Number((req.session as any).playerId);
  const conn: any = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[player]]: any = await conn.query(
      `SELECT map_x, map_y, hpoints FROM players WHERE id=? FOR UPDATE`, [pid]
    );
    if (!player || Number(player.hpoints) <= 0) throw new Error("You cannot start a fire while dead.");
    const [enemies]: any = await conn.query(
      `SELECT id FROM player_creatures WHERE player_id=? LIMIT 1`, [pid]
    );
    if (enemies.length) throw new Error("You cannot start a fire during combat.");
    const x = Number(player.map_x), y = Number(player.map_y), now = Date.now();
    const [[tile]]: any = await conn.query(
      `SELECT terrain FROM world_map WHERE x=? AND y=? LIMIT 1`, [x, y]
    );
    if (!tile || ["water", "void", "town", "dungeon"].includes(String(tile.terrain).toLowerCase())) {
      throw new Error("You cannot place a campfire on this tile.");
    }
    // Remove expired records first; the UNIQUE tile key guarantees at most
    // one fire, even if different players place simultaneously.
    await conn.query(`DELETE FROM world_campfires WHERE map_x=? AND map_y=? AND expires_at <= ?`, [x, y, now]);
    const [[fire]]: any = await conn.query(
      `SELECT id, expires_at FROM world_campfires WHERE map_x=? AND map_y=? FOR UPDATE`, [x, y]
    );
    if (fire && Number(fire.expires_at) > now) {
      await consumeCampfireLog(conn, pid);
      await conn.query(`UPDATE world_campfires SET expires_at=? WHERE id=?`, [now + CAMPFIRE_DURATION, fire.id]);
    } else {
      await consumeCampfireKit(conn, pid);
      await conn.query(
        `INSERT INTO world_campfires (owner_player_id, map_x, map_y, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?)`,
        [pid, x, y, now, now + CAMPFIRE_DURATION]
      );
    }
    await conn.commit();
    return res.json({ success: true, expiresAt: now + CAMPFIRE_DURATION });
  } catch (error: any) {
    await conn.rollback();
    const conflict = error?.code === "ER_DUP_ENTRY";
    return res.status(400).json({ success: false,
      error: conflict ? "Another player just lit a fire here. Reopen Rest to use it." : (error?.message || "Could not start fire.") });
  } finally { conn.release(); }
});

router.post("/leave", requireLogin, async (req, res) => {
  const pid = Number((req.session as any).playerId);

  await applyRestTicks(pid);
  await db.query(`DELETE FROM player_rest WHERE player_id=?`, [pid]);

  res.redirect("/world");
});

router.post("/stop", requireLogin, async (req, res) => {
  const pid = Number((req.session as any).playerId);

  await applyRestTicks(pid);
  await db.query(`DELETE FROM player_rest WHERE player_id=?`, [pid]);

  res.json({ success: true });
});

export default router;
