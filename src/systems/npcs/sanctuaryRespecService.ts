import {db} from "../../db/index";
type Kind = "stat" | "skill";
const STATS = ["attack", "defense", "agility", "vitality", "intellect"] as const;
const BASE_COST = 2500;
const costFor = (count: number) => Math.ceil(BASE_COST * Math.pow(1.2, count));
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
export async function resetSanctuary(pid:number,kind:Kind,check:()=>void=()=>{}) {
 if(kind!=="stat"&&kind!=="skill")throw Error("Invalid respec type");
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[player]]: any = await conn.query(
      `SELECT p.*, c.attack AS base_attack, c.defense AS base_defense,
       c.agility AS base_agility, c.vitality AS base_vitality, c.intellect AS base_intellect
       FROM players p JOIN classes c ON c.id=p.class_id WHERE p.id=? FOR UPDATE`, [pid]);
    if (!player) throw new Error("PLAYER_NOT_FOUND");
    const [[standing]]: any = await conn.query(
      "SELECT divinity FROM sanctuary_reputation WHERE player_id=?", [pid]);
    const [[disciple]]: any = await conn.query(
      "SELECT min_divinity FROM sanctuary_ranks WHERE rank_level=3");
    if (Number(standing?.divinity || 0) < Number(disciple?.min_divinity ?? Infinity))
      throw new Error("DISCIPLE_REQUIRED");
    if (Number(player.hpoints) <= 0) throw new Error("CANNOT_RESPEC_DEAD");
    const row = await getRow(conn, pid);
    const freeKey = kind === "stat" ? "free_stat_used" : "free_skill_used";
    const countKey = kind === "stat" ? "paid_stat_count" : "paid_skill_count";
    const isFree = !Number(row[freeKey]);
    const price = isFree ? 0 : costFor(Number(row[countKey]));
    if (Number(player.gold) < price) throw new Error("INSUFFICIENT_GOLD");

    let refunded = 0;
    if (kind === "stat") {
      const earned = Math.max(0, (Number(player.level)-1)*5);
      const unspent = Number(player.stat_points);
      refunded = earned - unspent;
      if (refunded < 0) throw new Error("INVALID_STAT_BALANCE");
      const allocated = STATS.reduce((sum, s) => sum + Number(player[s]) - Number(player["base_"+s]), 0);
      // Fail closed if permanent stat bonuses or historical allocations make a safe reset impossible.
      if (allocated !== refunded || STATS.some(s => Number(player[s]) < Number(player["base_"+s])))
        throw new Error("STAT_ALLOCATION_MISMATCH");
      if (refunded === 0) throw new Error("NOTHING_TO_RESET");
      await conn.query(
        `UPDATE players SET attack=?, defense=?, agility=?, vitality=?, intellect=?,
         stat_points=?, gold=gold-? WHERE id=?`,
        [...STATS.map(s => Number(player["base_"+s])), earned, price, pid]);
    } else {
      refunded = await skillSpend(conn, pid);
      if (refunded <= 0) throw new Error("NOTHING_TO_RESET");
      // Refund actual expenditures so earned bonus points are preserved.
      await conn.query("DELETE FROM player_equipped_spells WHERE player_id=?", [pid]);
      await conn.query("DELETE FROM player_spell_talents WHERE player_id=?", [pid]);
      await conn.query("DELETE FROM player_spells WHERE player_id=?", [pid]);
      await conn.query("UPDATE players SET skill_points=skill_points+?, gold=gold-? WHERE id=?",
        [refunded, price, pid]);
    }
    await conn.query(
      `UPDATE sanctuary_respecs SET ${freeKey}=1, ${countKey}=${countKey}+? WHERE player_id=?`,
      [isFree ? 0 : 1, pid]);
    check();
    await conn.commit();
    return {success:true,kind,refunded,paid:price};
  } catch (err) {
    await conn.rollback();
    const code = err instanceof Error ? err.message : "RESET_FAILED";
    const errors: Record<string,string> = {
      PLAYER_NOT_FOUND:"Character not found.",
      DISCIPLE_REQUIRED:"Disciple rank is required.",
      CANNOT_RESPEC_DEAD:"You cannot respecialize while dead.",
      INSUFFICIENT_GOLD:"Not enough gold.",
      INVALID_STAT_BALANCE:"Attribute points are inconsistent with character level.",
      STAT_ALLOCATION_MISMATCH:"Your attributes include untracked bonuses or older allocations. Reset blocked to protect your stats.",
      NOTHING_TO_RESET:"You have no allocated points to reset.",
      INVALID_SPELL_RANK:"Invalid spell rank data.",
      MISSING_RANK_DEFINITION:"Missing spell rank cost data."
    };
    if (!errors[code]) console.error("[sanctuary respec]",err);
    throw new Error(errors[code] || "Respec failed.");
  } finally { conn.release(); }
}
