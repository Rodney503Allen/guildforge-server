import express from "express";
import { getPuzzle, submitPuzzleAction } from "../systems/quests/puzzleService";
const router=express.Router();
function auth(req:any,res:any,next:any) { if (!req.session?.playerId) return res.status(401).json({error:'not_logged_in'}); next(); }
function fail(res:any,e:any) {const code=String(e?.message||'server_error');const status=code==='TOO_FAR_AWAY'||code==='QUEST_STEP_LOCKED'?403:code==='PUZZLE_NOT_FOUND'?404:code==='INVALID_ACTION'?400:500;if(status===500) console.error('Puzzle error',e);return res.status(status).json({error:code});}
router.get('/puzzles/:id',auth,async(req:any,res)=>{try {return res.json(await getPuzzle(Number(req.session.playerId),Number(req.params.id)));}catch(e){return fail(res,e);}});
router.post('/puzzles/:id/action',auth,async(req:any,res)=>{try {return res.json(await submitPuzzleAction(Number(req.session.playerId),Number(req.params.id),req.body?.symbol));}catch(e){return fail(res,e);}});
export default router;
