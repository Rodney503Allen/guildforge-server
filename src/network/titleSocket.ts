import type { Server, Socket } from "socket.io";
import { db } from "../db/index";
const active = new Map<number, any>();
const pending = new Map<number, Promise<any>>();
async function equipped(pid:number) {
 const [[row]]:any=await db.query(`SELECT t.id,t.name,t.rarity FROM player_equipped_titles e JOIN titles t ON t.id=e.title_id WHERE e.player_id=?`,[pid]);
 return row||null;
}
async function collection(pid:number,io:Server) {
 const existing=pending.get(pid); if(existing)return existing;
 const work=(async()=>{
 const [rows]:any=await db.query(`SELECT t.*, pt.title_id IS NOT NULL AS unlocked,
 CASE t.requirement_type WHEN 'level' THEN p.level WHEN 'creature_kills' THEN COALESCE(b.kill_count,0)
 WHEN 'total_kills' THEN (SELECT COALESCE(SUM(k.kill_count),0) FROM player_bestiary_creatures k WHERE k.player_id=p.id) ELSE 0 END AS progress
 FROM titles t JOIN players p ON p.id=? LEFT JOIN player_titles pt ON pt.player_id=p.id AND pt.title_id=t.id
 LEFT JOIN player_bestiary_creatures b ON b.player_id=p.id AND b.creature_id=t.target_id ORDER BY t.id`,[pid]);
 for(const r of rows)if(!r.unlocked&&r.requirement_type!=='manual'&&Number(r.progress)>=Number(r.required_amount)){
 const [result]:any=await db.query('INSERT IGNORE INTO player_titles(player_id,title_id) VALUES (?,?)',[pid,r.id]);r.unlocked=1;
 if(result.affectedRows)io.to('player:'+pid).emit('titles:unlocked',{name:r.name,rarity:r.rarity});
 }
 return rows;
 })();pending.set(pid,work);try{return await work;}finally{pending.delete(pid);}
}
export function registerTitleSocket(io:Server,socket:Socket){
 const pid=Number(socket.data.playerId);let busy=false,last=0;
 const sync=async()=>{const title=await equipped(pid);if(!socket.connected)return;active.set(pid,title);io.emit('titles:update',{playerId:pid,title});};
 void sync().catch(e=>console.error('Title sync',e));
 socket.on('titles:list',async(ack:any)=>{if(typeof ack!=='function')return;if(busy||Date.now()-last<300)return ack({ok:false,error:'Please retry'});busy=true;last=Date.now();try{const titles=await collection(pid,io);const title=await equipped(pid);ack({ok:true,titles,equipped:title,playerId:pid});}catch(e){console.error('Title list',e);ack({ok:false,error:'Titles unavailable'});}finally{busy=false;}});
 socket.on('titles:snapshot',(ack:any)=>{if(typeof ack==='function')ack({playerId:pid,rows:Array.from(active,([playerId,title])=>({playerId,title}))});});
 socket.on('titles:equip',async(id:unknown,ack:any)=>{if(typeof ack!=='function')return;if(busy||Date.now()-last<300)return ack({ok:false,error:'Please retry'});busy=true;last=Date.now();try{
 if(id===null)await db.query('DELETE FROM player_equipped_titles WHERE player_id=?',[pid]);
 else {if(typeof id!=='number'||!Number.isSafeInteger(id)||id<=0)return ack({ok:false,error:'Invalid title'});
 const [[owned]]:any=await db.query('SELECT title_id FROM player_titles WHERE player_id=? AND title_id=?',[pid,id]);if(!owned)return ack({ok:false,error:'Title not unlocked'});
 await db.query('INSERT INTO player_equipped_titles(player_id,title_id) VALUES (?,?) ON DUPLICATE KEY UPDATE title_id=VALUES(title_id)',[pid,id]);}
 await sync();ack({ok:true,equipped:await equipped(pid)});
 }catch(e){console.error('Title equip',e);ack({ok:false,error:'Unable to equip title'});}finally{busy=false;}});
 const timer=setInterval(()=>{if(socket.connected&&io.sockets.adapter.rooms.get('player:'+pid)?.values().next().value===socket.id)void collection(pid,io).catch(e=>console.error('Title progress',e));},30000);timer.unref();
 socket.on('disconnect',()=>{clearInterval(timer);if(!io.sockets.adapter.rooms.get('player:'+pid)?.size){active.delete(pid);io.emit('titles:update',{playerId:pid,title:null});}});
}
