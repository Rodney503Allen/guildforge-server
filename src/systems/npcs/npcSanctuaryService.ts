import {db} from '../../db/index';
import type {NPCService} from './npcServiceRegistry';
import {getFavorStatus,getDonatableRelics,donateRelics} from './sanctuaryFavorService';
import {getFinalPlayerStats} from '../players/playerService';
import {resetSanctuary} from './sanctuaryRespecService';
export async function npcSanctuary(pid:number,_s:NPCService,raw:any={},check:()=>void=()=>{}) {
 const action=raw.action||'list'; let message=''; check();
 if(action==='heal') { const stats=await getFinalPlayerStats(pid); if(!stats)throw Error('Character unavailable');check();await db.query('UPDATE players SET hpoints=?,spoints=? WHERE id=? AND hpoints>0',[stats.maxhp,stats.maxspoints,pid]);message='Health and mana restored.'; }
 else if(action==='donate'){const result=await donateRelics(pid,Number(raw.itemId),Number(raw.quantity));message=`Donated ${result.quantity} ${result.itemName}. +${result.gained} Favor.`;}
 else if(action==='stat'||action==='skill'){const result=await resetSanctuary(pid,action,check);message=`Refunded ${result.refunded} points.`;}
 else if(action!=='list')throw Error('Unknown Sanctuary action');
 const [status,relics,stats]=await Promise.all([getFavorStatus(pid),getDonatableRelics(pid),getFinalPlayerStats(pid)]);
 const [[row]]:any=await db.query('SELECT * FROM sanctuary_respecs WHERE player_id=?',[pid]);
 const [[player]]:any=await db.query('SELECT gold FROM players WHERE id=?',[pid]);
 const cost=(kind:string)=>Number(row?.['free_'+kind+'_used']||0)?Math.ceil(2500*Math.pow(1.2,Number(row?.['paid_'+kind+'_count']||0))):0;
 return {kind:'sanctuary',message,status,relics,gold:Number(player.gold),statCost:cost('stat'),skillCost:cost('skill'),hp:stats?.hpoints,maxhp:stats?.maxhp,mp:stats?.spoints,maxmp:stats?.maxspoints};
}
