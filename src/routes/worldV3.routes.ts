import {getFavorStatus} from "../systems/npcs/sanctuaryFavorService";
import {trips,mounted} from '../systems/world/worldV3Caravans';
import {watchCreatures,unwatchCreatures,canSummonMount,canContinueSoulRecall} from "../systems/world/worldV3Creatures";
import type { Socket } from "socket.io";
import {joinSpatial,moveSpatial,leaveSpatial,recallVisual} from "../systems/world/worldV3Spatial";
import express from "express";
import path from "path";
import { readFile } from "fs/promises";
import {applyInteractProgress,advanceQuestObjectives} from "../systems/quests/questService";
import { db } from "../db/index";
import {getFinalPlayerStats} from "../systems/players/playerService";
const geo = require(path.join(process.cwd(), "public/world-v3/geometry.js"));
const router = express.Router();
// Single-process live state; SQL is a periodic checkpoint, not a movement bus.
type Live = {name:string,level:number,pclass:string,x:number,y:number,at:number,regionId:number,dirty:boolean,savedAt:number,saving?:Promise<void>, combat?:boolean, dead?:boolean, busy?:boolean, distance?:number, gap?:number};
const personalMounts=new Set<number>();
const live = new Map<number,Live>();
async function checkpoint(pid:number,p:Live){
 if(p.saving)return p.saving;
 if(!p.dirty)return;
 const {x,y,at,regionId}=p;
 p.saving=(async()=>{await db.query('UPDATE players SET world_x=?,world_y=?,world_region_id=?,world_move_at=? WHERE id=?',[x,y,regionId,at,pid]);p.savedAt=Date.now();if(p.at===at&&p.x===x&&p.y===y)p.dirty=false;})();
 try{await p.saving;}finally{p.saving=undefined;}
}
setInterval(()=>{const now=Date.now();for(const [pid,p] of live){if(p.dirty&&!p.saving&&(now-p.savedAt>=30000||now-p.at>=2000))void checkpoint(pid,p).catch(e=>console.error('World checkpoint',e));}},1000).unref();
const pidOf = (req: express.Request) => Number((req.session as any)?.playerId);
router.get("/world/v3", async (req, res) => {
 const pid=pidOf(req); if(!Number.isInteger(pid)||pid<=0)return res.redirect('/login.html');
 try {
 const [[p]]:any=await db.query('SELECT name,level,pclass,location,world_x,world_y FROM players WHERE id=?',[pid]);
 if(!p)return res.redirect('/login.html');
 let x=live.get(pid)?.x??p.world_x,y=live.get(pid)?.y??p.world_y;
 if(x==null||y==null||!geo.valid(x,y)){
 const r=geo.R.find((r:any)=>r.name===p.location)||geo.R.find((r:any)=>r.id===1);
 const spawn=geo.startingSpawn;
 if(!spawn||!geo.valid(spawn.x,spawn.y)||!geo.havenAt(spawn.x,spawn.y))throw Error("Invalid Port Haven spawn");
 x=spawn.x;y=spawn.y;
 if(!geo.valid(x,y))throw Error('Invalid spawn');
 await db.query('UPDATE players SET world_x=?,world_y=?,world_region_id=?,world_move_at=? WHERE id=?',[x,y,geo.region(x,y).id,Date.now(),pid]);
 }
 if(!live.has(pid))live.set(pid,{name:p.name,level:p.level,pclass:p.pclass,x,y,at:Date.now(),regionId:geo.region(x,y).id,dirty:false,savedAt:Date.now()});
 live.get(pid)!.pclass=p.pclass;
  const template=await readFile(path.join(process.cwd(),'templates/world-v3.html'),'utf8');
 const data=JSON.stringify({name:p.name,level:p.level,pclass:p.pclass,location:p.location,x,y}).replace(/</g,'\\u003c');
 res.set('Cache-Control','no-store');return res.type('html').send(template.replace('GF_PLAYER_JSON',()=>data));
 }catch(e){console.error('World v3',e);return res.status(500).send('World unavailable; verify migration 302.');}
});
// One movement controller per character; no SQL on movement messages.
const controllers = new Map<number,string>();
const travelSockets=new Map<number,Socket>();
setInterval(()=>{for(const [pid,t] of trips){const p=live.get(pid),socket=travelSockets.get(pid);if(!p||p.dead||!socket?.connected)continue;let budget=72;while(budget>0&&t.points.length){const q=t.points[0],d=Math.hypot(q.x-p.x,q.y-p.y),step=Math.min(d,budget),x=d?p.x+(q.x-p.x)*step/d:q.x,y=d?p.y+(q.y-p.y)*step/d:q.y;if(!geo.segmentValid(p.x,p.y,x,y)){trips.delete(pid);break;}p.x=x;p.y=y;p.at=Date.now();p.regionId=geo.region(x,y).id;p.dirty=true;budget-=step;if(step===d)t.points.shift();}if(!t.points.length)trips.delete(pid);personalMounts.delete(pid);moveSpatial(pid,p.x,p.y,mounted(pid),false,false);socket.emit('world:v3:caravan-position',{x:p.x,y:p.y,mounted:mounted(pid)});if(!mounted(pid))void checkpoint(pid,p).catch(console.error);}},100).unref();
export function registerWorldV3Socket(socket:Socket){
 const pid=Number(socket.data.playerId);
 let lastMessage=0;
 let movementCredit=0, creditAt=0;
  const dismount=()=>{if(!personalMounts.delete(pid))return;const p=live.get(pid);if(p)moveSpatial(pid,p.x,p.y,false,false,false);movementCredit=0;creditAt=Date.now();socket.emit('world:v3:mount-state',false);};
  socket.on('world:v3:mount-toggle',(ack:any)=>{if(typeof ack!=='function')return;const p=live.get(pid);if(!p||controllers.get(pid)!==socket.id)return ack({ok:false,reason:'Not connected'});if(personalMounts.has(pid)){dismount();return ack({ok:true});}if(mounted(pid)||p.dead||p.combat||p.busy||!canSummonMount(pid))return ack({ok:false,reason:'Cannot mount right now'});personalMounts.add(pid);movementCredit=0;creditAt=Date.now();moveSpatial(pid,p.x,p.y,false,false,true);socket.emit('world:v3:mount-state',true);ack({ok:true});});
  const mountCheck=setInterval(()=>{if(controllers.get(pid)===socket.id&&personalMounts.has(pid)&&!canSummonMount(pid,true))dismount();},100);mountCheck.unref();
  socket.on('world:v3:cast',()=>{if(controllers.get(pid)===socket.id)dismount();});
  socket.on('world:v3:target',(id:unknown)=>{if(id!==null&&controllers.get(pid)===socket.id)dismount();});
  socket.on('disconnect',()=>clearInterval(mountCheck));
  let locationCheckAt=0, locationChecking=false;
  const checkLocation=async()=>{
    const p=live.get(pid), now=Date.now();
    if(!p||controllers.get(pid)!==socket.id||locationChecking||now-locationCheckAt<1000)return;
    locationCheckAt=now;locationChecking=true;
    try{
      const [rows]:any=await db.query(`SELECT o.params_json FROM player_quests pq
        JOIN players p ON p.id=pq.player_id
        JOIN player_quest_objectives po ON po.player_quest_id=pq.id
        JOIN quest_objectives o ON o.id=po.objective_id
        WHERE pq.player_id=? AND pq.status='active' AND p.hpoints>0 AND po.is_complete=0
        AND o.type IN ('LOCATION','REACH_LOCATION')`,[pid]);
      if(controllers.get(pid)!==socket.id||live.get(pid)!==p)return;
      const {x,y}=p;
      const near=rows.some((r:any)=>{try{const a=typeof r.params_json==='string'?JSON.parse(r.params_json):r.params_json;return a?.world===true&&a.x!=null&&a.y!=null&&Math.hypot(x-Number(a.x),y-Number(a.y))<=Math.max(0,Number(a.radius)||0);}catch{return false;}});
      if(!near)return;
      const result=await advanceQuestObjectives(pid,{type:'LOCATION_REACHED',x,y,regionName:geo.region(x,y)?.name,seamless:true});
      if(result.updatedObjectives.length&&controllers.get(pid)===socket.id)socket.emit('world:v3:quest-location',result);
    }catch(e){console.error('World quest location',e);}finally{locationChecking=false;}
  };
  const locationTimer=setInterval(()=>{void checkLocation();},1000);locationTimer.unref();
  socket.on('disconnect',()=>clearInterval(locationTimer));
 let interactionBusy=false,lastInteraction=0;
 let recall:ReturnType<typeof setTimeout>|undefined, recallBusy=false;
 const cancelRecall=()=>{if(recall){clearTimeout(recall);recall=undefined;recallVisual(pid,'cancel');socket.emit('world:v3:soul-cancel','Soul Recall interrupted');}};
 socket.data.cancelSoulRecall=cancelRecall;
 socket.data.onWorldDeath=()=>{const p=live.get(pid);if(!p||controllers.get(pid)!==socket.id)return;p.dead=true;cancelRecall();dismount();trips.delete(pid);};
 const status=async()=>{const {rank}=await getFavorStatus(pid);const [[r]]:any=await db.query("SELECT p.soulstone_id,p.soul_recall_ready_at,o.name,o.region_name FROM players p LEFT JOIN world_objects o ON o.id=p.soulstone_id AND o.is_active=1 AND o.object_type='soulstone' WHERE p.id=?",[pid]);return {unlocked:rank.rank_level>=2,bound:r?.name?{id:r.soulstone_id,name:r.name,region:r.region_name}:null,readyAt:Number(r?.soul_recall_ready_at)||0};};
 const available=(channeling=false)=>{const p=live.get(pid);return !!p&&controllers.get(pid)===socket.id&&!p.dead&&!p.combat&&!p.busy&&!mounted(pid)&&!personalMounts.has(pid)&&(channeling?canContinueSoulRecall(pid):canSummonMount(pid));};
 socket.on('world:v3:soul-status',async(ack:any)=>{if(typeof ack!=='function'||controllers.get(pid)!==socket.id)return;try{ack({ok:true,...await status()});}catch(e){ack({ok:false,error:'Soul Recall unavailable'});}});
 socket.on('world:v3:soul-bind',async(key:unknown,ack:any)=>{if(typeof ack!=='function'||!available()||recallBusy||recall||typeof key!=='string')return;recallBusy=true;try{if(!(await status()).unlocked)throw Error('Requires Divinity Level 2');const [[o]]:any=await db.query("SELECT * FROM world_objects WHERE forge_object_key=? AND object_type='soulstone' AND is_active=1",[key]);const p=live.get(pid)!;if(!o||!available()||Math.hypot(p.x-o.x,p.y-o.y)>o.interaction_radius)throw Error('Move closer to the Soulstone');await db.query('UPDATE players SET soulstone_id=? WHERE id=? AND hpoints>0',[o.id,pid]);ack({ok:true,...await status()});}catch(e:any){ack({ok:false,error:e.message});}finally{recallBusy=false;}});
 socket.on('world:v3:soul-recall',async(ack:any)=>{if(typeof ack!=='function')return;if(!available()||recall||recallBusy)return ack({ok:false,error:'Cannot recall right now'});recallBusy=true;try{const st=await status();if(!st.unlocked||!st.bound||st.readyAt>Date.now()||!available())throw Error('Soul Recall is locked, unbound or cooling down');const p=live.get(pid)!;const sx=p.x,sy=p.y;recallVisual(pid,'channel');recall=setTimeout(async()=>{recall=undefined;recallBusy=true;try{if(!available(true)||p.x!==sx||p.y!==sy)throw Error('Soul Recall interrupted');const [[o]]:any=await db.query("SELECT x,y,interaction_radius,forge_object_key FROM world_objects WHERE id=? AND object_type='soulstone' AND is_active=1",[st.bound!.id]);if(!o)throw Error('Soulstone unavailable');const design=JSON.parse(require('fs').readFileSync(require('path').join(process.cwd(),'public/world-v3/world-design.json'),'utf8'));const stone=design.marks?.find((m:any)=>m.kind==='object'&&(m.interaction?.key===o.forge_object_key||m.interactionKey===o.forge_object_key));if(!stone)throw Error('Soulstone placement unavailable');const footprint=geo.objectFootprint(stone);const baseX=Number(stone.x),baseY=Math.max(Number(stone.y),footprint?footprint.y+footprint.ry:Number(stone.y));let dest:{x:number,y:number}|undefined;for(let dy=64;dy<=600&&!dest;dy+=16)for(const dx of [0,32,-32,64,-64,96,-96,128,-128]){const x=baseX+dx,y=baseY+dy;if(geo.valid(x,y)&&geo.havenAt(x,y)){dest={x,y};break;}}if(!dest)throw Error('No safe arrival point');if(!available(true)||p.x!==sx||p.y!==sy)throw Error('Soul Recall interrupted');p.busy=true;try{recallVisual(pid,'depart');await new Promise(resolve=>setTimeout(resolve,800));if(controllers.get(pid)!==socket.id||!canContinueSoulRecall(pid))throw Error('Soul Recall interrupted');if(p.saving)await p.saving;const now=Date.now(),readyAt=now+1800000,regionId=geo.region(dest.x,dest.y).id;const [r]:any=await db.query('UPDATE players SET world_x=?,world_y=?,world_region_id=?,world_move_at=?,soul_recall_ready_at=? WHERE id=? AND hpoints>0 AND soulstone_id=? AND COALESCE(soul_recall_ready_at,0)<=?',[dest.x,dest.y,regionId,now,readyAt,pid,st.bound!.id,now]);if(!r.affectedRows)throw Error('Recall unavailable');p.x=dest.x;p.y=dest.y;p.at=now;p.regionId=regionId;p.dirty=false;p.savedAt=now;movementCredit=0;creditAt=now;moveSpatial(pid,p.x,p.y,false,false,false);recallVisual(pid,'arrive');travelSockets.get(pid)?.emit('world:v3:soul-arrive',{x:p.x,y:p.y,readyAt});}finally{p.busy=false;}}catch(e:any){recallVisual(pid,'cancel');socket.emit('world:v3:soul-cancel',e.message);}finally{recallBusy=false;}},10000);ack({ok:true,duration:10000});}catch(e:any){ack({ok:false,error:e.message});}finally{recallBusy=false;}});
 const recallCheck=setInterval(()=>{if(recall&&!available(true))cancelRecall();},100);recallCheck.unref();
 socket.on('disconnect',()=>{cancelRecall();clearInterval(recallCheck);});
 socket.on('world:v3:cast',cancelRecall);socket.on('world:v3:target',(id:unknown)=>{if(id!==null)cancelRecall();});socket.on('world:v3:mount-toggle',cancelRecall);

 socket.on('world:v3:object-interact',async(key:unknown,ack:any)=>{if(typeof ack!=='function')return;const p=live.get(pid);if(!p||controllers.get(pid)!==socket.id||p.dead||p.combat||p.busy||mounted(pid)||personalMounts.has(pid)||interactionBusy||Date.now()-lastInteraction<500||typeof key!=='string'||! /^[0-9a-f-]{36}$/i.test(key))return ack({ok:false,error:'Interaction unavailable'});interactionBusy=true;lastInteraction=Date.now();try{const [[row]]:any=await db.query('SELECT o.id,o.name,o.region_name,o.object_type,o.x,o.y,o.interaction_radius,p.hpoints FROM world_objects o JOIN players p ON p.id=? WHERE o.forge_object_key=? AND o.is_active=1',[pid,key]);if(!row||row.hpoints<=0||Math.hypot(p.x-row.x,p.y-row.y)>row.interaction_radius)return ack({ok:false,error:'Move closer to interact'});if(row.object_type==='soulstone')return ack({ok:true,result:{soulstone:true,name:row.name,region:row.region_name,...await status()}});const result=await applyInteractProgress(pid,row.id,{x:p.x,y:p.y});ack({ok:true,result});}catch(e:any){ack({ok:false,error:e.message||'Interaction failed'});}finally{interactionBusy=false;}});
 socket.on('world:v3:join',async (ack:any)=>{
  if(typeof ack!=='function')return;
  const p=live.get(pid);if(!p)return ack({ok:false,reason:'Load world first'});
  if(p.busy)return ack({ok:false,reason:'Encounter pending; retry'});
  try { const [[row]]:any=await db.query('SELECT p.hpoints,pc.id AS encounter FROM players p LEFT JOIN player_creatures pc ON pc.player_id=p.id WHERE p.id=?',[pid]); if(!row)return ack({ok:false,reason:'Character unavailable'});p.dead=Number(row.hpoints)<=0;p.combat=!p.dead&&!!row.encounter; } catch(e){return ack({ok:false,reason:'Unable to check combat'});}
  const previous=travelSockets.get(pid);if(previous&&previous!==socket)unwatchCreatures(pid,previous);
  personalMounts.delete(pid);controllers.set(pid,socket.id);travelSockets.set(pid,socket);p.at=Date.now();movementCredit=12;creditAt=p.at;
  joinSpatial({id:pid,name:p.name,level:p.level,pclass:p.pclass,x:p.x,y:p.y,mounted:mounted(pid)},socket);
  if(!p.dead)watchCreatures(pid,socket,()=>p);else {trips.delete(pid);leaveSpatial(pid,socket);}
   socket.data.tradeEligible=()=>controllers.get(pid)===socket.id&&!p.dead&&!p.combat&&!p.busy&&canSummonMount(pid,true);
  ack({ok:true,x:p.x,y:p.y,regionId:p.regionId,combat:p.combat,dead:!!p.dead,mounted:mounted(pid)});
 });
 // Respawn is server-authoritative; never accept coordinates or vitals from the client.
 socket.on('world:v3:respawn',async(ack:any)=>{
  if(typeof ack!=='function')return;
  const p=live.get(pid);
  if(!p||controllers.get(pid)!==socket.id||p.busy)return ack({ok:false,error:'Respawn unavailable; retry'});
  p.busy=true;
  try{
   const [[row]]:any=await db.query('SELECT hpoints,soulstone_id FROM players WHERE id=?',[pid]);
   if(!row||Number(row.hpoints)>0)return ack({ok:false,error:'Character is already alive; reload the world'});
   p.dead=true;cancelRecall();dismount();trips.delete(pid);
   if(p.saving)await p.saving;
   await checkpoint(pid,p);
   const stats=await getFinalPlayerStats(pid);if(!stats)throw Error('Character stats unavailable');
   let dest:{x:number,y:number}|undefined;
   const safe=(x:number,y:number)=>geo.playerFootprintValid(x,y)&&!!geo.havenAt(x,y);
   let destination='Port Haven';
   if(row.soulstone_id!=null){
    const [[o]]:any=await db.query("SELECT name,x,y,forge_object_key FROM world_objects WHERE id=? AND object_type='soulstone' AND is_active=1",[row.soulstone_id]);
    if(o){
     const design=JSON.parse(await readFile(path.join(process.cwd(),'public/world-v3/world-design.json'),'utf8'));
     const stone=design.marks?.find((m:any)=>m.kind==='object'&&(m.interaction?.key===o.forge_object_key||m.interactionKey===o.forge_object_key));
     if(stone){const f=geo.objectFootprint(stone),bx=Number(stone.x),by=Math.max(Number(stone.y),f?f.y+f.ry:Number(stone.y));
      for(let dy=64;dy<=600&&!dest;dy+=16)for(const dx of [0,32,-32,64,-64,96,-96,128,-128]){const x=bx+dx,y=by+dy;if(safe(x,y)&&geo.havenAt(x,y)?.id===geo.havenAt(bx,Number(stone.y))?.id){dest={x,y};destination=String(o.name);break;}}
     }
    }
   }
   if(!dest){const spawn=geo.startingSpawn;if(!spawn)throw Error('Port Haven spawn unavailable');const haven=geo.havenAt(spawn.x,spawn.y);if(!haven)throw Error('Port Haven spawn outside haven');for(let r=0;r<=600&&!dest;r+=16)for(let i=0;i<16;i++){const a=i*Math.PI/8,x=spawn.x+Math.cos(a)*r,y=spawn.y+Math.sin(a)*r;if(safe(x,y)&&geo.havenAt(x,y)?.id===haven.id){dest={x,y};break;}}if(!dest)throw Error('No safe respawn point; contact an administrator');}
   if(controllers.get(pid)!==socket.id)throw Error('World connection changed; retry');
   const now=Date.now(),regionId=geo.region(dest.x,dest.y).id;
   const conn=await db.getConnection();
   try{await conn.beginTransaction();
    const [r]:any=await conn.query('UPDATE players SET hpoints=?,spoints=?,revive_at=NULL,world_x=?,world_y=?,world_region_id=?,world_move_at=? WHERE id=? AND hpoints<=0 AND soulstone_id <=> ?',[Math.max(1,Math.floor(stats.maxhp)),Math.max(0,Math.floor(stats.maxspoints)),dest.x,dest.y,regionId,now,pid,row.soulstone_id]);
    if(!r.affectedRows)throw Error('Character state changed; reload the world');
    await conn.query('DELETE FROM player_creatures WHERE player_id=?',[pid]);
    await conn.commit();
   }catch(e){await conn.rollback();throw e;}finally{conn.release();}
   p.x=dest.x;p.y=dest.y;p.regionId=regionId;p.at=now;p.savedAt=now;p.dirty=false;p.combat=false;
   // Keep the old controller frozen until the client reloads and joins anew.
   unwatchCreatures(pid,socket);leaveSpatial(pid,socket);
   ack({ok:true,destination,x:p.x,y:p.y});
  }catch(e:any){console.error('World respawn',e);ack({ok:false,error:e.message||'Respawn failed'});}finally{p.busy=false;}
 });
 socket.on('world:v3:move',async (body:any,ack:any)=>{
  if(typeof ack!=='function')return;
  const p=live.get(pid);
  if(!p||controllers.get(pid)!==socket.id)return ack({ok:false,reason:'Movement controller unavailable'});
  const now=Date.now();
  const reject=(reason:string)=>ack({ok:true,accepted:false,x:p.x,y:p.y,reason});
  if(mounted(pid))return reject("Caravan traveling");
   if(p.dead)return reject('Character defeated');
   if(p.combat||p.busy)return reject('Combat active');
  if(now-lastMessage<50)return reject('Rate limit');lastMessage=now;
  const {x,y}=body||{};
  if(typeof x!=='number'||typeof y!=='number'||!Number.isFinite(x)||!Number.isFinite(y))return reject('Invalid coordinates');
  try{
   const elapsed=Math.max(0,Math.min(1000,now-creditAt));
   creditAt=now;
   movementCredit=Math.min(personalMounts.has(pid)?332:252,movementCredit+(personalMounts.has(pid)?320:240)*elapsed/1000);
   if(Math.hypot(x-p.x,y-p.y)>movementCredit+0.001)return reject('Speed limit');
   if(!geo.segmentValid(p.x,p.y,x,y))return reject('Blocked terrain');
   const moved=Math.hypot(x-p.x,y-p.y);
   if(moved>0){cancelRecall();movementCredit=Math.max(0,movementCredit-moved);p.x=x;p.y=y;p.at=now;p.regionId=geo.region(x,y).id;p.dirty=true;moveSpatial(pid,x,y,false,!personalMounts.has(pid)&&body?.sprinting===true,personalMounts.has(pid));}
   ack({ok:true,accepted:true,x:p.x,y:p.y,regionId:p.regionId});
  }catch(e){console.error('World v3 movement',e);ack({ok:false,reason:'Movement unavailable'});}
 });
 socket.on('world:v3:combat-ended',async (ack:any)=>{
  if(typeof ack!=='function')return;const p=live.get(pid);if(!p||controllers.get(pid)!==socket.id||p.busy)return ack({ok:false});
  try{const [[row]]:any=await db.query('SELECT p.hpoints,p.level,pc.id AS encounter FROM players p LEFT JOIN player_creatures pc ON pc.player_id=p.id WHERE p.id=?',[pid]);if(!row||row.encounter||Number(row.hpoints)<=0)return ack({ok:false});p.combat=false;p.level=Number(row.level);p.at=Date.now();ack({ok:true,level:p.level});}catch(e){ack({ok:false});}
 });
 socket.on('disconnect',()=>{
  if(controllers.get(pid)!==socket.id)return;
  personalMounts.delete(pid);unwatchCreatures(pid,socket);
  leaveSpatial(pid,socket);controllers.delete(pid);travelSockets.delete(pid);const p=live.get(pid);
  if(p)void checkpoint(pid,p).catch(e=>console.error('World disconnect checkpoint',e));
 });
}
export default router;
