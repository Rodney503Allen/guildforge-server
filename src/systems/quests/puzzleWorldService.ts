import { db } from '../../db/index';
import { advanceQuestObjectives } from './questService';
import { addItemWithConn, MaterialQuality } from '../inventory/inventoryService';

type Json = Record<string, any>;
const parse = (value:any):Json => typeof value === 'string' ? JSON.parse(value) : (value || {});
const arr = (value:any):string[] => Array.isArray(value) ? value.map(String) : [];

/**
 * Called after the normal world-object existence and range checks.
 * Returns null for objects that are not puzzle nodes (legacy route handles those).
 * Each node represents one world object; all progress is per player.
 */
export async function interactWithPuzzleNode(playerId:number, worldObjectId:number, inspectOnly = false):Promise<any|null> {
  const conn = await db.getConnection();
  let result:any = null;
  let completion:{puzzleId:number, worldObjectId:number}|null = null;
  try {
    await conn.beginTransaction();
    const [nodes]:any = await conn.query(`
      SELECT n.*,p.name AS puzzle_name,p.config_json,p.world_object_id AS anchor_id
      FROM puzzle_nodes n JOIN puzzles p ON p.id=n.puzzle_id AND p.is_active=1
      WHERE n.world_object_id=? ORDER BY n.id`,[worldObjectId]);
    if (!nodes.length) { await conn.commit(); return null; }
    for (const node of nodes) {
      const config = parse(node.config_json);
      // Default: quest-gated, matching v1. Explicit questRequired:false allows optional world puzzles.
      if (config.questRequired !== false) {
        const [[objective]]:any = await conn.query(`
          SELECT qo.id FROM quest_objectives qo
          JOIN player_quest_objectives pqo ON pqo.objective_id=qo.id
          JOIN player_quests pq ON pq.id=pqo.player_quest_id
          WHERE pq.player_id=? AND pq.status='active' AND pqo.is_complete=0
            AND qo.type='PUZZLE' AND qo.target_world_object_id=?
            AND CAST(JSON_UNQUOTE(JSON_EXTRACT(qo.params_json,'$.puzzleId')) AS UNSIGNED)=?
            AND qo.step_order=(SELECT MIN(q2.step_order) FROM player_quest_objectives p2
              JOIN quest_objectives q2 ON q2.id=p2.objective_id
              WHERE p2.player_quest_id=pq.id AND p2.is_complete=0 AND COALESCE(q2.is_optional,0)=0)
          LIMIT 1`,[playerId,node.anchor_id,node.puzzle_id]);
          console.log("[Puzzle Eligibility]", {
    playerId,
    worldObjectId,
    anchorId: node.anchor_id,
    puzzleId: node.puzzle_id,
    config,
    objective
});
        if (!objective) continue;
      }
      if (inspectOnly) {
        result = { success: true, puzzleAction: { label: node.node_type === 'clue' ? 'Investigate' : node.node_type === 'item_gate' ? 'Use required item' : 'Activate' } };
        break;
      }
      await conn.query(`INSERT INTO player_puzzle_progress(player_id,puzzle_id,progress_json,is_solved,attempts)
        VALUES(?,?,JSON_ARRAY(),0,0) ON DUPLICATE KEY UPDATE player_id=player_id`,[playerId,node.puzzle_id]);
      const [[state]]:any = await conn.query(`SELECT * FROM player_puzzle_progress
        WHERE player_id=? AND puzzle_id=? FOR UPDATE`,[playerId,node.puzzle_id]);
      let progress=arr(typeof state.progress_json==='string'?JSON.parse(state.progress_json):state.progress_json);
      let attempts=Number(state.attempts||0);
      if (Number(state.is_solved)) {
        result={success:true,puzzleFeedback:{title:node.puzzle_name,text:'You have already solved this puzzle.',solved:true}};
        break;
      }
      if (node.node_type==='clue') {
        await conn.query(`INSERT IGNORE INTO player_puzzle_node_discoveries(player_id,puzzle_id,node_id) VALUES(?,?,?)`,
          [playerId,node.puzzle_id,node.id]);
        result={success:true,puzzleFeedback:{title:node.puzzle_name,text:node.clue_text||'You discover a clue.',clue:true}};
        break;
      }
      // Optional prerequisite: clue must be discovered before interacting with mechanisms.
      if (config.requireClue===true) {
        const [[missing]]:any=await conn.query(`SELECT COUNT(*) AS n FROM puzzle_nodes n
          LEFT JOIN player_puzzle_node_discoveries d ON d.node_id=n.id AND d.player_id=?
          WHERE n.puzzle_id=? AND n.node_type='clue' AND n.is_required=1 AND d.node_id IS NULL`,
          [playerId,node.puzzle_id]);
        if (Number(missing.n)>0) {
          result={success:true,puzzleFeedback:{title:node.puzzle_name,text:config.lockedText||'You must investigate the clues first.',locked:true}};
          break;
        }
      }
      const [steps]:any=await conn.query(`SELECT node_key,sequence_index FROM puzzle_nodes
        WHERE puzzle_id=? AND node_type IN ('activate','item_gate') AND is_required=1
        ORDER BY sequence_index,id`,[node.puzzle_id]);
      if (!steps.length || steps.some((s:any)=>s.sequence_index==null)) throw new Error('INVALID_PUZZLE_NODES');
      const expected=steps[progress.length];
      if (!expected || expected.node_key!==node.node_key) {
        attempts++;
        const failure=String(config.failureMode||'reset');
        if (failure==='reset') progress=[];
        // 'retain' keeps completed steps; other modes intentionally unsupported until consequence handlers exist.
        if (failure!=='reset' && failure!=='retain') throw new Error('INVALID_FAILURE_MODE');
        await conn.query(`UPDATE player_puzzle_progress SET progress_json=?,attempts=? WHERE player_id=? AND puzzle_id=?`,
          [JSON.stringify(progress),attempts,playerId,node.puzzle_id]);
        result={success:true,puzzleFeedback:{title:node.puzzle_name,text:config.failureText||'The mechanism rejects your choice.',failed:true,progress:progress.length,attempts}};
        break;
      }
      if (node.node_type==='item_gate') {
        if (!node.required_item_id) throw new Error('ITEM_GATE_MISSING_ITEM');
        const [[item]]:any=await conn.query(`SELECT inventory_id,quantity FROM inventory
          WHERE player_id=? AND item_id=? AND equipped=0 AND quantity>=1
          LIMIT 1 FOR UPDATE`,[playerId,node.required_item_id]);
        if (!item) {
          result={success:true,puzzleFeedback:{title:node.puzzle_name,text:config.missingItemText||'A required item is missing.',missingItem:true}};
          break;
        }
        if (Number(node.consume_item)) {
          await conn.query(`UPDATE inventory SET quantity=quantity-1 WHERE inventory_id=?`,[item.inventory_id]);
          await conn.query(`DELETE FROM inventory WHERE inventory_id=? AND quantity<=0`,[item.inventory_id]);
        }
      }
      progress.push(String(node.node_key));
      const solved=progress.length===steps.length;
      await conn.query(`UPDATE player_puzzle_progress SET progress_json=?,attempts=?,is_solved=?,solved_at=IF(?,NOW(),NULL)
        WHERE player_id=? AND puzzle_id=?`,[JSON.stringify(progress),attempts,solved?1:0,solved?1:0,playerId,node.puzzle_id]);
      result={success:true,puzzleFeedback:{title:node.puzzle_name,text:solved?(config.successText||'The puzzle is solved.'):(config.stepText||'The mechanism responds.'),solved,progress:progress.length,total:steps.length}};
      if (solved) {
        // Effects and the solved flag commit together. The locked state prevents duplicate grants.
        const effects = config.onSuccess || {};
        const items = Array.isArray(effects.items) ? effects.items : [];
        if (items.length > 20) throw new Error('PUZZLE_REWARD_LIMIT');
        for (const item of items) {
          const itemId = Number(item.itemId), qty = Number(item.quantity ?? 1);
          const quality = Number(item.materialQuality ?? 1);
          if (!Number.isSafeInteger(itemId) || itemId < 1 || !Number.isSafeInteger(qty) || qty < 1 || qty > 100 || ![0,1,2].includes(quality))
            throw new Error('INVALID_PUZZLE_REWARD');
          await addItemWithConn(conn, playerId, itemId, qty, quality as MaterialQuality);
        }
        for (const [field, mode] of [['revealObjectIds','reveal'],['hideObjectIds','hide']] as const) {
          const ids = effects[field] || [];
          if (!Array.isArray(ids) || ids.length > 30) throw new Error('INVALID_PUZZLE_VISIBILITY');
          for (const rawId of ids) {
            const objectId = Number(rawId);
            if (!Number.isSafeInteger(objectId) || objectId < 1) throw new Error('INVALID_PUZZLE_OBJECT');
            const [[exists]]:any = await conn.query('SELECT id FROM world_objects WHERE id=? AND is_active=1 LIMIT 1', [objectId]);
            if (!exists) throw new Error('PUZZLE_OBJECT_NOT_FOUND');
            await conn.query(`INSERT INTO player_puzzle_object_visibility(player_id,world_object_id,visibility,puzzle_id)
              VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE visibility=VALUES(visibility),puzzle_id=VALUES(puzzle_id)`,
              [playerId,objectId,mode,node.puzzle_id]);
          }
        }
        completion={puzzleId:Number(node.puzzle_id),worldObjectId:Number(node.anchor_id)};
      }
      break;
    }
    await conn.commit();
  } catch(err) {await conn.rollback();throw err;} finally {conn.release();}
  // Quest completion occurs after commit; never award a quest on a failed interaction.
  if (completion) {
    const c=completion as {puzzleId:number,worldObjectId:number};
    try {
      result.quest=await advanceQuestObjectives(playerId,{type:'PUZZLE_SOLVED',puzzleId:c.puzzleId,worldObjectId:c.worldObjectId});
    } catch (err) {
      console.error('Puzzle solved but quest advancement needs reconciliation:', { playerId, puzzleId:c.puzzleId, err });
      result.questSyncPending=true;
    }
  }
  return result;
}
