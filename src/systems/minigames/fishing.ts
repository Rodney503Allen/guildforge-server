// Server-owned simulation. Clients send actions, never scores or rewards.
import { randomUUID } from 'crypto';
export type FishingSession = {id:string;phase:'waiting'|'bite'|'reeling'|'won'|'lost';biteAt:number;deadline:number;last:number;started:number;tension:number;progress:number;holding:boolean;outside:number;strain:number;slack:number;resistance:number;reason:string};
export function createFishing(now=Date.now()):FishingSession {return {id:randomUUID(),phase:'waiting',biteAt:now+2000+Math.random()*3000,deadline:0,last:now,started:0,tension:48,progress:0,holding:false,outside:0,strain:0,slack:0,resistance:.85+Math.random()*.3,reason:''};}
export function advanceFishing(s:FishingSession,now=Date.now()) {
 if(s.phase==='waiting'&&now>=s.biteAt){s.phase='bite';s.deadline=now+1800;}
 if(s.phase==='bite'&&now>s.deadline){s.phase='lost';s.reason='The fish slipped off the hook.';}
 if(s.phase==='reeling'){
  const dt=Math.min(.4,Math.max(0,(now-s.last)/1000));const age=(now-s.started)/1000;
  const pull=(Math.sin(age*2.4)+.5*Math.sin(age*4.7))*5*s.resistance;
  s.tension=Math.max(0,Math.min(100,s.tension+dt*((s.holding?32:-28)+pull)));
  const safe=s.tension>=22&&s.tension<=80;
  if(!safe)s.outside+=dt;
  s.strain=s.tension>=94?s.strain+dt:Math.max(0,s.strain-dt*2);
  s.slack=s.tension<=6?s.slack+dt:Math.max(0,s.slack-dt*2);
  if(safe)s.progress=Math.min(100,s.progress+dt*(s.holding?25:9)/s.resistance);
  else s.progress=Math.max(0,s.progress-dt*3);
  if(s.strain>=.8||s.slack>=1.3||age>22){s.phase='lost';s.reason=s.strain>=.8?'The line snapped.':'The fish escaped.';}
  else if(s.progress>=100)s.phase='won';
 }
 s.last=now;
}
export function fishingAction(s:FishingSession,action:string,now=Date.now()){
 advanceFishing(s,now);
 if(action==='cancel'){s.phase='lost';s.reason='Fishing cancelled.';return;}
 if(action==='hook'&&s.phase==='bite'){s.phase='reeling';s.started=now;s.last=now;}
 else if(action==='hold'&&s.phase==='reeling')s.holding=true;
 else if(action==='release')s.holding=false;
}
export function fishingView(s:FishingSession){return {id:s.id,phase:s.phase,tension:s.tension,progress:s.progress,reason:s.reason};}
