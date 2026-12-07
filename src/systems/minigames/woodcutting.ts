import { randomUUID } from 'crypto';
export type WoodSession={id:string;phase:'chopping'|'won'|'lost';hits:number;score:number;started:number;center:number;width:number;speed:number;side:number;lastGrade:string};
const clamp=(n:number)=>Math.max(0,Math.min(1,n));
function next(s:WoodSession,now:number){s.started=now;s.center=.3+Math.random()*.4;s.width=.22+Math.random()*.12;s.speed=.65+Math.random()*.3;s.side=Math.random()<.5?-1:1;}
export function createWood(now=Date.now()):WoodSession{const s:WoodSession={id:randomUUID(),phase:'chopping',hits:0,score:0,started:now,center:0,width:0,speed:0,side:1,lastGrade:''};next(s,now);return s;}
export function woodCursor(s:WoodSession,now=Date.now()){const t=Math.max(0,now-s.started)/1000*s.speed%2;const p=t<=1?t:2-t;return s.side===1?p:1-p;}
function finish(s:WoodSession,score:number,now:number){s.score+=score;s.hits++;s.lastGrade=score===1?'Perfect':score>0?'Good':'Glancing';if(s.hits===3)s.phase='won';else next(s,now);}
export function advanceWood(s:WoodSession,now=Date.now()){if(s.phase==='chopping'&&now-s.started>=3500)finish(s,0,now);}
export function woodAction(s:WoodSession,action:string,now=Date.now()){if(s.phase!=='chopping')return;if(action==='cancel'){s.phase='lost';return;}if(now-s.started>=3500){advanceWood(s,now);return;}if(action!=='chop'||now-s.started<250)return;const d=Math.abs(woodCursor(s,now)-s.center);finish(s,d<=s.width*.22?1:d<=s.width*.5?.6:0,now);}
export function woodView(s:WoodSession,now=Date.now()){const {started,...rest}=s;return {...rest,elapsed:Math.max(0,now-started)};}
export function woodQuality(s:WoodSession,level:number,required:number){return clamp(.7*s.score/3+.3*clamp(.5+(level-required)/20));}
