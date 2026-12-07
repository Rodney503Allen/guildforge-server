import type { Socket } from 'socket.io';
type Entity = {id:number,name:string,level:number,pclass:string,x:number,y:number,mounted?:boolean,sprinting?:boolean,personalMount?:boolean};
type Entry = {entity:Entity,socket:Socket,cell:string,seen:Map<number,string>};
const cells=new Map<string,Set<number>>(), entries=new Map<number,Entry>();
const SIZE=1024,RADIUS=1536;
const cell=(x:number,y:number)=>`${Math.floor(x/SIZE)},${Math.floor(y/SIZE)}`;
function unlink(e:Entry){const s=cells.get(e.cell);s?.delete(e.entity.id);if(!s?.size)cells.delete(e.cell);}
export function leaveSpatial(id:number,socket:Socket){const e=entries.get(id);if(e?.socket!==socket)return;unlink(e);entries.delete(id);}
export function joinSpatial(entity:Entity,socket:Socket){const old=entries.get(entity.id);if(old){unlink(old);if(old.socket!==socket)old.socket.emit('world:v3:replaced');}const e={entity,socket,cell:cell(entity.x,entity.y),seen:new Map<number,string>()};entries.set(entity.id,e);let s=cells.get(e.cell);if(!s)cells.set(e.cell,s=new Set());s.add(entity.id);}
export function moveSpatial(id:number,x:number,y:number,mounted?:boolean,sprinting?:boolean,personalMount?:boolean){const e=entries.get(id);if(!e)return;const next=cell(x,y);if(next!==e.cell){unlink(e);e.cell=next;let s=cells.get(next);if(!s)cells.set(next,s=new Set());s.add(id);}if(personalMount!==undefined)e.entity.personalMount=personalMount;e.entity.x=x;e.entity.y=y;if(mounted!==undefined)e.entity.mounted=mounted;if(sprinting!==undefined)e.entity.sprinting=sprinting;else if(mounted)e.entity.sprinting=false;}
setInterval(()=>{for(const e of entries.values()){
 const {x,y,id}=e.entity;const next=new Map<number,string>(),upserts:Entity[]=[],removed:number[]=[];
 for(let i=Math.floor((x-RADIUS)/SIZE);i<=Math.floor((x+RADIUS)/SIZE);i++)for(let j=Math.floor((y-RADIUS)/SIZE);j<=Math.floor((y+RADIUS)/SIZE);j++)for(const other of cells.get(`${i},${j}`)||[]){if(other===id)continue;const p=entries.get(other)?.entity;if(!p||Math.hypot(p.x-x,p.y-y)>RADIUS)continue;const signature=JSON.stringify(p);next.set(other,signature);if(e.seen.get(other)!==signature)upserts.push({...p});}
 for(const other of e.seen.keys())if(!next.has(other))removed.push(other);
 // Reliable deltas: dropping a removal or initial snapshot would leave ghosts.
 if(upserts.length||removed.length)e.socket.emit('world:v3:nearby',{upserts,removed});e.seen=next;
}},100).unref();

export function recallVisual(id:number,phase:string){const e=entries.get(id);if(!e)return;const {x,y}=e.entity;for(const q of entries.values())if(Math.hypot(q.entity.x-x,q.entity.y-y)<=RADIUS)q.socket.emit("world:v3:soul-fx",{id,phase,x,y,self:q.entity.id===id});}

export function worldTradeEligible(a:number,b:number){
 const x=entries.get(a),y=entries.get(b);
 return !!x&&!!y&&x.socket.connected&&y.socket.connected&&!x.entity.mounted&&!y.entity.mounted&&!x.entity.personalMount&&!y.entity.personalMount&&x.socket.data.tradeEligible?.()===true&&y.socket.data.tradeEligible?.()===true&&Math.hypot(x.entity.x-y.entity.x,x.entity.y-y.entity.y)<=150;
}

export function worldPartyPosition(pid:number){const e=entries.get(pid);return e?.socket.connected?{x:e.entity.x,y:e.entity.y}:null;}
