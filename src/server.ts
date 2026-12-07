import express from "express";
import session from "express-session";
import { createServer } from "http";
import shopRoutes from "./routes/shop.routes";
import authRoutes from "./routes/auth.routes";
import playerRoutes from "./routes/player.routes";
import trainerRoutes from "./routes/trainer.routes";
import churchRoutes from "./routes/church.routes";
import sanctuaryFavorRoutes from "./routes/sanctuaryFavor.routes";
import equipmentRoutes from "./routes/equipment.routes";
import guildRoutes from "./routes/guild.routes";
import worldRoutes from "./routes/world.routes";
import townRoutes from "./routes/town.routes";

import {mounted} from "./systems/world/worldV3Caravans";
import inventoryRoutes from "./routes/inventory.routes";
import chatRoutes from "./routes/chat.routes";
import characterRoutes from "./routes/character.routes";
import combatRoutes from "./routes/combat.routes";
import spellRoutes from "./routes/spell.routes";
import { startStatusHeartbeat } from "./systems/players/statusHeartbeat";
import { db } from "./db/index";
import sellRoutes from "./routes/sell.routes";
import questRoutes from "./routes/quest.routes";
import questEventRoutes from "./routes/questEvent.routes";
import tavernRoutes from "./routes/tavern.routes";
import chestRoutes from "./routes/chests.routes";
import adminRoutes from "./routes/admin.routes";
import journalRoutes from "./routes/journal.routes";
import interactablesRoutes from "./routes/interactables.routes";
import codexRoutes from "./routes/codex.routes";
import gatheringRoutes from "./routes/gathering.routes";
import professionsRoutes from "./routes/professions.routes";
import workshopRoutes from "./routes/workshop.routes";
import refiningRoutes from "./routes/refining.routes";
import craftingRoutes from "./routes/crafting.routes";
import restRoutes from "./routes/rest.routes";
import spellLoadoutRoutes from "./routes/spellLoadout.routes";
import partyRoutes from "./routes/party.routes";
import huntRoutes from "./routes/hunt.routes";
import tradeRoutes from "./routes/trade.routes";
import { initializeSocketServer } from "./network/socketServer";
import dungeonRoutes from "./routes/dungeon.routes";
import dungeonCombatRoutes from "./routes/dungeonCombat.routes";
import dungeonPageRoutes from "./routes/dungeonPage.routes";
import worldEventRoutes from "./routes/worldEvent.routes";
import {
  deleteExpiredHavenReports
} from "./systems/world/havenReportService";
import tutorialRoutes from "./routes/tutorial.routes";
import playerCardRoutes from "./routes/playerCard.routes";
import sanctuaryRespecRoutes from "./routes/sanctuaryRespec.routes";
import worldV3Routes from "./routes/worldV3.routes";

import editorDraftRoutes from "./routes/editorDraft.routes";

const app = express();
const server = createServer(app);

app.get("/api/test", (_req, res) => {
  res.json({ status: "API OK" });
});

const PORT = Number(process.env.PORT) || 3000;

// =======================
// MIDDLEWARE
// =======================
app.use(editorDraftRoutes);
app.use(express.static("public"));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
const sessionMiddleware = session({
  secret: "guildforge_secret_change_me",
  resave: false,
  saveUninitialized: false,
  cookie: { secure: false }
});

app.use(sessionMiddleware);
app.use((req,res,next)=>{if(mounted(Number((req.session as any)?.playerId)) && !["GET","HEAD"].includes(req.method))return res.status(409).json({error:"Caravan traveling"});next();});
initializeSocketServer(
  server,
  sessionMiddleware,
);

// =======================
// GLOBAL DEATH CHECK
// =======================
app.use(async (req, res, next) => {

  // Ignore static files
  if (
    req.path.startsWith("/public") ||
    req.path.endsWith(".css") ||
    req.path.endsWith(".js") ||
    req.path.endsWith(".png") ||
    req.path.endsWith(".jpg") ||
    req.path.endsWith(".ico")
  ) {
    return next();
  }

  // Allow routes that handle death / login
  const allowed = [
    "/login.html",
    "/auth/login",
    "/auth/register",
    "/church",
    "/death",
    "/world/v3",
    "/logout",
    "/me",
    "/statpanel.html",
  ];

  if (allowed.some(path => req.path.startsWith(path))) {
    return next();
  }

  // Must be logged in
  const pid = (req.session as any)?.playerId;
  if (!pid || !Number.isInteger(pid)) {
    return next();
  }


  // Fetch health
try {
  const [[life]]: any = await db.query(
    "SELECT hpoints FROM players WHERE id=?",
    [pid]
  );

  if (life && life.hpoints <= 0) {
    return res.redirect("/world/v3");
  }
} catch (err) {
  console.error("Death check failed:", err);
}

  next();
});

app.use(shopRoutes);
app.use(equipmentRoutes);
app.use(guildRoutes);
app.use("/api", authRoutes);
app.use(playerRoutes);
app.use("/trainer", trainerRoutes);
app.use("/church", churchRoutes);
app.use("/church", sanctuaryFavorRoutes);
app.use(worldV3Routes);
app.use(worldRoutes);
app.use(townRoutes);

app.use(inventoryRoutes);
app.use(chatRoutes);
app.use(characterRoutes);
app.use(combatRoutes);
app.use(spellRoutes);
app.use(sellRoutes);
app.use("/api", questRoutes);
app.use("/api", questEventRoutes);
app.use("/api", tavernRoutes);
app.use(chestRoutes);
app.use(adminRoutes);
app.use(journalRoutes);
app.use("/api", interactablesRoutes);
app.use(codexRoutes);
app.use(gatheringRoutes);
app.use(professionsRoutes);
app.use("/workshop", workshopRoutes);
app.use("/workshop", refiningRoutes);
app.use("/workshop", craftingRoutes);
app.use("/rest", restRoutes);
app.use(spellLoadoutRoutes);
app.use(partyRoutes);
app.use(huntRoutes);
app.use("/api",tradeRoutes);
app.use("/api/dungeons", dungeonRoutes);
app.use("/api/dungeon-combat",dungeonCombatRoutes);
app.use("/", dungeonPageRoutes);
app.use(worldEventRoutes);
app.use(tutorialRoutes);
app.use("/api", playerCardRoutes);
app.use("/church", sanctuaryRespecRoutes);

// =======================
// MAIN PAGE
// =======================
app.get("/", (req, res) => {
  const pid = (req.session as any).playerId;
  if (!pid) return res.redirect("/login.html");

  return res.redirect("/world/v3");
});

// =======================
// INVENTORY
// =======================
app.get("/inventory", async (req,res)=>{
  const pid = (req.session as any).playerId;
  if (!pid) return res.redirect("/login.html");

  const [items]:any = await db.query(
    "SELECT name,type,rarity FROM inventory WHERE player_id=?",
    [pid]
  );

  const rows = items.map((i:any)=>`
    <tr><td>${i.name}</td><td>${i.type}</td><td>${i.rarity}</td></tr>
  `).join("");

  res.send(`
<h2>Inventory</h2>
<table border=1>${rows || "<tr><td colspan=3>Empty</td></tr>"}</table>
<a href="/">Return</a>
`);
});

// =======================
// DEATH SCREEN
// =======================
// Compatibility URL only; the seamless world owns death and respawning.
app.get(["/death", "/death.html", "/revive.html"], (req, res) => {
  if (!(req.session as any).playerId) return res.redirect("/login.html");
  return res.redirect("/world/v3");
});

// =======================
// LOGOUT
// =======================
app.get("/logout", (req, res) => {
  req.session.destroy(err => {
    if (err) {
      console.error("Logout error:", err);
      return res.redirect("/");
    }

    // Clear cookie explicitly
    res.clearCookie("connect.sid");

    // Send player back to login screen
    res.redirect("/login.html");
  });
});


// =======================
// HAVEN REPORT CLEANUP
// =======================
const HAVEN_REPORT_CLEANUP_INTERVAL_MS =
  60 * 60 * 1000;

async function cleanupHavenReports() {
  try {
    const deleted =
      await deleteExpiredHavenReports();

    if (deleted > 0) {
      console.log(
        `[Haven Reports] Deleted ${deleted} expired report(s).`
      );
    }
  } catch (err) {
    console.error(
      "[Haven Reports] Cleanup failed:",
      err
    );
  }
}

function startHavenReportCleanup() {
  // Clean stale reports immediately on server startup.
  void cleanupHavenReports();

  // Then keep the table clean once per hour.
  setInterval(() => {
    void cleanupHavenReports();
  }, HAVEN_REPORT_CLEANUP_INTERVAL_MS);
}

// =======================
// START
// =======================
server.listen(PORT, "0.0.0.0", () => {
  console.log(
    `Guildforge engine running on port ${PORT}`
  );

  startStatusHeartbeat();
  startHavenReportCleanup();
});