// Server-authoritative, per-player escort state. Quest configuration lives in quest_objectives.params_json.
import { db } from "../../db/index";
import { advanceQuestObjectives } from "./questService";

type EscortConfig = {
  startX: number;
  startY: number;
  destinationX: number;
  destinationY: number;
  npcName: string;
  leash: number;
  arrivalRadius: number;
  ambushes: Array<{x?:number;y?:number;creatureId:number;count:number}>;
};
const distance = (ax:number,ay:number,bx:number,by:number) => Math.abs(ax-bx)+Math.abs(ay-by);
function config(raw:any):EscortConfig|null {
  try {
    const p = typeof raw === "string" ? JSON.parse(raw) : raw;
    for(const key of ["startX","startY","destinationX","destinationY"]) if(!Number.isInteger(Number(p?.[key]))) return null;
    return { startX:Number(p.startX),startY:Number(p.startY),destinationX:Number(p.destinationX),destinationY:Number(p.destinationY),npcName:String(p.npcName||"Traveler").slice(0,80),leash:Math.max(1,Math.min(12,Number(p.leash)||3)),arrivalRadius: Math.max(0, Math.min(3, Number(p.arrivalRadius ?? 1))), ambushes: (Array.isArray(p.ambushes) ? p.ambushes : []).slice(0, 10).filter((a:any)=>Number.isInteger(Number(a.creatureId)) && Number(a.creatureId)>0).map((a:any)=>({x:Number.isInteger(Number(a.x))?Number(a.x):undefined,y:Number.isInteger(Number(a.y))?Number(a.y):undefined,creatureId:Number(a.creatureId),count:Math.max(1,Math.min(10,Number(a.count)||1))})) };
  } catch { return null; }
}
export async function escortOnMovement(playerId:number, fromX:number, fromY:number, x:number, y:number) {
  const [rows]:any = await db.query(`SELECT pq.id AS playerQuestId,o.id AS objectiveId,o.params_json,o.step_order
    FROM player_quests pq JOIN quest_objectives o ON o.quest_id=pq.quest_id
    JOIN player_quest_objectives pqo ON pqo.player_quest_id=pq.id AND pqo.objective_id=o.id
    WHERE pq.player_id=? AND pq.status='active' AND o.type='ESCORT' AND pqo.is_complete=0
    AND o.step_order=(SELECT MIN(o2.step_order) FROM quest_objectives o2
      JOIN player_quest_objectives pqo2 ON pqo2.objective_id=o2.id AND pqo2.player_quest_id=pq.id
      WHERE o2.quest_id=pq.quest_id AND o2.is_optional=0 AND pqo2.is_complete=0)
    ORDER BY pq.id,o.id`,[playerId]);
  let result:any=null;
  for(const row of rows){
    const c=config(row.params_json); if(!c) continue;
    const conn=await db.getConnection(); let completed=false; let combatEnemy:any=null;
    try {
      await conn.beginTransaction();
      const [existing]:any=await conn.query(`SELECT * FROM player_quest_escorts WHERE player_quest_id=? AND objective_id=? FOR UPDATE`,[row.playerQuestId,row.objectiveId]);
      let e=existing[0];
      if(!e){
        if(distance(x,y,c.startX,c.startY)>1){await conn.commit();continue;}
        await conn.query(`INSERT INTO player_quest_escorts(player_id,player_quest_id,objective_id,npc_name,map_x,map_y,status) VALUES (?,?,?,?,?,?,'active')`,[playerId,row.playerQuestId,row.objectiveId,c.npcName,c.startX,c.startY]);
        e={map_x:c.startX,map_y:c.startY,status:'active'};
      }
      if(e.status==='failed'){
        // Recover legacy failed escorts in place. Never erase progress or teleport the NPC.
        await conn.query(`UPDATE player_quest_escorts SET status='active' WHERE player_quest_id=? AND objective_id=?`,[row.playerQuestId,row.objectiveId]);
        e.status='active';
      }
      if(e.status!=='active'){await conn.commit();continue;}
      let ex=Number(e.map_x),ey=Number(e.map_y);
      if(distance(x,y,ex,ey)>c.leash){
        // Player outran scout: pause in place; do not fail/reset or lose ambush progress.
        result={status:'active',name:c.npcName,x:ex,y:ey,tooFar:true};
      } else {
        // Persist one row per configured ambush. Each row belongs to this player's escort.
        for (let i=0;i<c.ambushes.length;i++) {
          const a=c.ambushes[i];
          await conn.query(`INSERT IGNORE INTO player_escort_ambushes (player_id,player_quest_id,objective_id,ambush_index,creature_id,required_count,trigger_x,trigger_y) VALUES (?,?,?,?,?,?,?,?)`,[playerId,row.playerQuestId,row.objectiveId,i,a.creatureId,a.count,c.startX,c.startY]);
        }
        const [ambushRows]:any=await conn.query(`SELECT * FROM player_escort_ambushes WHERE player_quest_id=? AND objective_id=? ORDER BY ambush_index FOR UPDATE`,[row.playerQuestId,row.objectiveId]);
        const unresolved=ambushRows.find((a:any)=>Number(a.defeated_count)<Number(a.required_count));
        let waiting=false;
        if (unresolved) {
          // Once triggered, escort waits until all kills are credited.
          // Randomized, route-independent ambushes. Only roll while escort and player
          // are together, not while recovering a lost NPC or already in combat.
          // Persist triggered state so refreshes cannot reroll an active wave.
          const remaining=distance(x,y,c.destinationX,c.destinationY);
          const wavesLeft=ambushRows.filter((a:any)=>Number(a.defeated_count)<Number(a.required_count)).length;
          const nearDestination=remaining<=Math.max(10,wavesLeft*5);
          const randomTrigger=Math.random()<0.12;
          const [[currentEncounter]]:any=await conn.query(`SELECT id FROM player_creatures WHERE player_id=? LIMIT 1`,[playerId]);
          const triggered=Number(unresolved.triggered)===1 ||
            (!currentEncounter && distance(x,y,ex,ey)<=Math.min(c.leash,2) &&
             (nearDestination || randomTrigger));
          if(triggered) {
            waiting=true;
            if(!Number(unresolved.triggered)) await conn.query(`UPDATE player_escort_ambushes SET triggered=1 WHERE id=?`,[unresolved.id]);
            // Never replace an existing encounter; it may be normal/event combat.
            const [[existingEncounter]]:any=await conn.query(`SELECT id FROM player_creatures WHERE player_id=? LIMIT 1`,[playerId]);
            if (!existingEncounter) {
              const [[creature]]:any=await conn.query(`SELECT * FROM creatures WHERE id=? LIMIT 1`,[unresolved.creature_id]);
              if (!creature) throw new Error(`Escort ambush creature ${unresolved.creature_id} not found`);
              const hp=Math.max(1,Number(creature.maxhp)||1);
              const [insert]:any=await conn.query(`INSERT INTO player_creatures (player_id,creature_id,affix_id,hp,map_x,map_y) VALUES (?,?,NULL,?,?,?)`,[playerId,creature.id,hp,x,y]);
              await conn.query(`UPDATE player_escort_ambushes SET encounter_id=? WHERE id=?`,[insert.insertId,unresolved.id]);
              combatEnemy={id:Number(creature.id),creatureId:Number(creature.id),name:String(creature.name),baseName:String(creature.name),level:Number(creature.level),description:creature.description,hp,maxHP:hp,maxhp:hp,img:creature.image||creature.creatureimage||'/images/default_creature.png',attack:Number(creature.attack),defense:Number(creature.defense),agility:Number(creature.agility||0),crit:Number(creature.crit||0),affix:null,affixId:null,isEscortAmbush:true};
            }
          }
        }
        // Following is frozen during an active ambush. Never teleport the NPC.
        if (!waiting && distance(x,y,ex,ey)>0) {
          const candidates=[[ex+Math.sign(fromX-ex),ey],[ex,ey+Math.sign(fromY-ey)]];
          for (const [nx,ny] of candidates) {
            if(distance(nx,ny,ex,ey)!==1 || distance(nx,ny,fromX,fromY)>=distance(ex,ey,fromX,fromY)) continue;
            const [[tile]]:any=await conn.query(`SELECT terrain FROM world_map WHERE x=? AND y=? LIMIT 1`,[nx,ny]);
            if(tile && String(tile.terrain).toLowerCase()!=='water'){ex=nx;ey=ny;break;}
          }
        }
        const allAmbushesDone=ambushRows.every((a:any)=>Number(a.defeated_count)>=Number(a.required_count));
        completed=!waiting && allAmbushesDone && distance(ex,ey,c.destinationX,c.destinationY)<=c.arrivalRadius && distance(x,y,c.destinationX,c.destinationY)<=c.arrivalRadius;
        await conn.query(`UPDATE player_quest_escorts SET map_x=?,map_y=?,status=? WHERE player_quest_id=? AND objective_id=?`,[ex,ey,completed?'completed':'active',row.playerQuestId,row.objectiveId]);
        result={status:completed?'completed':'active',name:c.npcName,x:ex,y:ey,ambushActive:waiting,enemy:combatEnemy,
          ambushesRemaining:ambushRows.filter((a:any)=>Number(a.defeated_count)<Number(a.required_count)).length};
      }
      await conn.commit();
    } catch(err){await conn.rollback();throw err;} finally{conn.release();}
    if(completed){await advanceQuestObjectives(playerId,{type:'ESCORT_COMPLETED',objectiveId:Number(row.objectiveId)});}
  }
  return result;
}
export async function getActiveEscort(playerId:number){
  const [rows]:any=await db.query(`SELECT e.npc_name AS name,e.map_x AS x,e.map_y AS y,e.status
    FROM player_quest_escorts e JOIN player_quests pq ON pq.id=e.player_quest_id
    JOIN player_quest_objectives pqo ON pqo.player_quest_id=pq.id AND pqo.objective_id=e.objective_id
    WHERE e.player_id=? AND pq.status='active' AND pqo.is_complete=0 AND e.status IN ('active','failed') ORDER BY e.id DESC LIMIT 1`,[playerId]);
  const r=rows[0];return r?{name:r.name,x:Number(r.x),y:Number(r.y),status:r.status}:null;
}

// Called with the exact encounter primary key BEFORE killService deletes it.
export async function creditEscortAmbushKill(playerId:number, encounterId:number) {
  const [out]:any=await db.query(`UPDATE player_escort_ambushes SET defeated_count=LEAST(required_count,defeated_count+1),encounter_id=NULL WHERE player_id=? AND encounter_id=? AND triggered=1 AND defeated_count<required_count`,[playerId,encounterId]);
  return Number(out.affectedRows)>0;
}
