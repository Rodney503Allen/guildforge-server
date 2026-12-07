import { Router } from 'express';
import { nextScene,chooseScene,deliverSceneEvents,storyFlags } from '../systems/quests/questEventService';
const router=Router();
function pid(req:any){return Number(req.session?.playerId)||0;}
router.get('/quest-events/next',async(req,res)=>{
 if(!pid(req))return res.status(401).json({error:'not_logged_in'});
 try {await deliverSceneEvents(pid(req));return res.json({scene:await nextScene(pid(req))});}
 catch(e){console.error('quest-events/next',e);return res.status(500).json({error:'scene_load_failed'});}
});
router.post('/quest-events/choose',async(req,res)=>{
 if(!pid(req))return res.status(401).json({error:'not_logged_in'});
 try {const result=await chooseScene(pid(req),String(req.body?.sceneKey||''),Number(req.body?.choiceId));return res.json(result);}
 catch(e:any){const m=String(e?.message||'');if(['INVALID_ID','INVALID_CHOICE','SCENE_NOT_ACTIVE','SCENE_VERSION_CHANGED','NEXT_NODE_MISSING'].includes(m))return res.status(409).json({error:m});console.error('quest-events/choose',e);return res.status(500).json({error:'scene_choice_failed'});}
});
router.get('/quest-events/flags',async(req,res)=>{
 if(!pid(req))return res.status(401).json({error:'not_logged_in'});
 try{return res.json({flags:await storyFlags(pid(req))});}catch(e){console.error(e);return res.status(500).json({error:'flags_failed'});}
});
export default router;
