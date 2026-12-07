// src/town.routes.ts
import express from "express";
import { discoverTown } from "../systems/world/caravanService";
import { db } from "../db/index";
import { getAvailableRumorQuests } from "../systems/social/tavernService";
import { getActiveHavenReports } from "../systems/world/havenReportService";
import { getTutorialState, TutorialStep } from "../systems/quests/tutorialService";

const router = express.Router();

console.log("✅ TOWN ROUTES FILE LOADED");

function escapeHtml(value: any) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function stripPublicPath(path: string) {
  return path.startsWith("/public/") ? path.replace("/public/", "/") : path;
}

function normalizeTutorialRoute(value: any) {
  const route = String(value || "").toLowerCase().split("?")[0];
  return route.replace(/\.html$/i, "");
}

function renderServiceIcon(icon: any) {
  const v = String(icon || "").trim();
  if (!v) return `<span class="iconText">🏛</span>`;

  const isImg =
    v.startsWith("/") ||
    v.startsWith("http") ||
    v.includes("/") ||
    /\.(png|jpg|jpeg|webp|svg)$/i.test(v);

  if (isImg) {
    const src = stripPublicPath(v);
    return `<img class="iconImg" src="${escapeHtml(src)}" alt="">`;
  }

  return `<span class="iconText">${escapeHtml(v)}</span>`;
}

function serviceSubtitle(s: any) {
  const name = String(s?.name || "").toLowerCase();
  const route = String(s?.route || "").toLowerCase();

  if (route === "/shop") return "Browse wares, trade, and deal.";
  if (route === "/tavern") return "Rumors, quests, and good company.";
  if (route === "/trainer") return "Learn powerful spells and techniques.";
  if (route === "/church") return "Revive, heal, and restore your strength.";
  if (route === "/sell") return "Offload loot for coin and profit.";
  if (route === "/guild") return "Manage guild roles, perks, and progress.";
  if (route === "/inventory") return "Manage gear, items, and supplies.";
  if (route === "/quests") return "Review your active work and rumors.";
  if (route === "/world") return "Leave the safety of the walls.";
  if (route === "/workshop") return "Purchase tools, accept commissions, and master your professions.";

  if (name.includes("market")) return "Browse wares, trade, and deal.";
  if (name.includes("tavern")) return "Rumors, quests, and good company.";
  if (name.includes("trainer")) return "Learn powerful spells and techniques.";
  if (name.includes("church") || name.includes("sanctuary")) return "Revive, heal, and restore your strength.";
  if (name.includes("sell")) return "Offload loot for coin and profit.";
  if (name.includes("guild")) return "Manage guild roles, perks, and progress.";
  if (name.includes("quest")) return "Review your active work and rumors.";
  if (name.includes("inventory") || name.includes("backpack")) return "Manage gear, items, and supplies.";
  if (name.includes("workshop")) return "Purchase tools, accept commissions, and master your professions.";

  return "Open service.";
}

function serviceClass(s: any) {
  const route = String(s?.route || "").toLowerCase();
  const name = String(s?.name || "").toLowerCase();

  if (route === "/shop" || name.includes("market")) return "market";
  if (route === "/tavern" || name.includes("tavern")) return "tavern";
  if (route === "/trainer" || name.includes("trainer")) return "trainer";
  if (route === "/church" || name.includes("sanctuary") || name.includes("church")) return "sanctuary";
  if (route === "/sell" || name.includes("sell")) return "sell";
  if (route === "/guild" || name.includes("guild")) return "guild";
  return "default";
}

// =======================
// CURRENT TOWN JSON
// =======================
router.get("/town/current", async (req, res) => {
  const pid = (req.session as any)?.playerId;
  if (!pid) return res.status(401).json({ error: "Not logged in" });

  const [[player]]: any = await db.query(
    `SELECT map_x, map_y FROM players WHERE id=?`,
    [pid]
  );

  if (!player) return res.status(404).json({ error: "player_not_found" });

  const [[town]]: any = await db.query(
    `SELECT l.id, l.name
     FROM locations l
     INNER JOIN world_map wm
       ON wm.x = l.map_x AND wm.y = l.map_y
     WHERE l.map_x = ? AND l.map_y = ?
       AND wm.terrain = 'town'
     LIMIT 1`,
    [player.map_x, player.map_y]
  );

  if (!town) return res.json({ id: null, name: "Unknown" });

  res.json({ id: town.id, name: town.name });
});

// =======================
// GOSSIP
// =======================
router.get("/api/town/:townId/gossip", async (req, res) => {
  const pid = Number((req.session as any)?.playerId);
  if (!pid) return res.status(401).json({ error: "not_logged_in" });

  const townId = Number(req.params.townId);
  if (!Number.isFinite(townId)) {
    return res.status(400).json({ error: "invalid_town" });
  }

  try {
    const quests = await getAvailableRumorQuests(pid, townId);

    const gossipPool = quests.filter((q: any) => {
      return String(q.rumorHint || "").trim();
    });

    if (!gossipPool.length) {
      return res.json({
        hasGossip: false,
        text: "An uneasy silence hangs over the town. Nothing draws your attention."
      });
    }

    const pick = gossipPool[Math.floor(Math.random() * gossipPool.length)];

    return res.json({
      hasGossip: true,
      questId: Number(pick.questId),
      title: pick.title,
      text: pick.rumorHint
    });
  } catch (err: any) {
    console.error("town gossip failed:", err?.message);
    res.status(500).json({ error: "server_error" });
  }
});

// =======================
// HAVEN REPORTS
// =======================
router.get("/api/town/reports", async (req, res) => {
  const pid = Number((req.session as any)?.playerId);

  if (!pid) {
    return res.status(401).json({
      error: "not_logged_in"
    });
  }

  try {
    const reports = await getActiveHavenReports(20);

    return res.json({
      reports
    });
  } catch (err: any) {
    console.error("haven reports failed:", err?.message);

    return res.status(500).json({
      error: "server_error"
    });
  }
});

// =======================
// TOWN UI
// =======================
router.get("/town", async (req, res) => {
  const pid = (req.session as any).playerId;
  if (!pid) return res.redirect("/login.html");

const [[player]]: any = await db.query(
  `
    SELECT
      map_x,
      map_y,
      skill_points
    FROM players
    WHERE id = ?
    LIMIT 1
  `,
  [pid]
);

if (!player) return res.redirect("/login.html");

const hasAvailableSkillPoints =
  Number(player.skill_points || 0) >= 1;

// Resolve the tutorial target on the server so Town guidance does not depend
// on tutorial.js successfully rediscovering the correct service after render.
const tutorialState = await getTutorialState(Number(pid));
const tutorialStep = tutorialState?.completed ? null : Number(tutorialState?.step);
const tutorialRoute =
  tutorialStep === TutorialStep.ACCEPT_FIRST_QUEST ? "/tavern" :
  tutorialStep === TutorialStep.LEAVE_PORT_HAVEN ? "/world" :
  tutorialStep === TutorialStep.VISIT_TRAINER ? "/trainer" :
  tutorialStep === TutorialStep.VISIT_CHARACTER ? "/character" :
  null;

  const [[town]]: any = await db.query(`
    SELECT l.*
    FROM locations l
    INNER JOIN world_map wm
      ON wm.x = l.map_x AND wm.y = l.map_y
    WHERE l.map_x = ? AND l.map_y = ?
      AND wm.terrain = 'town'
    LIMIT 1
  `, [player.map_x, player.map_y]);

  if (!town) return res.redirect("/world");

  await discoverTown(Number(pid),Number(player.map_x),Number(player.map_y));

  const [servicesRaw]: any = await db.query(`
    SELECT *
    FROM location_services
    WHERE location_id = ?
    ORDER BY display_order ASC, name ASC
  `, [town.id]);

  const services = (servicesRaw || []).filter((s: any) => {
    const name = String(s.name || "").toLowerCase();
    const route = String(s.route || "").toLowerCase();

    const isLegacyShopByName =
      name.includes("general store") ||
      name.includes("blacksmith") ||
      name.includes("armorer");

    const isLegacyShopByRoute = route.startsWith("/shop/");

    return !(isLegacyShopByName || isLegacyShopByRoute);
  });

  if (!services.some((s: any) => String(s.route || "").toLowerCase() === "/shop")) {
    services.splice(1, 0, {
      name: "Market",
      route: "/shop",
      icon: "/icons/ui/market.png",
      display_order: 1
    });
  }

  if (!services.some((s:any)=>String(s.route||"").toLowerCase()==="/travel")) {
    services.push({name:"Caravan Master",route:"/travel",icon:"🐎",display_order:80});
  }

  const townName = escapeHtml(town.name || "Unknown Haven");
  const townDescription = escapeHtml(
    town.description ||
    "A guarded haven where travelers trade stories, mend wounds, and prepare for the wilds."
  );

  const havenBackgrounds: Record<string, string> = {
    "port haven": "/images/backgrounds/porthaven.webp",
    "val anash": "/images/backgrounds/valanash.webp",
    "stonehelm hold": "/images/backgrounds/stonehelmhold.webp",
    "winterrest": "/images/backgrounds/winterrest.webp",
  };

  const havenBackground =
    havenBackgrounds[String(town.name || "").trim().toLowerCase()] ||
    "/images/town/town-banner.webp";


  res.send(`
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Cinzel:wght@500;600;700;800&display=swap" rel="stylesheet">
  <title>Guildforge | ${townName}</title>

  <link rel="stylesheet" href="/statpanel.css">
  <link rel="stylesheet" href="/town.css">
  <link rel="stylesheet" href="/tutorial.css?v=7">
  <script defer src="/town.js"></script>
  <link rel="stylesheet" href="/caravan.css">
  <script defer src="/caravan.js"></script>
  <script defer src="/tutorial.js?v=8"></script>
</head>

<body>
  <div id="statpanel-root"></div>

  <main class="town-page">
    <section class="town-shell main-frame">

      <div class="town-layout">
        <!-- LEFT COLUMN -->
        <div class="town-main">
          <section
            class="town-hero"
            style="--haven-background: url('${escapeHtml(havenBackground)}');"
          >
            <div class="town-hero__shade"></div>
            <div class="town-hero__content">
              <div class="town-kicker">
                <span></span>
                Current Haven
                <span></span>
              </div>

              <h1>${townName}</h1>
              <p>${townDescription}</p>

              <div class="town-hero__actions">
                <span class="safe-chip">🛡 Safe Zone</span>
              </div>
            </div>
          </section>

          <section class="services-panel panel-frame">
            <div class="section-heading">
              <div>
                <h2>Town Services</h2>
                <p>Trade, train, heal, and prepare.</p>
              </div>
            </div>

            <div class="services-grid">
              ${services.map((s: any) => `
                <a class="service-tile service-${serviceClass(s)} ${
                    String(s.route || "").toLowerCase() === "/trainer" && hasAvailableSkillPoints
                      ? "has-spell-alert"
                      : ""
                  } ${
                    tutorialRoute === normalizeTutorialRoute(s.route)
                      ? "tutorial-server-target"
                      : ""
                  }"
                   href="${escapeHtml(s.route || "#")}"
                   data-tutorial-route="${escapeHtml(String(s.route || "").toLowerCase())}"
                   ${tutorialRoute === normalizeTutorialRoute(s.route) ? 'data-tutorial-active-target="true"' : ""}
                   tabindex="0">
                  <div class="service-icon">${renderServiceIcon(s.icon)}</div>
                  <div class="service-copy">
                    <strong>${escapeHtml(s.name)}</strong>
                    <span>${escapeHtml(serviceSubtitle(s))}</span>
                  </div>
                  <div class="service-arrow">›</div>
                </a>
              `).join("")}
            </div>

          </section>
        </div>

        <!-- RIGHT COLUMN -->
        <aside class="town-side">
          <section class="ledger-panel panel-frame">
            <div class="ledger-head">
              <div>
                <h2>📖 Town Ledger</h2>
                <p>Notes, updates, and warnings.</p>
              </div>
            </div>

            <div class="ledger-card">
              <div class="ledger-card__top">
                <h3>Town Encounters</h3>
                <span>Whispers</span>
              </div>
              <p id="town-gossip">Listening for whispers…</p>
              <div id="town-gossip-meta" class="ledger-meta"></div>
            </div>

<div class="ledger-card haven-reports-card">
  <div class="ledger-card__top">
    <h3>Haven Reports</h3>
    <span>World Activity</span>
  </div>

  <div class="haven-reports" id="world-feed">
    <div class="haven-reports__loading">
      <span class="report-loading-mark">◆</span>
      Gathering reports from across the realm…
    </div>
  </div>
</div>
            <div class="venture-card">
              <div class="venture-copy">
                <div class="venture-icon">⛰</div>
                <div>
                  <h3>Venture Out</h3>
                  <p>Supplies, gear, and luck — that's what survives the wild.</p>
                </div>
              </div>
                <a href="/world" data-tutorial-route="/world" ${tutorialRoute === "/world" ? 'data-tutorial-active-target="true"' : ""} class="leave-btn button-frame ${tutorialRoute === "/world" ? "tutorial-server-target" : ""}">Leave Haven <span>›</span></a>
            </div>
          </section>
        </aside>
      </div>
    </section>
  </main>

  <script>
    window.GF_TOWN_ID = ${Number(town.id)};
  </script>
  <script src="/statpanel.js"></script>
</body>
</html>
  `);
});

export default router;
