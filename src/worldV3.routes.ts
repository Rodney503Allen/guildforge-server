import {trips,mounted} from './worldV3Caravans';
import {watchCreatures,unwatchCreatures} from "./worldV3Creatures";
import type { Socket } from "socket.io";
import {joinSpatial,moveSpatial,leaveSpatial} from "./worldV3Spatial";
import express from "express";
import path from "path";
import { readFile } from "fs/promises";
import { db } from "./db";
const geo = require(path.join(process.cwd(), "public/world-v3/geometry.js"));
const router = express.Router();
// Single-process live state; SQL is a periodic checkpoint, not a movement bus.
type Live = {name:string,level:number,pclass:string,x:number,y:number,at:number,regionId:number,dirty:boolean,savedAt:number,saving?:Promise<void>, combat?:boolean, busy?:boolean, distance?:number, gap?:number};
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
setInterval(()=>{for(const [pid,t] of trips){const p=live.get(pid),socket=travelSockets.get(pid);if(!p||!socket?.connected)continue;let budget=72;while(budget>0&&t.points.length){const q=t.points[0],d=Math.hypot(q.x-p.x,q.y-p.y),step=Math.min(d,budget),x=d?p.x+(q.x-p.x)*step/d:q.x,y=d?p.y+(q.y-p.y)*step/d:q.y;if(!geo.segmentValid(p.x,p.y,x,y)){trips.delete(pid);break;}p.x=x;p.y=y;p.at=Date.now();p.regionId=geo.region(x,y).id;p.dirty=true;budget-=step;if(step===d)t.points.shift();}if(!t.points.length)trips.delete(pid);moveSpatial(pid,p.x,p.y,mounted(pid));socket.emit('world:v3:caravan-position',{x:p.x,y:p.y,mounted:mounted(pid)});if(!mounted(pid))void checkpoint(pid,p).catch(console.error);}},100).unref();
export function registerWorldV3Socket(socket:Socket){
 const pid=Number(socket.data.playerId);
 let lastMessage=0;
 let movementCredit=0, creditAt=0;
 socket.on('world:v3:join',async (ack:any)=>{
  if(typeof ack!=='function')return;
  const p=live.get(pid);if(!p)return ack({ok:false,reason:'Load world first'});
  if(p.busy)return ack({ok:false,reason:'Encounter pending; retry'});
  try { const [[row]]:any=await db.query('SELECT p.hpoints,pc.id AS encounter FROM players p LEFT JOIN player_creatures pc ON pc.player_id=p.id WHERE p.id=?',[pid]); if(!row||Number(row.hpoints)<=0)return ack({ok:false,reason:'Character defeated; visit death page'});p.combat=!!row.encounter; } catch(e){return ack({ok:false,reason:'Unable to check combat'});}
  controllers.set(pid,socket.id);travelSockets.set(pid,socket);p.at=Date.now();movementCredit=12;creditAt=p.at;
  joinSpatial({id:pid,name:p.name,level:p.level,pclass:p.pclass,x:p.x,y:p.y,mounted:mounted(pid)},socket);
  watchCreatures(pid,socket,()=>p);
  ack({ok:true,x:p.x,y:p.y,regionId:p.regionId,combat:p.combat,mounted:mounted(pid)});
 });
 socket.on('world:v3:move',async (body:any,ack:any)=>{
  if(typeof ack!=='function')return;
  const p=live.get(pid);
  if(!p||controllers.get(pid)!==socket.id)return ack({ok:false,reason:'Movement controller unavailable'});
  const now=Date.now();
  const reject=(reason:string)=>ack({ok:true,accepted:false,x:p.x,y:p.y,reason});
  if(mounted(pid))return reject("Caravan traveling");
   if(p.combat||p.busy)return reject('Combat active');
  if(now-lastMessage<50)return reject('Rate limit');lastMessage=now;
  const {x,y}=body||{};
  if(typeof x!=='number'||typeof y!=='number'||!Number.isFinite(x)||!Number.isFinite(y))return reject('Invalid coordinates');
  try{
   const elapsed=Math.max(0,Math.min(1000,now-creditAt));
   creditAt=now;
   movementCredit=Math.min(252,movementCredit+240*elapsed/1000);
   if(Math.hypot(x-p.x,y-p.y)>movementCredit+0.001)return reject('Speed limit');
   if(!geo.segmentValid(p.x,p.y,x,y))return reject('Blocked terrain');
   const moved=Math.hypot(x-p.x,y-p.y);
   if(moved>0){movementCredit=Math.max(0,movementCredit-moved);p.x=x;p.y=y;p.at=now;p.regionId=geo.region(x,y).id;p.dirty=true;moveSpatial(pid,x,y,false,body?.sprinting===true);}
   ack({ok:true,accepted:true,x:p.x,y:p.y,regionId:p.regionId});
  }catch(e){console.error('World v3 movement',e);ack({ok:false,reason:'Movement unavailable'});}
 });
 socket.on('world:v3:combat-ended',async (ack:any)=>{
  if(typeof ack!=='function')return;const p=live.get(pid);if(!p||controllers.get(pid)!==socket.id||p.busy)return ack({ok:false});
  try{const [[row]]:any=await db.query('SELECT p.hpoints,p.level,pc.id AS encounter FROM players p LEFT JOIN player_creatures pc ON pc.player_id=p.id WHERE p.id=?',[pid]);if(!row||row.encounter||Number(row.hpoints)<=0)return ack({ok:false});p.combat=false;p.level=Number(row.level);p.at=Date.now();ack({ok:true,level:p.level});}catch(e){ack({ok:false});}
 });
 socket.on('disconnect',()=>{
  if(controllers.get(pid)!==socket.id)return;
  unwatchCreatures(pid,socket);
  leaveSpatial(pid,socket);controllers.delete(pid);travelSockets.delete(pid);const p=live.get(pid);
  if(p)void checkpoint(pid,p).catch(e=>console.error('World disconnect checkpoint',e));
 });
}
export default router;
