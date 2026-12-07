import {npcTrainer} from './npcTrainerService';
import {caravan} from '../world/worldV3Caravans';
import {npcSanctuary} from './npcSanctuaryService';
import {npcQuest} from './npcQuestService';
import {merchant} from './npcShopService';
export type NPCService={id:number,type:string,label:string,config:Record<string,unknown>};
type Handler=(playerId:number,service:NPCService,raw?:any,check?:()=>void)=>Promise<object>;
const handlers=new Map<string,Handler>();
export function registerNPCService(type:string,handler:Handler){if(handlers.has(type))throw Error('Duplicate NPC service '+type);handlers.set(type,handler);}
export function npcServiceReady(type:string){return handlers.has(type);}
export async function executeNPCService(pid:number,service:NPCService,raw?:any,check?:()=>void){const handler=handlers.get(service.type);if(!handler)throw Error('Service not connected yet');return handler(pid,service,raw,check);}
registerNPCService('dialogue',async (_pid,s)=>({text:String(s.config.text??'Greetings, traveler.')}));

registerNPCService('merchant',merchant);
registerNPCService('quest',npcQuest);

registerNPCService('sanctuary',npcSanctuary);

registerNPCService('caravan',caravan);

registerNPCService('trainer',npcTrainer);
