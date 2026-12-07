import { rollWorldEquipment, savePreRolledLootFromBaseItem, type GeneratedItem } from '../inventory/lootGenerator';
import { grantExperience } from '../players/experienceService';
import { recordCreatureKill } from '../players/bestiaryService';
import { advanceQuestObjectives } from '../quests/questService';
import { randomUUID } from 'crypto';
import { db } from '../../db/index';
import { rollCreatureLoot } from '../inventory/lootService';
import { addItemWithConn } from '../inventory/inventoryService';
import { getInventoryCapacity, getUsedInventorySlots } from '../inventory/inventoryCapacityService';
import { getPlayerPartyId } from '../party/partyService';
import type { Socket } from 'socket.io';
type Drop={id:string,x:number,y:number,owner:number,eligible:number[],reservedUntil:number,expiresAt:number,itemId:number,qty:number,name:string,rarity:string,icon?:string,busy:boolean,gear?:GeneratedItem,creatureId?:number,gold?:boolean};
// Temporary test setting: set false to restore normal equipment probabilities.
const FORCE_EQUIPMENT_DROP = false;
const LOOT_RESERVATION_MS=300000, LOOT_LIFETIME_MS=600000;
const drops=new Map<string,Drop>();
// Rotation is independent of leadership and advances on allocation, not pickup.
const rotations = new Map<number, {loot:number; xp:number; gold:number}>();
function split(total:number, ids:number[], state:{xp:number;gold:number}, key:'xp'|'gold') {
 const base=Math.floor(total/ids.length), extra=total%ids.length;
 const result=ids.map((id,i)=>({id,qty:base+(((i-state[key]+ids.length)%ids.length)<extra?1:0)}));
 state[key]=(state[key]+extra)%ids.length;
 return result;
}
export async function dropWorldLoot(owner:number,creatureId:number,x:number,y:number,regionName?:string,onReward?:(xp:number,levelUp:boolean,playerId:number)=>void,nearbyIds?:readonly number[],spawnAreaId?:string,affix?:{id:number,xp:number,gold:number,loot:number}){
 try {
 const party=await getPlayerPartyId(owner);
 let eligible=nearbyIds===undefined||nearbyIds.includes(owner)?[owner]:[];
 if(party){
 const [rows]:any=await db.query("SELECT pm.player_id FROM party_members pm JOIN parties p ON p.id=pm.party_id WHERE pm.party_id=? AND p.status='active' ORDER BY pm.joined_at,pm.player_id",[party]);
 eligible=[...new Set<number>(rows.map((r:any)=>Number(r.player_id)))].filter(id=>nearbyIds===undefined?id===owner:nearbyIds.includes(id));
 }
 if(!eligible.length)return;
 const [[creature]]:any=await db.query('SELECT id,name,level,rarity,exper FROM creatures WHERE id=?',[creatureId]);
 if(!creature)return;
 const [perks]:any=await db.query(`SELECT pd.effect_type,pd.effect_value,gp.level FROM guild_members gm JOIN guild_perks gp ON gp.guild_id=gm.guild_id JOIN perk_definitions pd ON pd.id=gp.perk_id WHERE gm.player_id=?`,[owner]);
 let xpMult=1,goldMult=1;for(const r of perks){const bonus=Number(r.effect_value)*Number(r.level)/100;if(r.effect_type==='exp_pct')xpMult+=bonus;if(r.effect_type==='gold_pct')goldMult+=bonus;}
 const state=party?(rotations.get(party)??{loot:0,xp:0,gold:0}):{loot:0,xp:0,gold:0};
 if(party)rotations.set(party,state);
 state.xp%=eligible.length;state.gold%=eligible.length;
 const xp=Math.max(0,Math.floor(Number(creature.exper)*xpMult*(affix?.xp??1)));
 const base=2+Number(creature.level)*1.15,min=Math.max(1,Math.floor(base*.85)),max=Math.max(min,Math.floor(base*1.15));
 const mult=({uncommon:1.15,rare:1.35,elite:1.75,boss:2.5} as Record<string,number>)[creature.rarity]??1;
 const qty=Math.max(0,Math.floor(Math.floor((min+Math.floor(Math.random()*(max-min+1)))*mult)*goldMult*(affix?.gold??1)));
 const xpShares=split(xp,eligible,state,'xp'), goldShares=split(qty,eligible,state,'gold');
 const reserve=(pid:number,fields:Pick<Drop,'x'|'y'|'itemId'|'qty'|'name'|'rarity'|'icon'|'gear'|'creatureId'|'gold'>)=>{const now=Date.now();const d:Drop={...fields,id:randomUUID(),owner:pid,eligible:[pid],reservedUntil:now+LOOT_RESERVATION_MS,expiresAt:now+LOOT_LIFETIME_MS,busy:false};drops.set(d.id,d);};
 const nextOwner=()=>{const id=eligible[state.loot%eligible.length];state.loot=(state.loot+1)%eligible.length;return id;};
 for(const share of xpShares){
 try{if(share.qty>0){const result=await grantExperience(share.id,share.qty);onReward?.(share.qty,!!result.levelUp,share.id);}}catch(e){console.error('[world-reward] experience',e);}
 try{await recordCreatureKill(share.id,creatureId,affix?.id??null);}catch(e){console.error('[world-reward] bestiary',e);}
 try{await advanceQuestObjectives(share.id,{type:'CREATURE_KILLED',creatureId,regionName:regionName??null,spawnAreaId,amount:1});}catch(e){console.error('[world-reward] quest',e);}
 }
 // Keep physical gold collection for solo play; party shares are credited directly.
 for(const share of goldShares){if(!share.qty)continue;if(party&&eligible.length>1){try{await db.query('UPDATE players SET gold=gold+? WHERE id=?',[share.qty,share.id]);}catch(e){console.error('[world-reward] gold',e);}}else reserve(share.id,{x:x+12,y:y+8,itemId:0,qty:share.qty,name:'Gold',rarity:'gold',gold:true});}
 const gear=await rollWorldEquipment(creature,affix?.loot??1,FORCE_EQUIPMENT_DROP);if(gear)reserve(nextOwner(),{x,y,itemId:0,qty:1,name:gear.name,rarity:gear.rarity,icon:typeof (gear as GeneratedItem & {icon?:unknown}).icon==='string'? (gear as GeneratedItem & {icon:string}).icon:undefined,gear,creatureId});else if(FORCE_EQUIPMENT_DROP)console.warn('No eligible equipment base for creature',creatureId,creature.level);
 const items=await rollCreatureLoot(owner,creatureId,affix?.loot??1);for(const [i,item] of items.entries()){const a=i*2.4;reserve(nextOwner(),{x:x+Math.cos(a)*Math.min(24,i*8),y:y+Math.sin(a)*Math.min(24,i*8),itemId:item.itemId,qty:item.qty,name:item.name||'Item',rarity:item.rarity||'common',icon:item.icon});}
 }catch(e){console.error('[world-loot] generation failed',e);}
}

export function lootSnapshot(pid:number,x:number,y:number){const now=Date.now();return [...drops.values()].filter(d=>d.expiresAt>now&&Math.hypot(d.x-x,d.y-y)<=1536).map(d=>({id:d.id,x:d.x,y:d.y,name:d.name,qty:d.qty,rarity:d.rarity,icon:d.icon??null,reservedUntil:d.reservedUntil,expiresAt:d.expiresAt,allowed:now>=d.reservedUntil||d.eligible.includes(pid)}));}
export async function pickupWorldLoot(pid:number,socket:Socket,id:unknown,position:()=>{x:number,y:number},valid:()=>boolean){
 const reply=(ok:boolean,message:string)=>socket.emit('world:v3:loot-result',{ok,message});if(typeof id!=='string'||id.length>64||!valid())return;const d=drops.get(id),now=Date.now(),p=position();if(!d||d.busy||d.expiresAt<=now)return reply(false,'Loot unavailable');if(now<d.reservedUntil&&!d.eligible.includes(pid))return reply(false,'Loot reserved');if(Math.hypot(d.x-p.x,d.y-p.y)>80)return reply(false,'Move closer to loot');d.busy=true;
 let conn:any;try{conn=await db.getConnection();await conn.beginTransaction();await conn.query('SELECT id FROM players WHERE id=? FOR UPDATE',[pid]);const capacity=await getInventoryCapacity(pid),used=await getUsedInventorySlots(pid);if(!valid()||Math.hypot(d.x-position().x,d.y-position().y)>80)throw Error('Move closer to loot');if(d.gold){await conn.query('UPDATE players SET gold=gold+? WHERE id=?',[d.qty,pid]);}else if(d.gear){if(used>=capacity)throw Error('Inventory full');const saved=await savePreRolledLootFromBaseItem({playerId:pid,item:d.gear,sourceType:"combat",sourceId:d.creatureId,isClaimed:true,conn});await conn.query('INSERT INTO inventory (player_id,item_id,player_item_id,quantity,equipped) VALUES (?,NULL,?,1,0)',[pid,saved.playerItemId]);}else await addItemWithConn(conn,pid,d.itemId,d.qty);const [[row]]:any=await conn.query('SELECT COUNT(*) AS used FROM inventory WHERE player_id=? AND equipped=0 AND quantity>0',[pid]);if(Number(row.used)>Math.max(capacity,used))throw Error('Inventory full');await conn.commit();drops.delete(id);reply(true,`Collected ${d.name} ×${d.qty}`);socket.emit('world:v3:loot-removed',id);
 }catch(e){console.error('[world-loot] pickup failed',{pid,id},e);if(conn)await conn.rollback().catch(()=>{});reply(false,e instanceof Error&&['Inventory full','Move closer to loot'].includes(e.message)?e.message:'Pickup failed');}finally{if(conn)conn.release();d.busy=false;}
}
setInterval(()=>{const now=Date.now();for(const [id,d] of drops)if(!d.busy&&d.expiresAt<=now)drops.delete(id);},1000).unref();

export function collectNearbyGold(pid:number,socket:Socket,position:()=>{x:number,y:number},valid:()=>boolean){if(!valid())return;const p=position(),now=Date.now();for(const d of drops.values()){if(d.gold&&!d.busy&&d.expiresAt>now&&(now>=d.reservedUntil||d.eligible.includes(pid))&&Math.hypot(d.x-p.x,d.y-p.y)<=80){void pickupWorldLoot(pid,socket,d.id,position,valid);break;}}}
