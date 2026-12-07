import { db } from "../../db/index";
import { emitPlayerStatePatch } from "../../network/socketServer";
import { getFinalPlayerStats } from "../players/playerService";
import {
  getPotionCooldownRemainingMs,
  getPotionCooldownSnapshot,
  startPotionCooldown,
  type CombatPotionSlot,
} from "./potionCooldownService";

export async function getEquippedCombatPotions(playerId: number) {
  const [[player]]: any = await db.query(
    `SELECT
       equip_potion_hp_inventory_id AS hpInv,
       equip_potion_sp_inventory_id AS spInv
     FROM players
     WHERE id = ?`,
    [playerId],
  );

  async function loadPotion(
    inventoryId: number | null,
    expectedTarget: "hp" | "sp",
  ) {
    if (!inventoryId) return null;

    const [[row]]: any = await db.query(
      `SELECT
         inv.inventory_id AS inventoryId,
         inv.quantity AS qty,
         i.id AS item_id,
         i.name,
         i.icon,
         i.type,
         i.effect_target,
         i.effect_value,
         i.effect_type,
         i.description,
         i.is_combat
       FROM inventory inv
       JOIN items i ON i.id = inv.item_id
       WHERE inv.inventory_id = ?
         AND inv.player_id = ?
       LIMIT 1`,
      [inventoryId, playerId],
    );

    if (!row || Number(row.qty) <= 0) return null;
    if (String(row.type) !== "potion") return null;
    if (Number(row.is_combat) !== 1) return null;
    if (String(row.effect_target).toLowerCase() !== expectedTarget) return null;
    return row;
  }

  const health = await loadPotion(player?.hpInv ?? null, "hp");
  const mana = await loadPotion(player?.spInv ?? null, "sp");

  if (!health && player?.hpInv) {
    await db.query(
      `UPDATE players SET equip_potion_hp_inventory_id = NULL WHERE id = ?`,
      [playerId],
    );
  }
  if (!mana && player?.spInv) {
    await db.query(
      `UPDATE players SET equip_potion_sp_inventory_id = NULL WHERE id = ?`,
      [playerId],
    );
  }

  return {
    health,
    mana,
    cooldowns: getPotionCooldownSnapshot(playerId),
  };
}

export async function useEquippedCombatPotion(playerId: number, slot: CombatPotionSlot) {
  const column = slot === "health" ? "equip_potion_hp_inventory_id" : "equip_potion_sp_inventory_id";
  const conn = await db.getConnection();
  try {
    const stats = await getFinalPlayerStats(playerId);
    if (!stats) return {ok:false,status:404,error:"Player not found"};
    await conn.beginTransaction();
    const [[p]]:any = await conn.query(`SELECT hpoints,spoints,${column} AS inventoryId FROM players WHERE id=? FOR UPDATE`,[playerId]);
    const fail = async (error:string,status=400) => {await conn.rollback();return {ok:false,status,error};};
    if (!p || Number(p.hpoints)<=0) return await fail("Cannot use potion while defeated");
    if (getPotionCooldownRemainingMs(playerId,slot)>0) return await fail("cooldown",429);
    const [[item]]:any=await conn.query(`SELECT inv.quantity,i.name,i.effect_value,i.effect_target,i.type,i.is_combat FROM inventory inv JOIN items i ON i.id=inv.item_id WHERE inv.inventory_id=? AND inv.player_id=? FOR UPDATE`,[p.inventoryId,playerId]);
    if(!item||Number(item.quantity)<=0||item.type!=="potion"||Number(item.is_combat)!==1||item.effect_target!==(slot==="health"?"hp":"sp"))return await fail("No valid potion equipped");
    const hp=Number(p.hpoints),sp=Number(p.spoints),maxHp=Number(stats.maxhp),maxSp=Number(stats.maxspoints),amount=Math.max(0,Number(item.effect_value)||0);
    const nextHp=slot==="health"?Math.min(maxHp,hp+amount):hp,nextSp=slot==="mana"?Math.min(maxSp,sp+amount):sp;
    const restored=slot==="health"?nextHp-hp:nextSp-sp;
    if(restored<=0)return await fail("Resource already full");
    await conn.query("UPDATE players SET hpoints=?,spoints=? WHERE id=?",[nextHp,nextSp,playerId]);
    const depleted=Number(item.quantity)===1;
    if(depleted){await conn.query(`UPDATE players SET ${column}=NULL WHERE id=?`,[playerId]);await conn.query("DELETE FROM inventory WHERE inventory_id=? AND player_id=?",[p.inventoryId,playerId]);}
    else await conn.query("UPDATE inventory SET quantity=quantity-1 WHERE inventory_id=? AND player_id=?",[p.inventoryId,playerId]);
    await conn.commit();startPotionCooldown(playerId,slot);
    emitPlayerStatePatch(playerId,{hpoints:nextHp,maxhp:maxHp,spoints:nextSp,maxspoints:maxSp});
    return {ok:true,log:`Used ${item.name} and restored ${restored}`,playerHP:nextHp,playerSP:nextSp,restored,depleted,cooldownMs:20_000};
  } catch(e){await conn.rollback();throw e;} finally{conn.release();}
}
