import express from "express";
import session from "express-session";
import { createServer } from "http";
import shopRoutes from "./shop.routes";
import authRoutes from "./auth.routes";
import playerRoutes from "./player.routes";
import trainerRoutes from "./trainer.routes";
import churchRoutes from "./church.routes";
import sanctuaryFavorRoutes from "./sanctuaryFavor.routes";
import equipmentRoutes from "./equipment.routes";
import guildRoutes from "./guild.routes";
import worldRoutes from "./world.routes";
import townRoutes from "./town.routes";
import travelRoutes from "./travel.routes";
import { isCaravanTraveling } from "./services/caravanService";
import inventoryRoutes from "./inventory.routes";
import chatRoutes from "./chat.routes";
import characterRoutes from "./character.routes";
import combatRoutes from "./combat.routes";
import spellRoutes from "./spell.routes";
import { startStatusHeartbeat } from "./services/statusHeartbeat";
import { db } from "./db";
import sellRoutes from "./sell.routes";
import questRoutes from "./quest.routes";
import questEventRoutes from "./questEvent.routes";
import tavernRoutes from "./tavern.routes";
import chestRoutes from "./chests.routes";
import adminRoutes from "./admin.routes";
import journalRoutes from "./journal.routes";
import interactablesRoutes from "./interactables.routes";
import codexRoutes from "./codex.routes";
import gatheringRoutes from "./gathering.routes";
import professionsRoutes from "./professions.routes";
import workshopRoutes from "./workshop.routes";
import refiningRoutes from "./refining.routes";
import craftingRoutes from "./crafting.routes";
import restRoutes from "./rest.routes";
import spellLoadoutRoutes from "./spellLoadout.routes";
import partyRoutes from "./party.routes";
import huntRoutes from "./hunt.routes";
import tradeRoutes from "./trade.routes";
import { initializeSocketServer } from "./socketServer";
import dungeonRoutes from "./dungeon.routes";
import dungeonCombatRoutes from "./dungeonCombat.routes";
import dungeonPageRoutes from "./dungeonPage.routes";
import worldEventRoutes from "./worldEvent.routes";
import {
  startWorldEventScheduler
} from "./services/worldEventSchedulerService";
import {
  deleteExpiredHavenReports
} from "./services/havenReportService";
import tutorialRoutes from "./tutorial.routes";
import playerCardRoutes from "./playerCard.routes";
import sanctuaryRespecRoutes from "./sanctuaryRespec.routes";

const app = express();
const server = createServer(app);

app.get("/api/test", (_req, res) => {
  res.json({ status: "API OK" });
});

const PORT = Number(process.env.PORT) || 3000;

// =======================
// MIDDLEWARE
// =======================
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
initializeSocketServer(
  server,
  sessionMiddleware,
);

// Caravan travel lock, enforced server-side.
app.use(async (req,res,next)=>{
  const pid=Number((req.session as any)?.playerId);
  if(!pid)return next();
  const path=req.path.toLowerCase();
  if (path.startsWith("/travel") || path.startsWith("/api/auth") ||
      path.startsWith("/auth") || path==="/logout" ||
      path==="/login.html" || path==="/api/test" ||
      /\\.(css|js|png|jpg|jpeg|webp|svg|ico|woff2?|gif|mp3|ogg)$/i.test(path)) return next();
  try {
    if(!(await isCaravanTraveling(pid)))return next();
    if(req.method==="GET" && (
      path==="/town" || path==="/" || path==="/me" ||
      path.startsWith("/character") || path.startsWith("/inventory") ||
      path.startsWith("/journal") || path.startsWith("/chat") ||
      path.startsWith("/statpanel") || path.startsWith("/api/player")
    ))return next();
    if(req.method==="GET" && !path.startsWith("/api") && !path.startsWith("/world")) return res.redirect("/town");
    return res.status(409).json({error:"caravan_in_transit",message:"Your caravan has not arrived yet."});
  }catch(e){console.error("caravan guard",e);return res.status(500).json({error:"caravan_check_failed"});}
});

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
    return res.redirect("/death");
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
app.use(worldRoutes);
app.use(townRoutes);
app.use("/travel",travelRoutes);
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

  return res.redirect("/town");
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
app.get("/death", async (req, res) => {

  const pid = (req.session as any).playerId;
  if (!pid) return res.redirect("/login.html");

  // Do NOT restore HP here
  // Only clear battle
  await db.query("DELETE FROM player_creatures WHERE player_id=?", [pid]);

  // Move player to church but KEEP HP=0
  await db.query(`
    UPDATE players
    SET location = 'Sanctuary of Light'
    WHERE id=?
  `, [pid]);

  res.sendFile(process.cwd() + "/public/death.html");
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
  startWorldEventScheduler();
  startHavenReportCleanup();
});