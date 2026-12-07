import {db} from '../../db/index';
import type {NPCService} from './npcServiceRegistry';
export type QuestIndicator='ready'|'available'|'active'|'locked';
type Service=NPCService&{minLevel:number};
function ids(v:unknown):number[]{return Array.isArray(v)?v.map(Number).filter(n=>Number.isSafeInteger(n)&&n>0):[];}
export async function questIndicators(pid:number, groups:Map<number,Service[]>):Promise<Map<number,QuestIndicator>>{
 const result=new Map<number,QuestIndicator>();
 const all=[...new Set([...groups.values()].flatMap(ss=>ss.filter(s=>s.type==='quest').flatMap(s=>[...ids(s.config.offerQuestIds),...ids(s.config.turnInQuestIds)])))];
 if(!all.length)return result;
 const [rows]:any=await db.query(`SELECT q.id,q.min_level,p.level,pq.status,
 EXISTS(SELECT 1 FROM quest_prerequisites pr WHERE pr.quest_id=q.id) AS explicit_pre,
 EXISTS(SELECT 1 FROM quest_prerequisites pr LEFT JOIN player_quests pp ON pp.quest_id=pr.required_quest_id AND pp.player_id=p.id WHERE pr.quest_id=q.id AND (pp.status IS NULL OR NOT (CASE WHEN pr.required_status='completed_or_claimed' THEN pp.status IN ('completed','claimed') ELSE pp.status=pr.required_status END))) AS unmet_pre,
 (SELECT COALESCE(pp.status,'missing') FROM quests prev LEFT JOIN player_quests pp ON pp.quest_id=prev.id AND pp.player_id=p.id WHERE prev.chain_id=q.chain_id AND prev.chain_order<q.chain_order ORDER BY prev.chain_order DESC LIMIT 1) AS previous_status
 FROM quests q JOIN players p ON p.id=? LEFT JOIN player_quests pq ON pq.quest_id=q.id AND pq.player_id=p.id WHERE q.id IN (?) AND q.is_active=1 AND (q.expires_at IS NULL OR q.expires_at>NOW())`,[pid,all]);
 const byId=new Map<number,any>(rows.map((q:any)=>[Number(q.id),q]));
 const priority:QuestIndicator[]=['locked','active','available','ready'];
 for(const [npc,ss] of groups){let best=-1;for(const s of ss){if(s.type!=='quest')continue;const offers=ids(s.config.offerQuestIds),turnins=ids(s.config.turnInQuestIds);for(const id of new Set([...offers,...turnins])){const q=byId.get(id);if(!q||q.status==='claimed')continue;let state:QuestIndicator|undefined;
 if(q.status==='completed'&&turnins.includes(id)&&q.level>=s.minLevel)state='ready';
 else if(q.status==='active'&&turnins.includes(id)&&q.level>=s.minLevel)state='active';
 else if(!q.status&&offers.includes(id)){const locked=q.level<s.minLevel||q.level<q.min_level||Number(q.unmet_pre)>0||(!Number(q.explicit_pre)&&q.previous_status!=null&&!['completed','claimed'].includes(q.previous_status));state=locked?'locked':'available';}
 if(state)best=Math.max(best,priority.indexOf(state));}}
 if(best>=0)result.set(npc,priority[best]);}return result;
}
