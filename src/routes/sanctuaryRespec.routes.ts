import { Router } from "express";
import { db } from "../db/index";
import { getFavorStatus } from "../systems/npcs/sanctuaryFavorService";
import { randomBytes, timingSafeEqual } from "crypto";

import {resetSanctuary} from "../systems/npcs/sanctuaryRespecService";
const router = Router();
type Kind = "stat" | "skill";
const STATS = ["attack", "defense", "agility", "vitality", "intellect"] as const;
const BASE_COST = 2500;
const costFor = (count: number) => Math.ceil(BASE_COST * Math.pow(1.2, count));
function token(req: any) {
  if (!req.session.sanctuaryRespecCsrf) req.session.sanctuaryRespecCsrf = randomBytes(24).toString("hex");
  return req.session.sanctuaryRespecCsrf as string;
}
function validToken(req: any) {
  const a = Buffer.from(token(req));
  const b = Buffer.from(String(req.body?.csrf || ""));
  return a.length === b.length && timingSafeEqual(a, b);
}
function escapeHtml(s: unknown) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"} as any)[c]);
}
async function getRow(conn: any, pid: number) {
  await conn.query("INSERT IGNORE INTO sanctuary_respecs (player_id) VALUES (?)", [pid]);
  const [[row]]: any = await conn.query("SELECT * FROM sanctuary_respecs WHERE player_id=? FOR UPDATE", [pid]);
  return row;
}
async function skillSpend(conn: any, pid: number) {
  const [known]: any = await conn.query(
    `SELECT ps.spell_id, ps.skill_level, s.skill_point_cost AS initial_cost
       FROM player_spells ps JOIN spells s ON s.id=ps.spell_id WHERE ps.player_id=?`, [pid]);
  let spent = 0;
  for (const spell of known) {
    const rank = Number(spell.skill_level);
    if (!Number.isInteger(rank) || rank < 1 || rank > 3) throw new Error("INVALID_SPELL_RANK");
    const [ranks]: any = await conn.query(
      "SELECT spell_rank, skill_point_cost FROM spell_ranks WHERE spell_id=? AND spell_rank<=? ORDER BY spell_rank",
      [spell.spell_id, rank]);
    for (let i = 1; i <= rank; i++) {
      const definition = ranks.find((r: any) => Number(r.spell_rank) === i);
      if (!definition && i > 1) throw new Error("MISSING_RANK_DEFINITION");
      spent += Number(definition?.skill_point_cost ?? spell.initial_cost ?? 1);
    }
  }
  const [[talents]]: any = await conn.query(
    `SELECT COALESCE(SUM(st.skill_point_cost),0) AS spent
       FROM player_spell_talents pst JOIN spell_talents st ON st.id=pst.talent_id
       WHERE pst.player_id=?`, [pid]);
  return spent + Number(talents.spent || 0);
}
router.get("/respec", async (req: any, res) => {
  const pid = Number(req.session?.playerId);
  if (!pid) return res.status(401).json({error:"NOT_LOGGED_IN"});
  try {
    const status = await getFavorStatus(pid);
    const [[row]]: any = await db.query("SELECT * FROM sanctuary_respecs WHERE player_id=?", [pid]);
    const [[player]]: any = await db.query("SELECT gold, level, stat_points, skill_points FROM players WHERE id=?", [pid]);
    const unlocked = Number(status.rank.rank_level) >= 3;
    const statFree = !Number(row?.free_stat_used || 0);
    const skillFree = !Number(row?.free_skill_used || 0);
    return res.json({
      unlocked, rank: status.rank.name, gold: Number(player.gold),
      csrf: token(req),
      stat: {free: statFree, cost: statFree ? 0 : costFor(Number(row?.paid_stat_count || 0)), paidCount: Number(row?.paid_stat_count || 0)},
      skill: {free: skillFree, cost: skillFree ? 0 : costFor(Number(row?.paid_skill_count || 0)), paidCount: Number(row?.paid_skill_count || 0)}
    });
  } catch (err) { console.error("[respec status]",err); return res.status(500).json({error:"Unable to load respecs."}); }
});
router.post("/respec", async (req: any, res) => {
  const pid = Number(req.session?.playerId);
  if (!pid) return res.status(401).json({error:"NOT_LOGGED_IN"});
  if (!validToken(req)) return res.status(403).json({error:"Invalid session token. Refresh the Sanctuary."});
  const kind = req.body?.kind as Kind;
  if (kind !== "stat" && kind !== "skill") return res.status(400).json({error:"Invalid respec type."});
  try { return res.json(await resetSanctuary(pid,kind)); } catch(e:any) { return res.status(400).json({error:e.message}); }
});
export default router;
