import { db } from "../../db/index";
import { applyQuestEventProgress, advanceQuestObjectives } from "./questService";

function cleanId(n: unknown) { const v=Number(n); if (!Number.isSafeInteger(v)||v<1) throw new Error("INVALID_ID"); return v; }
function sceneView(scene: any, node: any, choices: any[]) {
 return { sceneKey:scene.scene_key, title:scene.title, version:scene.version,
   node:{ key:node.node_key, speaker:node.speaker, body:node.body, imageUrl:node.image_url,
   ending:!!node.is_ending, choices:choices.map(c=>({id:c.id,text:c.choice_text})) } };
}
async function loadView(conn:any, scene:any, nodeKey:string) {
 const [[node]]:any=await conn.query("SELECT * FROM quest_scene_nodes WHERE scene_id=? AND node_key=? LIMIT 1",[scene.id,nodeKey]);
 if (!node) throw new Error("SCENE_NODE_MISSING");
 const [choices]:any=await conn.query("SELECT id,choice_text FROM quest_scene_choices WHERE node_id=? ORDER BY sort_order,id",[node.id]);
 return sceneView(scene,node,choices);
}
async function eligible(conn:any,pid:number,scene:any) {
 const [[pq]]:any=await conn.query("SELECT id,status,completed_at,claimed_at FROM player_quests WHERE player_id=? AND quest_id=? ORDER BY id DESC LIMIT 1",[pid,scene.quest_id]);
 if (!pq) return false;
 const kind=scene.trigger_kind;
 if (kind==='interaction') return false;
 if (kind==='active') return ['active','completed','claimed'].includes(pq.status);
 if (kind==='completed') return ['completed','claimed'].includes(pq.status) && !!pq.completed_at && new Date(pq.completed_at).getTime() >= new Date(scene.created_at).getTime();
 if (kind==='claimed') return pq.status==='claimed' && !!pq.claimed_at && new Date(pq.claimed_at).getTime() >= new Date(scene.created_at).getTime();
 if (kind==='objective_complete') {
   // Legacy objectives have no completion timestamp: the migration backfills them.
   // Never auto-offer objective scenes for quests already finished before this scene existed.
   if (['completed','claimed'].includes(pq.status) && pq.completed_at && new Date(pq.completed_at).getTime() < new Date(scene.created_at).getTime()) return false;
   const [[r]]:any=await conn.query(`SELECT pqo.is_complete FROM player_quest_objectives pqo JOIN quest_objectives o ON o.id=pqo.objective_id WHERE pqo.player_quest_id=? AND o.id=? LIMIT 1`,[pq.id,scene.trigger_value]);
   return !!r?.is_complete;
 }
 if (kind==='step_active' && pq.status==='active') {
   const [[r]]:any=await conn.query(`SELECT MIN(o.step_order) step FROM player_quest_objectives pqo JOIN quest_objectives o ON o.id=pqo.objective_id WHERE pqo.player_quest_id=? AND pqo.is_complete=0 AND COALESCE(o.is_optional,0)=0`,[pq.id]);
   return Number(r?.step)===Number(scene.trigger_value);
 }
 return false;
}
export async function nextScene(pidRaw:number) {
 const pid=cleanId(pidRaw), conn=await db.getConnection();
 try {
  const [active]:any=await conn.query(`SELECT s.*,ps.current_node_key FROM player_quest_scenes ps JOIN quest_scenes s ON s.id=ps.scene_id WHERE ps.player_id=? AND ps.status='active' ORDER BY ps.started_at,ps.id LIMIT 1`,[pid]);
  if (active.length) {
   const s=active[0];
   // Retire stale scenes opened for a quest completed before the scene was installed.
   const [[pq]]:any=await conn.query('SELECT status,completed_at FROM player_quests WHERE player_id=? AND quest_id=? ORDER BY id DESC LIMIT 1',[pid,s.quest_id]);
   const legacy=!!pq && ['completed','claimed'].includes(pq.status) && !!pq.completed_at && new Date(pq.completed_at).getTime()<new Date(s.created_at).getTime();
   if (legacy) {
     await conn.query("UPDATE player_quest_scenes SET status='completed',completed_at=NOW() WHERE player_id=? AND scene_id=? AND status='active'",[pid,s.id]);
   } else return loadView(conn,s,s.current_node_key);
  }
  const [candidates]:any=await conn.query(`SELECT s.* FROM quest_scenes s LEFT JOIN player_quest_scenes ps ON ps.scene_id=s.id AND ps.player_id=? WHERE s.is_active=1 AND s.trigger_kind<>'interaction' AND ps.id IS NULL ORDER BY s.priority DESC,s.id LIMIT 60`,[pid]);
  for (const s of candidates) {
   if (!(await eligible(conn,pid,s))) continue;
   await conn.query(`INSERT IGNORE INTO player_quest_scenes (player_id,scene_id,scene_version,current_node_key) VALUES (?,?,?,'start')`,[pid,s.id,s.version]);
   return loadView(conn,s,'start');
  }
  return null;
 } finally {conn.release();}
}
export async function startInteractionScene(pidRaw:number, worldObjectIdRaw:number) {
 const pid=cleanId(pidRaw),worldObjectId=cleanId(worldObjectIdRaw),conn=await db.getConnection();
 try {
  const [candidates]:any=await conn.query(`SELECT s.*,ps.status,ps.current_node_key
   FROM quest_scenes s
   JOIN player_quests pq ON pq.quest_id=s.quest_id AND pq.player_id=? AND pq.status='active'
   JOIN player_quest_objectives pqo ON pqo.player_quest_id=pq.id AND pqo.is_complete=0
   JOIN quest_objectives o ON o.id=pqo.objective_id AND o.type='INTERACT' AND o.target_world_object_id=?
   LEFT JOIN player_quest_scenes ps ON ps.scene_id=s.id AND ps.player_id=?
   WHERE s.is_active=1 AND s.trigger_kind='interaction' AND s.trigger_value=?
     AND (ps.id IS NULL OR ps.status='active')
     AND o.step_order=(SELECT MIN(o2.step_order) FROM player_quest_objectives pqo2
       JOIN quest_objectives o2 ON o2.id=pqo2.objective_id
       WHERE pqo2.player_quest_id=pq.id AND pqo2.is_complete=0 AND COALESCE(o2.is_optional,0)=0)
   ORDER BY s.priority DESC,s.id LIMIT 1`,[pid,worldObjectId,pid,worldObjectId]);
  const s=candidates[0];if(!s)return null;
  await conn.query(`INSERT IGNORE INTO player_quest_scenes(player_id,scene_id,scene_version,current_node_key) VALUES(?,?,?,'start')`,[pid,s.id,s.version]);
  return loadView(conn,s,s.current_node_key||'start');
 } finally {conn.release();}
}
export async function chooseScene(pidRaw:number,sceneKey:string,choiceIdRaw:number) {
 const pid=cleanId(pidRaw),choiceId=cleanId(choiceIdRaw),conn=await db.getConnection();
 let eventQueued=false;
 let finishedInteraction=false;
 try {
  await conn.beginTransaction();
  const [[row]]:any=await conn.query(`SELECT s.*,ps.current_node_key,ps.status,ps.scene_version FROM player_quest_scenes ps JOIN quest_scenes s ON s.id=ps.scene_id WHERE ps.player_id=? AND s.scene_key=? FOR UPDATE`,[pid,sceneKey]);
  if (!row || row.status!=='active') throw new Error('SCENE_NOT_ACTIVE');
  if (Number(row.scene_version)!==Number(row.version)) throw new Error('SCENE_VERSION_CHANGED');
  const [[choice]]:any=await conn.query(`SELECT c.*,n.is_ending FROM quest_scene_choices c JOIN quest_scene_nodes n ON n.id=c.node_id WHERE n.scene_id=? AND n.node_key=? AND c.id=? LIMIT 1`,[row.id,row.current_node_key,choiceId]);
  if (!choice) throw new Error('INVALID_CHOICE');
  if (choice.flag_key) await conn.query(`INSERT INTO player_story_flags(player_id,flag_key,flag_value) VALUES(?,?,?) ON DUPLICATE KEY UPDATE flag_value=VALUES(flag_value)`,[pid,choice.flag_key,String(choice.flag_value??'1')]);
  if (choice.quest_event_key) {
   await conn.query(`INSERT IGNORE INTO quest_scene_event_outbox(player_id,scene_id,choice_id,event_key) VALUES(?,?,?,?)`,[pid,row.id,choiceId,choice.quest_event_key]);
   eventQueued=true;
  }
  if (choice.next_node_key) {
   const [[next]]:any=await conn.query(`SELECT id FROM quest_scene_nodes WHERE scene_id=? AND node_key=?`,[row.id,choice.next_node_key]);
   if (!next) throw new Error('NEXT_NODE_MISSING');
   await conn.query(`UPDATE player_quest_scenes SET current_node_key=? WHERE player_id=? AND scene_id=?`,[choice.next_node_key,pid,row.id]);
  } else {
   if (row.trigger_kind === 'interaction') {
    finishedInteraction=true;
    await conn.query(`INSERT IGNORE INTO quest_scene_event_outbox(player_id,scene_id,choice_id,event_key,world_object_id) VALUES(?,?,?,?,?)`,[pid,row.id,choiceId,'__world_interaction__',Number(row.trigger_value)]);
    eventQueued=true;
   }
   await conn.query(`UPDATE player_quest_scenes SET status='completed',completed_at=NOW() WHERE player_id=? AND scene_id=?`,[pid,row.id]);
  }
  await conn.commit();
 } catch(e) {await conn.rollback();throw e;} finally {conn.release();}
 // Return the actual quest progress so the UI can refresh immediately.
 // A failed dispatch remains in the outbox and is retried by /next.
 const progress = eventQueued ? await deliverSceneEvents(pid) : [];
 const questProgressed = progress.some((p:any) => p.eventKey === '__world_interaction__' &&
   p.updatedObjectives.length > 0);
 return {scene: await nextScene(pid), questProgressed, interactionFinished: finishedInteraction,
   progress: progress.flatMap((p:any) => p.updatedObjectives)};
}
// At-least-once dispatch. Use only quest EVENT objectives that require one completion.
// Existing quest progress is capped by required_count; a second delivery after a crash
// may otherwise count twice for objectives requiring >1.
export async function deliverSceneEvents(pidRaw:number) {
 const pid=cleanId(pidRaw);
 const [pending]:any=await db.query(`SELECT id,event_key,world_object_id FROM quest_scene_event_outbox WHERE player_id=? AND delivered_at IS NULL ORDER BY id LIMIT 20`,[pid]);
 const deliveries: Array<{eventKey:string;updatedObjectives:any[]}> = [];
 for (const p of pending) {
  let result:any;
  if (p.event_key === '__world_interaction__') {
   const [[obj]]:any=await db.query(`SELECT region_name FROM world_objects WHERE id=?`,[p.world_object_id]);
   if (!obj) throw new Error('STORY_OBJECT_MISSING');
   result = await advanceQuestObjectives(pid,{type:'WORLD_OBJECT_INTERACTED',worldObjectId:Number(p.world_object_id),regionName:obj.region_name??null});
  } else {
   result = await applyQuestEventProgress(pid,String(p.event_key));
  }
  await db.query(`UPDATE quest_scene_event_outbox SET delivered_at=NOW() WHERE id=? AND delivered_at IS NULL`,[p.id]);
  deliveries.push({eventKey:String(p.event_key),updatedObjectives:result?.updatedObjectives||[]});
 }
 return deliveries;
}
export async function storyFlags(pidRaw:number) {
 const [rows]:any=await db.query(`SELECT flag_key,flag_value FROM player_story_flags WHERE player_id=? ORDER BY flag_key`,[cleanId(pidRaw)]);
 return rows;
}
