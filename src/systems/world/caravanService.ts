import { db } from "../../db/index";

// Record a town only after server-side confirmation of a town tile.
export async function discoverTown(playerId: number, x: number, y: number, connection: any = db) {
  await connection.query(`
    INSERT IGNORE INTO player_discovered_towns (player_id, town_id)
    SELECT ?, l.id FROM locations l
    JOIN world_map w ON w.x=l.map_x AND w.y=l.map_y AND w.terrain='town'
    WHERE l.map_x=? AND l.map_y=? LIMIT 1
  `,[playerId,x,y]);
}

export async function settleCaravan(playerId: number) {
  const c=await db.getConnection();
  try {
    await c.beginTransaction();
    const [[trip]]:any=await c.query(
      `SELECT * FROM player_caravan_travel WHERE player_id=? FOR UPDATE`,[playerId]);
    if (!trip || trip.status!=='traveling') { await c.commit(); return null; }
    const [[clock]]:any=await c.query(`SELECT (arrives_at <= NOW(3)) AS due FROM player_caravan_travel WHERE player_id=?`,[playerId]);
    if (!Number(clock.due)) { await c.commit(); return trip; }
    const [[dest]]:any=await c.query(`
      SELECT l.* FROM locations l JOIN world_map w ON w.x=l.map_x AND w.y=l.map_y
      WHERE l.id=? AND w.terrain='town' LIMIT 1`,[trip.destination_town_id]);
    if (!dest) throw new Error("Caravan destination no longer exists");
    await c.query(`UPDATE players SET map_x=?,map_y=?,location=? WHERE id=?`,
      [dest.map_x,dest.map_y,dest.name,playerId]);
    await discoverTown(playerId,Number(dest.map_x),Number(dest.map_y),c);
    await c.query(`UPDATE player_caravan_travel SET status='arrived' WHERE player_id=?`,[playerId]);
    await c.commit();
    return {...trip,status:'arrived'};
  } catch(e) { await c.rollback(); throw e; }
  finally { c.release(); }
}
export async function isCaravanTraveling(playerId:number) {
  await settleCaravan(playerId);
  const [[row]]:any=await db.query(
    `SELECT 1 AS active FROM player_caravan_travel WHERE player_id=? AND status='traveling'`,[playerId]);
  return !!row;
}
