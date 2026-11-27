/** Material quality is stored on inventory stacks, never in the item ID. */
export type MaterialQuality = 0 | 1 | 2;
export const QUALITY_NAMES = ['blemished','standard','pristine'] as const;
export type GradeCounts = [number, number, number];
export function parseCounts(raw: unknown, needed: number): GradeCounts {
  if (!Array.isArray(raw) || raw.length !== 3 || !Number.isSafeInteger(needed) || needed < 1) throw new Error('invalid_material_selection');
  const counts = raw.map(Number);
  if (counts.some(v => !Number.isSafeInteger(v) || v < 0 || v > needed) || counts.reduce((a,b)=>a+b,0) !== needed) throw new Error('invalid_material_selection');
  return counts as GradeCounts;
}
export function qualityBonus(parts: {counts: GradeCounts; graded: boolean}[]): number {
  let weighted = 0, total = 0;
  for (const part of parts) if (part.graded) {
    weighted += (part.counts[2] - part.counts[0]) * 20;
    total += part.counts.reduce((a,b)=>a+b,0);
  }
  return total ? weighted / total : 0;
}
export async function gradedBaseIds(conn:any, ids:number[]):Promise<Set<number>> {
  if (!ids.length) return new Set();
  const [rows]:any = await conn.query(`SELECT DISTINCT base_item_id FROM crafting_material_grades WHERE base_item_id IN (?)`,[ids]);
  return new Set(rows.map((r:any)=>Number(r.base_item_id)));
}
export async function consumeQualityStacks(conn:any, pid:number, itemId:number, counts:GradeCounts, graded:boolean):Promise<boolean> {
  const [stacks]:any = await conn.query(`SELECT inventory_id, quantity, material_quality FROM inventory WHERE player_id=? AND item_id=? AND equipped=0 AND player_item_id IS NULL ORDER BY material_quality, inventory_id FOR UPDATE`,[pid,itemId]);
  const desired = graded ? counts : [0,counts[1],0];
  for (let q=0;q<3;q++) if (stacks.filter((s:any)=>Number(s.material_quality)===q).reduce((sum:number,s:any)=>sum+Number(s.quantity),0)<desired[q]) return false;
  for (let q=0;q<3;q++) {
    let remaining=desired[q];
    for (const s of stacks) {
      if (!remaining) break;
      if (Number(s.material_quality)!==q) continue;
      const take=Math.min(remaining,Number(s.quantity));
      if (take===Number(s.quantity)) await conn.query('DELETE FROM inventory WHERE inventory_id=?',[s.inventory_id]);
      else await conn.query('UPDATE inventory SET quantity=quantity-? WHERE inventory_id=?',[take,s.inventory_id]);
      remaining-=take;
    }
  }
  return true;
}
