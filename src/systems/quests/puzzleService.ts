import { db } from "../../db/index";
import { advanceQuestObjectives } from "./questService";

type PuzzleConfig = { symbols: string[]; solution: string[]; clue?: string; resetOnMistake?: boolean };
function parse(raw: any): PuzzleConfig { return typeof raw === "string" ? JSON.parse(raw) : raw; }
async function context(playerId: number, puzzleId: number) {
  const [[row]]: any = await db.query(`SELECT p.id,p.name,p.puzzle_type,p.config_json,p.world_object_id,
    w.x,w.y,w.interaction_radius,w.is_active AS object_active, pl.map_x,pl.map_y
    FROM puzzles p JOIN world_objects w ON w.id=p.world_object_id
    JOIN players pl ON pl.id=? WHERE p.id=? AND p.is_active=1 LIMIT 1`,[playerId,puzzleId]);
  if (!row || !Number(row.object_active)) throw new Error("PUZZLE_NOT_FOUND");
  const distance = Math.max(Math.abs(Number(row.x)-Number(row.map_x)),Math.abs(Number(row.y)-Number(row.map_y)));
  if (distance > Math.max(0,Number(row.interaction_radius))) throw new Error("TOO_FAR_AWAY");
  const [[objective]]: any = await db.query(`SELECT qo.id FROM quest_objectives qo
    JOIN player_quest_objectives pqo ON pqo.objective_id=qo.id
    JOIN player_quests pq ON pq.id=pqo.player_quest_id
    WHERE pq.player_id=? AND pq.status='active' AND pqo.is_complete=0
      AND qo.type='PUZZLE' AND qo.target_world_object_id=?
      AND CAST(JSON_UNQUOTE(JSON_EXTRACT(qo.params_json,'$.puzzleId')) AS UNSIGNED)=?
      AND qo.step_order=(SELECT MIN(q2.step_order) FROM player_quest_objectives p2
        JOIN quest_objectives q2 ON q2.id=p2.objective_id
        WHERE p2.player_quest_id=pq.id AND p2.is_complete=0 AND q2.is_optional=0)
    LIMIT 1`,[playerId,row.world_object_id,puzzleId]);
  const [[solved]]: any = await db.query("SELECT is_solved,progress_json,attempts FROM player_puzzle_progress WHERE player_id=? AND puzzle_id=?",[playerId,puzzleId]);
  if (!objective && !Number(solved?.is_solved)) throw new Error("QUEST_STEP_LOCKED");
  const config=parse(row.config_json);
  if (row.puzzle_type !== 'sequence' || !Array.isArray(config.symbols) || !Array.isArray(config.solution) || config.solution.length===0 || !config.solution.every(x=>config.symbols.includes(x))) throw new Error("INVALID_PUZZLE_CONFIG");
  return {row,config,solved,objective};
}
export async function getPuzzle(playerId:number,puzzleId:number) {
  const {row,config,solved}=await context(playerId,puzzleId);
  return {id:puzzleId,name:row.name,type:row.puzzle_type,symbols:config.symbols,clue:config.clue||'',progress:Array.isArray(solved?.progress_json) ? solved.progress_json : (typeof solved?.progress_json==='string'?JSON.parse(solved.progress_json):[]),solved:!!Number(solved?.is_solved),attempts:Number(solved?.attempts||0)};
}
export async function submitPuzzleAction(playerId:number,puzzleId:number,symbol:string) {
  const {row,config}=await context(playerId,puzzleId);
  if (typeof symbol !== 'string' || symbol.length>80 || !config.symbols.includes(symbol)) throw new Error("INVALID_ACTION");
  const conn=await db.getConnection(); let solved=false; let progress:string[]=[]; let attempts=0;
  try {
    await conn.beginTransaction();
    await conn.query(`INSERT INTO player_puzzle_progress(player_id,puzzle_id,progress_json,is_solved,attempts)
      VALUES(?,?,JSON_ARRAY(),0,0) ON DUPLICATE KEY UPDATE player_id=player_id`,[playerId,puzzleId]);
    const [[state]]:any=await conn.query("SELECT * FROM player_puzzle_progress WHERE player_id=? AND puzzle_id=? FOR UPDATE",[playerId,puzzleId]);
    progress=typeof state.progress_json==='string'?JSON.parse(state.progress_json):(state.progress_json||[]);
    attempts=Number(state.attempts||0); solved=!!Number(state.is_solved);
    if (!solved) {
      if (symbol === config.solution[progress.length]) progress=[...progress,symbol];
      else {attempts++;if(config.resetOnMistake!==false) progress=[];}
      solved=progress.length===config.solution.length;
      await conn.query("UPDATE player_puzzle_progress SET progress_json=?,attempts=?,is_solved=?,solved_at=IF(?,NOW(),NULL) WHERE player_id=? AND puzzle_id=?",[JSON.stringify(progress),attempts,solved?1:0,solved?1:0,playerId,puzzleId]);
    }
    await conn.commit();
  } catch(e) {await conn.rollback();throw e;} finally {conn.release();}
  // Quest service owns step ordering and completion. A repeat call is safe because completed objectives are ignored.
  const quest=solved?await advanceQuestObjectives(playerId,{type:'PUZZLE_SOLVED',puzzleId,worldObjectId:Number(row.world_object_id)}):null;
  return {solved,progress,attempts,quest};
}
