import { randomUUID } from 'crypto';
type Sprig={id:number;kind:'leaf'|'bud'|'wilted';x:number;y:number};
export type HerbSession={id:string;phase:'harvesting'|'won'|'lost';round:number;score:number;started:number;target:'leaf'|'bud';sprigs:Sprig[];lastGrade:string};
function next(s:HerbSession,now:number){s.started=now;s.target=Math.random()<.5?'leaf':'bud';const kinds:Sprig['kind'][]=['leaf','bud','wilted','wilted',s.target];for(let i=kinds.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[kinds[i],kinds[j]]=[kinds[j],kinds[i]];}s.sprigs=kinds.map((kind,id)=>({id,kind,x:32+id*64,y:45+Math.random()*45}));}
export function createHerb(now=Date.now()):HerbSession{const s:HerbSession={id:randomUUID(),phase:'harvesting',round:0,score:0,started:now,target:'leaf',sprigs:[],lastGrade:''};next(s,now);return s;}
function finish(s:HerbSession,good:boolean,now:number){s.score+=Number(good);s.round++;s.lastGrade=good?'Clean harvest':'Damaged sprig';if(s.round===3)s.phase='won';else next(s,now);}
export function advanceHerb(s:HerbSession,now=Date.now()){if(s.phase==='harvesting'&&now-s.started>=5000)finish(s,false,now);}
export function herbAction(s:HerbSession,msg:any,now=Date.now()){if(s.phase!=='harvesting')return;if(msg.action==='cancel'){s.phase='lost';return;}if(msg.action!=='pluck'||msg.round!==s.round||now-s.started<300)return;if(now-s.started>=5000){advanceHerb(s,now);return;}const sprig=s.sprigs.find(p=>p.id===msg.sprig);if(sprig)finish(s,sprig.kind===s.target,now);}
export function herbView(s:HerbSession,now=Date.now()){const {started,...rest}=s;return {...rest,elapsed:Math.max(0,now-started)};}
export function herbQuality(s:HerbSession,level:number,required:number){return .7*s.score/3+.3*Math.max(0,Math.min(1,.5+(level-required)/20));}
