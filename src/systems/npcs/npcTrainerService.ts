import {db} from '../../db/index';
import {trainNextSpellRank,learnSpellTalent,SpellProgressionError} from '../spells/spellProgressionService';
import {advanceTutorial,TutorialStep} from '../quests/tutorialService';
import type {NPCService} from './npcServiceRegistry';
export async function npcTrainer(pid:number,_s:NPCService,raw:any={},check?:()=>void){
 let message=''; let error='';
 await advanceTutorial(pid,TutorialStep.VISIT_TRAINER,TutorialStep.LEARN_FIRST_SPELL);
 if(raw.action){
  const id=Number(raw.id); if(!Number.isSafeInteger(id)||id<=0)throw Error('Invalid ability or talent');
  check?.();
  try {if(raw.action==='train'){const r=await trainNextSpellRank(pid,id);message=`Spell advanced to Rank ${r.newRank}.`;if(r.newRank===1)await advanceTutorial(pid,TutorialStep.LEARN_FIRST_SPELL,TutorialStep.EQUIP_FIRST_SPELL);}else if(raw.action==='talent'){await learnSpellTalent(pid,id);message='Talent learned.';}else throw Error('Invalid trainer action');}catch(e){if(e instanceof SpellProgressionError)error=e.message;else throw e;}
 }
 const [[player]]:any=await db.query('SELECT level,skill_points FROM players WHERE id=?',[pid]);if(!player)throw Error('Player not found');
  const [spells]: any = await db.query(
      `
  SELECT
    s.*,
    d.name AS discipline_name,
    d.slug AS discipline_slug
  FROM players p
  JOIN disciplines d
    ON d.class_id = p.class_id
  AND d.is_active = 1
  JOIN spells s
    ON s.discipline_id = d.id
  WHERE p.id = ?
  ORDER BY d.display_order ASC, s.level ASC, s.name ASC
  `,
  [pid]
  );

  const [knownRows]: any = await db.query(
    `
      SELECT spell_id, skill_level
      FROM player_spells
      WHERE player_id = ?
    `,
    [pid]
  );

  const knownRanks = new Map<number, number>();

  for (const row of knownRows) {
    knownRanks.set(
      Number(row.spell_id),
      Math.max(1, Number(row.skill_level) || 1)
    );
  }

  const [rankRows]: any = await db.query(
    `
      SELECT
        sr.spell_id,
        sr.spell_rank,
        sr.required_level,
        sr.skill_point_cost
      FROM players p
      JOIN disciplines d
        ON d.class_id = p.class_id
       AND d.is_active = 1
      JOIN spells s
        ON s.discipline_id = d.id
      JOIN spell_ranks sr
        ON sr.spell_id = s.id
      WHERE p.id = ?
    `,
    [pid]
  );

  const rankDefinitions = new Map<string, any>();

  for (const row of rankRows) {
    rankDefinitions.set(
      `${Number(row.spell_id)}:${Number(row.spell_rank)}`,
      row
    );
  }

  const [talentRows]: any = await db.query(
    `
      SELECT
        st.id,
        st.spell_id,
        st.name,
        st.description,
        st.required_level,
        st.required_spell_rank,
        st.skill_point_cost,
        st.tier,
        st.position,
        st.choice_group,
        st.prerequisite_talent_id,
        CASE
          WHEN pst.talent_id IS NULL THEN 0
          ELSE 1
        END AS selected
      FROM players p
      JOIN disciplines d
        ON d.class_id = p.class_id
       AND d.is_active = 1
      JOIN spells s
        ON s.discipline_id = d.id
      JOIN spell_talents st
        ON st.spell_id = s.id
       AND st.is_active = 1
      LEFT JOIN player_spell_talents pst
        ON pst.player_id = p.id
       AND pst.talent_id = st.id
      WHERE p.id = ?
      ORDER BY
        st.spell_id,
        st.tier,
        st.position,
        st.id
    `,
    [pid]
  );


 const points=Number(player.skill_points),level=Number(player.level);
 const selected=new Set<number>(talentRows.filter((t:any)=>Number(t.selected)===1).map((t:any)=>Number(t.id)));
 return {kind:'trainer',points,level,message,error,spells:spells.map((s:any)=>{const rank=knownRanks.get(Number(s.id))??0;const next=rankDefinitions.get(`${s.id}:${rank+1}`);const reason=rank>=3?'Mastered':!next?'Rank unavailable':level<Number(next.required_level)?`Requires level ${next.required_level}`:points<Number(next.skill_point_cost)?'Not enough skill points':'';return {id:s.id,name:s.name,description:s.description,icon:s.icon,discipline:s.discipline_name,rank,next,reason,ranks:rankRows.filter((r:any)=>Number(r.spell_id)===Number(s.id)),talents:talentRows.filter((t:any)=>Number(t.spell_id)===Number(s.id)).map((t:any)=>({...t,reason:selected.has(Number(t.id))?'Learned':rank<Number(t.required_spell_rank)?`Requires rank ${t.required_spell_rank}`:level<Number(t.required_level)?`Requires level ${t.required_level}`:t.prerequisite_talent_id!=null&&!selected.has(Number(t.prerequisite_talent_id))?'Requires previous talent':t.choice_group&&talentRows.some((u:any)=>Number(u.spell_id)===Number(t.spell_id)&&u.choice_group===t.choice_group&&selected.has(Number(u.id)))?'Alternative selected':points<Number(t.skill_point_cost)?'Not enough skill points':''}))};})};
}
