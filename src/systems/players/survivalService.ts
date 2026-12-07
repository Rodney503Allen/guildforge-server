import { db } from "../../db/index";

export type SurvivalRecipe = "kindling" | "campfire_kit";
const RECIPES: Record<SurvivalRecipe, { name: string; logs: number; kindling: number; output: string }> = {
  kindling: { name: "Kindling", logs: 1, kindling: 0, output: "Kindling" },
  campfire_kit: { name: "Campfire Kit", logs: 1, kindling: 1, output: "Campfire Kit" },
};

async function itemId(conn: any, name: string): Promise<number> {
  const [rows]: any = await conn.query("SELECT id FROM items WHERE name=? AND category='material' LIMIT 1", [name]);
  if (!rows.length) throw new Error(`Survival item ${name} is missing. Run the migration.`);
  return Number(rows[0].id);
}

// Accept actual log materials (including wood-type logs), but never Resin or other wood materials.
async function takeLogs(conn: any, playerId: number, count: number) {
  const [rows]: any = await conn.query(`SELECT inv.inventory_id, inv.quantity FROM inventory inv
    JOIN items i ON i.id=inv.item_id WHERE inv.player_id=? AND inv.quantity>0
    AND i.category='material' AND i.item_type IN ('wood','log') AND LOWER(TRIM(i.name)) LIKE '% log' ORDER BY inv.inventory_id FOR UPDATE`, [playerId]);
  if (rows.reduce((n: number, r: any) => n + Number(r.quantity), 0) < count) throw new Error("Not enough logs (any wood type qualifies).");
  let remaining=count;
  for (const row of rows) {
    if (!remaining) break;
    const take=Math.min(remaining, Number(row.quantity));
    await conn.query("UPDATE inventory SET quantity=quantity-? WHERE inventory_id=?", [take,row.inventory_id]);
    await conn.query("DELETE FROM inventory WHERE inventory_id=? AND quantity=0", [row.inventory_id]);
    remaining-=take;
  }
}

async function takeItem(conn: any, playerId: number, id: number, count: number) {
  const [rows]: any = await conn.query("SELECT inventory_id, quantity FROM inventory WHERE player_id=? AND item_id=? AND quantity>0 ORDER BY inventory_id FOR UPDATE", [playerId,id]);
  if (rows.reduce((n: number,r:any)=>n+Number(r.quantity),0)<count) throw new Error("Not enough Kindling.");
  let remaining=count;
  for (const row of rows) {
    if (!remaining) break;
    const take=Math.min(remaining,Number(row.quantity));
    await conn.query("UPDATE inventory SET quantity=quantity-? WHERE inventory_id=?",[take,row.inventory_id]);
    await conn.query("DELETE FROM inventory WHERE inventory_id=? AND quantity=0",[row.inventory_id]);
    remaining-=take;
  }
}

async function grantItem(conn:any, playerId:number, id:number) {
  const [rows]:any=await conn.query("SELECT inventory_id FROM inventory WHERE player_id=? AND item_id=? AND equipped=0 ORDER BY inventory_id LIMIT 1 FOR UPDATE",[playerId,id]);
  if(rows.length) await conn.query("UPDATE inventory SET quantity=quantity+1 WHERE inventory_id=?",[rows[0].inventory_id]);
  else await conn.query("INSERT INTO inventory (player_id,item_id,quantity,equipped) VALUES (?,?,1,0)",[playerId,id]);
}

export async function getSurvivalInventory(playerId:number) {
  const [rows]:any=await db.query(`SELECT i.name, i.item_type, SUM(inv.quantity) AS qty FROM inventory inv JOIN items i ON i.id=inv.item_id
    WHERE inv.player_id=? AND inv.quantity>0 AND ((i.category='material' AND i.item_type IN ('wood','log') AND LOWER(TRIM(i.name)) LIKE '% log') OR i.name IN ('Kindling','Campfire Kit'))
    GROUP BY i.id,i.name,i.item_type`,[playerId]);
  return {logs:rows.filter((r:any)=>['wood','log'].includes(String(r.item_type)) && / log$/i.test(String(r.name).trim())).reduce((n:number,r:any)=>n+Number(r.qty),0),
    kindling:rows.filter((r:any)=>r.name==='Kindling').reduce((n:number,r:any)=>n+Number(r.qty),0),
    kits:rows.filter((r:any)=>r.name==='Campfire Kit').reduce((n:number,r:any)=>n+Number(r.qty),0)};
}

export async function craftSurvivalItem(playerId:number, recipeKey:string) {
  // Enforce the three-second craft duration server-side before taking inventory locks.
  await new Promise<void>((resolve) => setTimeout(resolve, 3000));
  if (!Object.prototype.hasOwnProperty.call(RECIPES,recipeKey)) throw new Error("Unknown Survival recipe.");
  const recipe=RECIPES[recipeKey as SurvivalRecipe];
  const conn:any=await db.getConnection();
  try {
    await conn.beginTransaction();
    const [players]:any=await conn.query("SELECT hpoints FROM players WHERE id=? FOR UPDATE",[playerId]);
    if (!players.length || Number(players[0].hpoints)<=0) throw new Error("You cannot craft while dead.");
    const [enemies]:any=await conn.query("SELECT id FROM player_creatures WHERE player_id=? LIMIT 1",[playerId]);
    if (enemies.length) throw new Error("You cannot craft during combat.");
    const outputId=await itemId(conn,recipe.output);
    if (recipe.logs) await takeLogs(conn,playerId,recipe.logs);
    if (recipe.kindling) await takeItem(conn,playerId,await itemId(conn,'Kindling'),recipe.kindling);
    await grantItem(conn,playerId,outputId);
    await conn.query(`INSERT INTO player_professions (player_id,profession_id,level,experience)
      SELECT ?,p.id,1,0 FROM professions p WHERE p.name='Survival'
      ON DUPLICATE KEY UPDATE experience=experience+1`,[playerId]);
    await conn.commit();
    return {name:recipe.name};
  } catch(e) { await conn.rollback(); throw e; } finally {conn.release();}
}

// Caller must have an open transaction. The fire and kit consumption commit together.
export async function consumeCampfireKit(conn:any, playerId:number) {
  const id=await itemId(conn,'Campfire Kit');
  const [rows]:any=await conn.query("SELECT inventory_id,quantity FROM inventory WHERE player_id=? AND item_id=? AND quantity>0 ORDER BY inventory_id LIMIT 1 FOR UPDATE",[playerId,id]);
  if(!rows.length) throw new Error("You need a Campfire Kit to start or refresh a fire.");
  await conn.query("UPDATE inventory SET quantity=quantity-1 WHERE inventory_id=?",[rows[0].inventory_id]);
  await conn.query("DELETE FROM inventory WHERE inventory_id=? AND quantity=0",[rows[0].inventory_id]);
}

// Consume one actual tree log (not Resin) within the caller's transaction.
export async function consumeCampfireLog(conn:any, playerId:number) {
  await takeLogs(conn, playerId, 1);
}
