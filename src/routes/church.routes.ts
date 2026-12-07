// church.routes.ts — Guildforge Sanctuary (revamp, single panel)
// - Removed the Vitals side card + all its styling
// - Keeps timer + heal/restore/revive logic intact

import express from "express";
import { db } from "../db/index";
import { getFinalPlayerStats } from "../systems/players/playerService";
import { getFavorStatus } from "../systems/npcs/sanctuaryFavorService";

const router = express.Router();
const WAIT_TIME = 5 * 60 * 1000; // 5 minutes



type BasePlayerRow = {
  id: number;
  name: string;
  level: number;
  hpoints: number;
  spoints: number;
  gold: number;
  revive_at: number | null;
};

function requireLogin(req: any, res: any, next: any) {
  if (!req.session || !req.session.playerId) return res.redirect("/login.html");
  next();
}

async function loadBasePlayer(pid: number): Promise<BasePlayerRow | null> {
  const [[row]]: any = await db.query(
    `SELECT id, name, level, hpoints, spoints, gold, revive_at FROM players WHERE id=? LIMIT 1`,
    [pid]
  );
  if (!row) return null;

  return {
    id: Number(row.id),
    name: String(row.name ?? ""),
    level: Number(row.level ?? 1),
    hpoints: Number(row.hpoints ?? 0),
    spoints: Number(row.spoints ?? 0),
    gold: Number(row.gold ?? 0),
    revive_at:
      row.revive_at === null || row.revive_at === undefined ? null : Number(row.revive_at),
  };
}

async function loadFinal(pid: number) {
  return await getFinalPlayerStats(pid); // includes maxhp/maxspoints (guild perks)
}

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n));
}

function getHealCost(level: number) {
  if (level <= 3) return 5;
  return Math.max(10, Math.floor(level * 4));
}

function getRestoreCost(level: number) {
  if (level <= 3) return 5;
  return Math.max(10, Math.floor(level * 4));
}

function getReviveCost(level: number) {
  return Math.max(50, Math.floor(level * 18));
}
function discountedCost(base: number, discount: number) {
  // Database discounts are percentage values (e.g. 5 for 5%).
  const pct = Math.max(0, Math.min(100, Number(discount) || 0));
  return Math.max(0, Math.ceil(base * (1 - pct / 100)));
}

// =======================
// SANCTUARY PAGE
// =======================
router.get("/", requireLogin, async (req, res) => {
  const pid = Number((req.session as any).playerId);

  const base = await loadBasePlayer(pid);
  if (!base) return res.redirect("/login.html");

  const stats = await loadFinal(pid);
  if (!stats) return res.redirect("/login.html");

  // Trust computed maxes; clamp current values to max
  let hpoints = clamp(base.hpoints, 0, stats.maxhp);
  let spoints = clamp(base.spoints, 0, stats.maxspoints);
  let revive_at: number | null = base.revive_at;

  // If dead and no timer started, start it
  if (hpoints <= 0 && !revive_at) {
    const reviveAt = Date.now() + WAIT_TIME;
    await db.query(`UPDATE players SET revive_at=? WHERE id=?`, [reviveAt, pid]);
    revive_at = reviveAt;
  }

  // If timer finished, auto revive (free)
  if (revive_at && Date.now() >= revive_at) {
    await db.query(
      `
      UPDATE players
      SET
        revive_at = NULL,
        hpoints = ?,
        spoints = ?,
        map_x = 0,
        map_y = 0
      WHERE id = ?
      `,
      [stats.maxhp, stats.maxspoints, pid]
    );
    hpoints = stats.maxhp;
    spoints = stats.maxspoints;
    revive_at = null;
  }

  const isDead = hpoints <= 0;
  const { rank } = await getFavorStatus(pid);
  const healCost = discountedCost(getHealCost(base.level), rank.heal_discount);
  const restoreCost = discountedCost(getRestoreCost(base.level), rank.restore_discount);
  const reviveCost = discountedCost(getReviveCost(base.level), rank.revive_discount);
  const secondsLeft =
    revive_at ? Math.max(0, Math.ceil((revive_at - Date.now()) / 1000)) : 0;

  const hpFull = hpoints >= stats.maxhp;
  const spFull = spoints >= stats.maxspoints;

  const healDisabled = isDead || hpFull;
  const restoreDisabled = isDead || spFull;

  const healHint = isDead
    ? "Unavailable while dead"
    : hpFull
      ? "Already at full health"
      : `Cost: ${healCost}g`;

  const restoreHint = isDead
    ? "Unavailable while dead"
    : spFull
      ? "Already at full spirit"
      : `Cost: ${restoreCost}g`;

  const reviveHint = !isDead ? "Only when dead" : `Cost: ${reviveCost}g`;

res.send(`
<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Guildforge | Sanctuary</title>

  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Cinzel:wght@600;700&display=swap" rel="stylesheet">

  <link rel="stylesheet" href="/statpanel.css">
  <script defer src="/statpanel.js"></script>

  <link rel="stylesheet" href="/ui/toast.css">
  <script defer src="/ui/toast.js"></script>

  <link rel="stylesheet" href="/church.css">
  <link rel="stylesheet" href="/sanctuaryDonationsModal.css">
  <link rel="stylesheet" href="/sanctuaryRespec.css">
  <script src="/audioManager.js"></script>
  <script defer src="/church.js"></script>
  <script defer src="/sanctuaryDonationsModal.js"></script>
  <script defer src="/sanctuaryRespec.js"></script>
</head>

<body>
  <div id="statpanel-root"></div>

  <script>
    window.__SANCTUARY_IS_DEAD__ = ${isDead ? "true" : "false"};
  </script>

  <main class="sanctuary-page">
    <div class="sanctuary-shell frame-host">
  <span class="frame-border main" aria-hidden="true"></span>

      <section class="sanctuary-hero">
        <div class="hero-title">
          <div class="hero-icon">⛪</div>

          <div>
            <h1>Sanctuary of Light</h1>
            <p>A place where the dying linger, and the faithful are restored.</p>
          </div>
        </div>

        <span class="hero-divider-center" aria-hidden="true"></span>

        <div class="hero-actions">
          <a class="btn danger" href="/town">Return to Town</a>
        </div>
      </section>

      <section class="sanctuary-grid">

        <div class="card frame-host">
          <span class="frame-border panel" aria-hidden="true"></span>
          <div class="cardHeader">
            <div class="cardTitle">
              <h2>Church Services</h2>
              <p>Rest, recover, and seek sacred aid.</p>
            </div>
            <span class="badge good">Sanctuary</span>
          </div>

          <div class="cardBody">

            <div class="storyBox frame-host">
              <span class="frame-border sub" aria-hidden="true"></span>

              <p class="storyText">
                <i>"Kneel, and let the ember-lanterns burn your wounds away. The Sanctuary asks only a coin... or your patience."</i>
              </p>
            </div>

            <div class="divider"></div>

            <div class="serviceList">

              <div class="serviceTile frame-host">
                <span class="frame-border sub" aria-hidden="true"></span>

                <div class="serviceIcon">❤️</div>

                <div class="serviceLabel">
                  <strong>Restore Health</strong>
                  <span>${healHint}</span>
                </div>

                <form method="POST" action="/church/heal">
                  <button
                    class="btn ${healDisabled ? "disabled" : "primary"}"
                    ${healDisabled ? "disabled" : ""}
                  >
                    Heal (${healCost}g)
                  </button>
                </form>
              </div>

              <div class="serviceTile frame-host">
                <span class="frame-border sub" aria-hidden="true"></span>

                <div class="serviceIcon">✨</div>

                <div class="serviceLabel">
                  <strong>Restore Spirit</strong>
                  <span>${restoreHint}</span>
                </div>

                <form method="POST" action="/church/restore">
                  <button
                    class="btn ${restoreDisabled ? "disabled" : "primary"}"
                    ${restoreDisabled ? "disabled" : ""}
                  >
                    Restore (${restoreCost}g)
                  </button>
                </form>
              </div>

              <div class="serviceTile isLocked frame-host">
                <span class="frame-border sub" aria-hidden="true"></span>

                <div class="serviceIcon">🕊️</div>

                <div class="serviceLabel">
                  <strong>Blessings</strong>
                  <span>Temporary boons for your next venture.</span>
                </div>

                <button class="btn disabled" disabled>Coming Soon</button>
              </div>

              <div class="serviceTile isLocked frame-host">
                <span class="frame-border sub" aria-hidden="true"></span>

                <div class="serviceIcon">🧿</div>

                <div class="serviceLabel">
                  <strong>Purification</strong>
                  <span>Cleanse curses and corruption.</span>
                </div>

                <button class="btn disabled" disabled>Coming Soon</button>
              </div>

              <div class="serviceTile frame-host">
                <span class="frame-border sub" aria-hidden="true"></span>
                <div class="serviceIcon">⚖️</div>
                <div class="serviceLabel">
                  <strong>Respecialization</strong>
                  <span>Disciple unlock: one free attribute and skill reset, then paid resets.</span>
                </div>
                <button class="btn primary" type="button" id="openSanctuaryRespec">Respec</button>
              </div>

              <div class="serviceTile frame-host">
                <span class="frame-border sub" aria-hidden="true"></span>

                <div class="serviceIcon">📿</div>

                <div class="serviceLabel">
                  <strong>Donate</strong>
                  <span>Offer sacred relics to Valenyr and earn Favor.</span>
                </div>

                <button class="btn primary" type="button" id="openSanctuaryDonations">Donate Relics</button>
              </div>

            </div>

            <div class="note">
              The Sanctuary keeps records of every offering. In time, devotion may open stronger blessings, cleansing rites, and deeper favor.
            </div>

          </div>
        </div>

        <aside class="right-stack">
          <div class="card ${isDead ? "isDanger" : "isMuted"} frame-host">
          <span class="frame-border panel" aria-hidden="true"></span>
            <div class="cardHeader compact">
              <div class="cardTitle">
                <h2>Revival</h2>
                <p>${isDead ? "You walk between life and death." : "Only available when you fall in battle."}</p>
              </div>
              <span class="badge ${isDead ? "warn" : ""}">${isDead ? "Critical" : "Locked"}</span>
            </div>

            <div class="cardBody">
              <div class="reviveBox frame-host">
              <span class="frame-border sub" aria-hidden="true"></span>
                <div class="reviveRow">
                  <div>
                    <div class="reviveTitle">🕯️ Revival Blessing</div>
                    <div class="reviveHint">${reviveHint}</div>
                  </div>

                  <form id="reviveForm">
                    <button
                      id="reviveBtn"
                      type="submit"
                      class="btn danger ${!isDead ? "disabled" : ""}"
                      ${!isDead ? "disabled" : ""}
                    >
                      Revive (${reviveCost}g)
                    </button>
                  </form>
                </div>

                <div class="divider"></div>

                ${
                  revive_at
                    ? `
                      <div class="timerRow">
                        <div class="timerLabel">Free resurrection in</div>
                        <div class="timerPill">
                          <span id="timer" data-seconds="${secondsLeft}">${secondsLeft}</span>s
                        </div>
                      </div>
                      <div class="timerNote">
                        Wait it out and you’ll be restored to full health and spirit automatically.
                      </div>
                    `
                    : `
                      <div class="timerRow">
                        <div class="timerLabel">Free resurrection</div>
                        <div class="timerNote">
                          ${isDead ? "Timer will appear shortly if it hasn’t already." : "Not applicable while alive."}
                        </div>
                      </div>
                    `
                }
              </div>
            </div>
          </div>

          <div class="card reputation-card frame-host">
            <span class="frame-border panel" aria-hidden="true"></span>
            <div class="cardHeader compact">
              <div class="cardTitle">
                <h2>Sanctuary Reputation</h2>
                <p>Your devotion is remembered.</p>
              </div>
              <span class="badge warn">Loading Favor</span>
            </div>

            <div class="cardBody">
              <div class="repSummary">
                <div class="repSeal">✝</div>

                <div class="repInfo">
                  <div class="repLabel">Favor Level</div>
                  <div class="repLevel">1</div>

                  <div class="repBarWrap">
                    <div class="repBarFill" style="width: 0%;"></div>
                  </div>

                  <div class="repProgress">0 / 1,000 Favor</div>
                  <div class="repRank">Current Rank: <strong>Pilgrim</strong></div>
                  <div class="repNext">Next Rank: <strong>Acolyte</strong></div>
                </div>
              </div>

              <div class="divider"></div>

              <div class="repRanks">
                <div class="repRankRow active frame-host">
                  <span class="frame-border sub" aria-hidden="true"></span>
                  <span>Pilgrim</span>
                  <small>Basic healing, spirit restoration, and revival services.</small>
                </div>

                <div class="repRankRow frame-host">
                  <span class="frame-border sub" aria-hidden="true"></span>
                  <span>Acolyte</span>
                  <small>Soul Recall; Blessing of the Pilgrim; 5% discount on restoration services.</small>
                </div>

                <div class="repRankRow frame-host">
                  <span class="frame-border sub" aria-hidden="true"></span>
                  <span>Disciple</span>
                  <small>Attribute and skill respecs available.</small>
                </div>

                <div class="repRankRow frame-host">
                  <span class="frame-border sub" aria-hidden="true"></span>
                  <span>Devotee</span>
                  <small>Sacred Provisioner access; 10% off healing and restoration.</small>
                </div>

                <div class="repRankRow frame-host">
                  <span class="frame-border sub" aria-hidden="true"></span>
                  <span>Oathbound</span>
                  <small>Rite of Purification for cursed equipment.</small>
                </div>

                <div class="repRankRow frame-host">
                  <span class="frame-border sub" aria-hidden="true"></span>
                  <span>Anointed</span>
                  <small>Greater Blessings; 15% discount on paid revival.</small>
                </div>

                <div class="repRankRow frame-host">
                  <span class="frame-border sub" aria-hidden="true"></span>
                  <span>Radiant</span>
                  <small>Special blessing and cosmetic set; 15% off healing and restoration.</small>
                </div>

                <div class="repRankRow frame-host">
                  <span class="frame-border sub" aria-hidden="true"></span>
                  <span>Ascendant</span>
                  <small>Ascendant title and portrait; 20% off Sanctuary services.</small>
                </div>
              </div>

              <div class="repNote">
                Donate the Relics of Valenyr to gain permanent Favor and advance your Sanctuary rank.
              </div>
            </div>
          </div>
        </aside>

      </section>
    </div>
  </main>

  <div class="sanctuary-donation-overlay" id="sanctuaryDonationOverlay" hidden>
    <section class="sanctuary-donation-modal" role="dialog" aria-modal="true" aria-labelledby="sanctuaryDonationTitle" tabindex="-1">
      <header class="sanctuary-donation-header">
        <div><span class="sanctuary-donation-eyebrow">SANCTUARY OF LIGHT</span>
          <h2 id="sanctuaryDonationTitle">Sacred Offerings</h2>
          <p>Return the Relics of Valenyr. Every offering deepens your devotion.</p>
        </div>
        <button type="button" id="closeSanctuaryDonations" class="sanctuary-donation-close" aria-label="Close donations">×</button>
      </header>
      <div class="sanctuary-donation-standing" id="sanctuaryDonationStanding">Loading your standing…</div>
      <div id="sanctuaryDonationMessage" class="sanctuary-donation-message" role="status" aria-live="polite"></div>
      <div class="sanctuary-donation-list" id="sanctuaryDonationList" aria-live="polite">
        <div class="sanctuary-donation-loading">Gathering the relic records…</div>
      </div>
      <footer class="sanctuary-donation-footer">
        <span>Donated relics are consumed. Favor is permanent.</span>
        <button type="button" id="footerCloseSanctuaryDonations" class="btn">Close</button>
      </footer>
    </section>
  </div>
  <div class="sanctuary-respec-overlay" id="sanctuaryRespecOverlay" hidden>
    <section class="sanctuary-respec-modal" role="dialog" aria-modal="true" aria-labelledby="sanctuaryRespecTitle">
      <button class="sanctuary-respec-close" type="button" id="closeSanctuaryRespec" aria-label="Close">×</button>
      <h2 id="sanctuaryRespecTitle">Sanctuary Respecialization</h2>
      <p id="sanctuaryRespecStanding">Consulting the Sanctuary records…</p>
      <div class="sanctuary-respec-options" id="sanctuaryRespecOptions"></div>
      <p id="sanctuaryRespecMessage" role="status"></p>
    </section>
  </div>
  <div class="toast-wrap" id="toastWrap"></div>
</body>
</html>
`);
});

// =======================
// HEAL HP
// =======================
router.post("/heal", requireLogin, async (req, res) => {
  const pid = Number((req.session as any).playerId);

  const base = await loadBasePlayer(pid);
  if (!base) return res.redirect("/login.html");

  const stats = await loadFinal(pid);
  if (!stats) return res.redirect("/login.html");

  if (base.hpoints <= 0) return res.redirect("/church");
  if (base.hpoints >= stats.maxhp) return res.redirect("/church");
const { rank } = await getFavorStatus(pid);
 const cost = discountedCost(getHealCost(base.level), rank.heal_discount);

const [r]: any = await db.query(
  `UPDATE players SET hpoints=?, gold=gold-? WHERE id=? AND gold >= ?`,
  [stats.maxhp, cost, pid, cost]
);

if (!r?.affectedRows) {
  return res.redirect(
    "/church?error=" +
    encodeURIComponent(`You need ${cost} gold for this service.`)
  );
}

  res.redirect("/church");
});

// =======================
// RESTORE SP
// =======================
router.post("/restore", requireLogin, async (req, res) => {
  const pid = Number((req.session as any).playerId);

  const base = await loadBasePlayer(pid);
  if (!base) return res.redirect("/login.html");

  const stats = await loadFinal(pid);
  if (!stats) return res.redirect("/login.html");

  if (base.hpoints <= 0) return res.redirect("/church");
  if (base.spoints >= stats.maxspoints) return res.redirect("/church");
  const { rank } = await getFavorStatus(pid);
   const cost = discountedCost(getRestoreCost(base.level), rank.restore_discount);

  const [r]: any = await db.query(
    `UPDATE players SET spoints=?, gold=gold-? WHERE id=? AND gold >= ?`,
    [stats.maxspoints, cost, pid, cost]
  );

if (!r?.affectedRows) {
  return res.redirect(
    "/church?error=" +
    encodeURIComponent(`You need ${cost} gold for this service.`)
  );
}

res.redirect("/church");
});

// =======================
// REVIVE (GOLD)
// =======================
router.post("/revive", requireLogin, async (req, res) => {
  try {
    const pid = Number((req.session as any).playerId);

    const base = await loadBasePlayer(pid);

    if (!base) {
      return res.status(404).json({
        error: "Player not found."
      });
    }

    const stats = await loadFinal(pid);

    if (!stats) {
      return res.status(500).json({
        error: "Could not load player stats."
      });
    }

    if (base.hpoints > 0) {
      return res.status(400).json({
        error: "You are already alive."
      });
    }

    const { rank } = await getFavorStatus(pid);
    const cost = discountedCost(getReviveCost(base.level), rank.revive_discount);

    const [result]: any = await db.query(
      `
      UPDATE players
      SET
        hpoints = ?,
        spoints = ?,
        gold = gold - ?,
        revive_at = NULL,
        map_x = 0,
        map_y = 0
      WHERE id = ?
        AND gold >= ?
      `,
      [
        stats.maxhp,
        stats.maxspoints,
        cost,
        pid,
        cost
      ]
    );

    if (!result?.affectedRows) {
      return res.status(400).json({
        error: `You need ${cost} gold to revive.`
      });
    }

    return res.json({
      success: true,
      message: "You have been restored to life.",
      hpoints: stats.maxhp,
      spoints: stats.maxspoints,
      goldSpent: cost
    });
  } catch (err) {
    console.error("Church revival failed:", err);

    return res.status(500).json({
      error: "Revival failed."
    });
  }
});

export default router;
