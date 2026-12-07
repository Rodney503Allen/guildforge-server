import express from "express";
import { db } from "../db/index";
import { discoverTown, settleCaravan } from "../systems/world/caravanService";
const router=express.Router();
router.get("/",(_req,res)=>res.redirect("/town?caravan=1"));
const id=(req:any)=>Number(req.session?.playerId)||0;
// BFS along cardinally adjacent ROAD and TOWN tiles only.
// A disconnected route is unavailable; never substitute straight-line distance.
type Point={map_x:number;map_y:number};
const key=(x:number,y:number)=>`${x},${y}`;
async function roadNetwork(connection:any){
 const [rows]:any=await connection.query(`SELECT x,y,terrain FROM world_map WHERE LOWER(terrain) IN ('road','town')`);
 return new Set<string>(rows.map((r:any)=>key(Number(r.x),Number(r.y))));
}
function roadDistance(tiles:Set<string>,a:Point,b:Point):number|null{
 const sx=Number(a.map_x),sy=Number(a.map_y),tx=Number(b.map_x),ty=Number(b.map_y);
 if(!tiles.has(key(sx,sy))||!tiles.has(key(tx,ty)))return null;
 const seen=new Set([key(sx,sy)]),queue:[number,number,number][]=[[sx,sy,0]];
 for(let i=0;i<queue.length;i++){
  const [x,y,d]=queue[i];if(x===tx&&y===ty)return d;
  for(const [nx,ny] of [[x+1,y],[x-1,y],[x,y+1],[x,y-1]]){
   const k=key(nx,ny);if(tiles.has(k)&&!seen.has(k)){seen.add(k);queue.push([nx,ny,d+1]);}
  }
 }
 return null;
}

async function longestRouteDistance(
  connection: any,
  tiles: Set<string>
): Promise<number> {
  const [routes]: any = await connection.query(`
    SELECT
      a.map_x AS ax,
      a.map_y AS ay,
      b.map_x AS bx,
      b.map_y AS destination_y
    FROM caravan_routes cr
    JOIN locations a
      ON a.id = cr.origin_town_id
    JOIN locations b
      ON b.id = cr.destination_town_id
    WHERE cr.enabled = 1
      AND a.id <> b.id
  `);

  let max = 1;

  for (const r of routes) {
    const d = roadDistance(
      tiles,
      { map_x: r.ax, map_y: r.ay },
      { map_x: r.bx, map_y: r.destination_y }
    );

    if (d !== null) {
      max = Math.max(max, d);
    }
  }

  return max;
}

const quote=(d:number,maxD:number)=>({
 fare:Math.max(10,Math.ceil(10+d*1.5)),
 seconds:Math.min(60,Math.max(8,Math.round(8+52*d/Math.max(1,maxD))))
});
const jsonTrip=(t:any)=>t?{status:t.status,originTownId:t.origin_town_id,destinationTownId:t.destination_town_id,fare:t.fare,departedAt:new Date(t.departed_at).toISOString(),arrivesAt:new Date(t.arrives_at).toISOString()}:null;

router.get("/status",async(req,res)=>{
 const pid=id(req);if(!pid)return res.status(401).json({error:"not_logged_in"});
 try {
  await settleCaravan(pid);
  const [[t]]:any=await db.query(`SELECT * FROM player_caravan_travel WHERE player_id=?`,[pid]);
  return res.json({trip:jsonTrip(t)});
 }catch(e){console.error("caravan status",e);return res.status(500).json({error:"server_error"});}
});

router.get("/destinations",async(req,res)=>{
 const pid=id(req);if(!pid)return res.status(401).json({error:"not_logged_in"});
 try {
  await settleCaravan(pid);
  const [[p]]:any=await db.query(`SELECT map_x,map_y,gold FROM players WHERE id=?`,[pid]);
  if(!p)return res.status(404).json({error:"player_not_found"});
  const [[origin]]:any=await db.query(`SELECT l.* FROM locations l JOIN world_map w ON w.x=l.map_x AND w.y=l.map_y AND w.terrain='town' WHERE l.map_x=? AND l.map_y=? LIMIT 1`,[p.map_x,p.map_y]);
  if(!origin)return res.status(403).json({error:"not_in_town"});
  await discoverTown(pid,Number(p.map_x),Number(p.map_y));
  const [rows]:any=await db.query(`
   SELECT l.id,l.name,l.map_x,l.map_y,
    (dt.player_id IS NOT NULL) AS discovered
   FROM caravan_routes cr JOIN locations l ON l.id=cr.destination_town_id
   JOIN world_map w ON w.x=l.map_x AND w.y=l.map_y AND w.terrain='town'
   LEFT JOIN player_discovered_towns dt ON dt.player_id=? AND dt.town_id=l.id
   WHERE cr.origin_town_id=? AND cr.enabled=1 ORDER BY l.name`,[pid,origin.id]);
  const tiles=await roadNetwork(db);
  const maxD=await longestRouteDistance(db,tiles);
  const [[active]]:any=await db.query(`SELECT 1 AS active FROM player_caravan_travel WHERE player_id=? AND status='traveling'`,[pid]);
  return res.json({origin:{id:origin.id,name:origin.name},gold:p.gold,traveling:!!active,
   destinations:rows.map((r:any)=>{const d=roadDistance(tiles,origin,r);return {...r,discovered:!!r.discovered && d!==null,roadConnected:d!==null,roadTiles:d,...(d===null?{fare:null,seconds:null}:quote(d,maxD))};})});
 }catch(e){console.error("caravan destinations",e);return res.status(500).json({error:"server_error"});}
});

router.post("/depart",async(req,res)=>{
 const pid=id(req),destinationId=Number(req.body?.destinationTownId);
 if(!pid)return res.status(401).json({error:"not_logged_in"});
 if(!Number.isSafeInteger(destinationId)||destinationId<1)return res.status(400).json({error:"invalid_destination"});
 const c=await db.getConnection();
 try {
  await c.beginTransaction();
  const [[p]]:any=await c.query(`SELECT id,map_x,map_y,gold,hpoints FROM players WHERE id=? FOR UPDATE`,[pid]);
  if(!p) {await c.rollback();return res.status(404).json({error:"player_not_found"});}
  if(Number(p.hpoints)<=0){await c.rollback();return res.status(403).json({error:"dead"});}
  const [[existing]]:any=await c.query(`SELECT status FROM player_caravan_travel WHERE player_id=? FOR UPDATE`,[pid]);
  if(existing?.status==='traveling'){await c.rollback();return res.status(409).json({error:"already_traveling"});}
  const [[origin]]:any=await c.query(`SELECT l.* FROM locations l JOIN world_map w ON w.x=l.map_x AND w.y=l.map_y AND w.terrain='town' WHERE l.map_x=? AND l.map_y=? LIMIT 1`,[p.map_x,p.map_y]);
  if(!origin){await c.rollback();return res.status(403).json({error:"not_in_town"});}
  const [[dest]]:any=await c.query(`
   SELECT l.* FROM caravan_routes cr JOIN locations l ON l.id=cr.destination_town_id
   JOIN world_map w ON w.x=l.map_x AND w.y=l.map_y AND w.terrain='town'
   JOIN player_discovered_towns dt ON dt.town_id=l.id AND dt.player_id=?
   WHERE cr.origin_town_id=? AND cr.destination_town_id=? AND cr.enabled=1 LIMIT 1`,
   [pid,origin.id,destinationId]);
  if(!dest){await c.rollback();return res.status(403).json({error:"route_locked"});}
  const tiles=await roadNetwork(c);
  const d=roadDistance(tiles,origin,dest);
  if(d===null){await c.rollback();return res.status(403).json({error:"road_not_connected"});}
  const maxD=await longestRouteDistance(c,tiles);
  const q=quote(d,maxD);
  const [charged]:any=await c.query(`UPDATE players SET gold=gold-? WHERE id=? AND gold>=?`,[q.fare,pid,q.fare]);
  if(charged.affectedRows!==1){await c.rollback();return res.status(400).json({error:"insufficient_gold"});}
  await c.query(`
   INSERT INTO player_caravan_travel
   (player_id,origin_town_id,destination_town_id,fare,departed_at,arrives_at,status)
   VALUES (?,?,?,?,NOW(3),DATE_ADD(NOW(3),INTERVAL ? SECOND),'traveling')
   ON DUPLICATE KEY UPDATE origin_town_id=VALUES(origin_town_id),
    destination_town_id=VALUES(destination_town_id),fare=VALUES(fare),
    departed_at=VALUES(departed_at),arrives_at=VALUES(arrives_at),status='traveling'
  `,[pid,origin.id,dest.id,q.fare,q.seconds]);
  await c.commit();
  const [[trip]]:any=await db.query(`SELECT * FROM player_caravan_travel WHERE player_id=?`,[pid]);
  return res.json({ok:true,trip:jsonTrip(trip)});
 }catch(e){await c.rollback();console.error("caravan depart",e);return res.status(500).json({error:"server_error"});}
 finally{c.release();}
});
export default router;
