import {resolveQuestItems} from '../quests/questRewardService';
import {db} from '../../db/index';
import type {NPCService} from './npcServiceRegistry';
import {acceptQuest,claimQuestRewards,turnInAllAtOnce,syncTurnInObjectivesFromInventory} from '../quests/questService';
function ids(value:unknown):number[]{return Array.isArray(value)?[...new Set(value.map(Number).filter(n=>Number.isSafeInteger(n)&&n>0))]:[];}
export async function npcQuest(pid:number,s:NPCService,raw:any={},check?:()=>void){
 const offers=ids(s.config.offerQuestIds),turnins=ids(s.config.turnInQuestIds),all=[...new Set([...offers,...turnins])];
 let message='';const qid=Number(raw.questId);
 if(raw.action==='accept'){
  if(!offers.includes(qid))throw Error('Quest not offered here');check?.();
  const out=await acceptQuest(pid,qid,'tavern');
  await db.query('INSERT IGNORE INTO player_tracked_quests (player_id,player_quest_id) VALUES (?,?)',[pid,out.playerQuestId]);message='Quest accepted.';
 }else if(raw.action==='turnin'){
  if(!turnins.includes(qid))throw Error('Quest cannot be turned in here');
  const [[pq]]:any=await db.query('SELECT id,status FROM player_quests WHERE player_id=? AND quest_id=?',[pid,qid]);if(!pq)throw Error('Quest not accepted');check?.();
  if(pq.status==='active'){const out=await turnInAllAtOnce(pid,pq.id);if(!out.completed)message='Items delivered.';else{const reward=await claimQuestRewards(pid,pq.id);message=`Quest complete! ${reward.expGained} XP, ${reward.goldGained} gold.`+reward.itemsGained.map(i=>` ${i.quantity} × ${i.name}.`).join('');}}
  else{const reward=await claimQuestRewards(pid,pq.id);message=`Quest complete! ${reward.expGained} XP, ${reward.goldGained} gold.`+reward.itemsGained.map(i=>` ${i.quantity} × ${i.name}.`).join('');}
 }else if(raw.action!==undefined)throw Error('Unknown quest action');
 if(!all.length)return {kind:'quest',quests:[],message};
 await syncTurnInObjectivesFromInventory(pid);
 const [rows]:any=await db.query(`SELECT q.id,q.title,q.description,q.dialog_intro,q.dialog_complete,q.min_level,q.chain_id,q.chain_order,pq.id AS playerQuestId,pq.status,COALESCE(r.gold,0) AS gold,COALESCE(r.xp,0) AS xp,r.items_json,p.level FROM quests q JOIN players p ON p.id=? LEFT JOIN player_quests pq ON pq.quest_id=q.id AND pq.player_id=p.id LEFT JOIN quest_rewards r ON r.quest_id=q.id WHERE q.id IN (?) AND q.is_active=1 AND (q.expires_at IS NULL OR q.expires_at>NOW()) ORDER BY q.min_level,q.id`,[pid,all]);
 const quests=[];for(const q of rows){if((q.status&&!['active','completed'].includes(q.status))||(!q.status&&!offers.includes(q.id)))continue;
 const [objectives]:any=await db.query(`SELECT o.type,o.objective_text,o.required_count,o.step_order,o.is_optional,COALESCE(pqo.progress_count,0) AS progress,COALESCE(pqo.is_complete,0) AS complete FROM quest_objectives o LEFT JOIN player_quest_objectives pqo ON pqo.objective_id=o.id AND pqo.player_quest_id=? WHERE o.quest_id=? AND o.is_hidden=0 ORDER BY o.step_order,o.id`,[q.playerQuestId??null,q.id]);
 let locked=Number(q.level)<Number(q.min_level);if(!q.status&&!locked){const [pre]:any=await db.query(`SELECT pr.required_status,pq.status FROM quest_prerequisites pr LEFT JOIN player_quests pq ON pq.quest_id=pr.required_quest_id AND pq.player_id=? WHERE pr.quest_id=?`,[pid,q.id]);if(pre.length)locked=pre.some((r:any)=>r.required_status==='completed_or_claimed'?!['completed','claimed'].includes(r.status):r.status!==r.required_status);else if(q.chain_id!=null&&q.chain_order>1){const [[prev]]:any=await db.query('SELECT pq.status FROM quests q LEFT JOIN player_quests pq ON pq.quest_id=q.id AND pq.player_id=? WHERE q.chain_id=? AND q.chain_order<? ORDER BY q.chain_order DESC LIMIT 1',[pid,q.chain_id,q.chain_order]);locked=!!prev&&!['completed','claimed'].includes(prev.status);}}
 if(!q.status&&locked)continue;
 const pending=objectives.filter((o:any)=>!o.complete&&!o.is_optional);const step=Math.min(...pending.map((o:any)=>o.step_order));const current=pending.filter((o:any)=>o.step_order===step);const canDeliver=current.length>0&&current.every((o:any)=>o.type==='TURN_IN'&&o.progress>=o.required_count);
 const rewardItems=await resolveQuestItems(pid,q.items_json);
 quests.push({...q,items_json:undefined,rewardItems,objectives,locked,canAccept:!q.status&&!locked&&offers.includes(q.id),canTurnIn:turnins.includes(q.id)&&(q.status==='completed'||(q.status==='active'&&canDeliver))});}
 return {kind:'quest',quests,message};
}
