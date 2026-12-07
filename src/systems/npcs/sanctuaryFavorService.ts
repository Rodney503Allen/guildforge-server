import { db } from "../../db/index";

export type SanctuaryRank = {
  rank_level: number; name: string; min_divinity: number;
  heal_discount: number; restore_discount: number; revive_discount: number;
};
const toNumber = (v: unknown) => Number(v) || 0;

export async function getFavorStatus(playerId: number) {
  const [ranksRaw]: any = await db.query(
    `SELECT rank_level,name,min_divinity,heal_discount,restore_discount,revive_discount
     FROM sanctuary_ranks ORDER BY min_divinity ASC`
  );
  const ranks: SanctuaryRank[] = ranksRaw.map((r: any) => ({
    rank_level: toNumber(r.rank_level), name: String(r.name), min_divinity: toNumber(r.min_divinity),
    heal_discount: toNumber(r.heal_discount),restore_discount: toNumber(r.restore_discount),
    revive_discount: toNumber(r.revive_discount)
  }));
  if (!ranks.length) throw new Error("SANCTUARY_RANKS_NOT_CONFIGURED");
  const [[row]]: any = await db.query(
    `SELECT divinity FROM sanctuary_reputation WHERE player_id=?`, [playerId]
  );
  const favor = toNumber(row?.divinity);
  const rank = [...ranks].reverse().find(r => favor >= r.min_divinity) || ranks[0];
  const nextRank = ranks.find(r => r.min_divinity > favor) || null;
  const progress = nextRank
    ? Math.min(100, Math.max(0, Math.floor(100 * (favor - rank.min_divinity) /
      (nextRank.min_divinity - rank.min_divinity))))
    : 100;
  return { favor, rank, nextRank, progress, ranks };
}

export async function getDonatableRelics(playerId: number) {
  const [rows]: any = await db.query(
    `SELECT i.id AS item_id, i.name, i.description, i.icon,
       i.effect_value AS favor_per_item,
       COALESCE(SUM(inv.quantity),0) AS owned
     FROM items i
     LEFT JOIN inventory inv ON inv.item_id=i.id
       AND inv.player_id=? AND inv.player_item_id IS NULL AND inv.equipped=0
     WHERE i.item_type='sacred_relic'
       AND i.effect_type='sanctuary_favor'
       AND i.effect_value BETWEEN 1 AND 100
     GROUP BY i.id,i.name,i.description,i.icon,i.effect_value
     ORDER BY i.effect_value ASC,i.id`, [playerId]
  );
  return rows.map((r: any) => ({ ...r, item_id: toNumber(r.item_id),
    favor_per_item: toNumber(r.favor_per_item), owned: toNumber(r.owned) }));
}

export async function donateRelics(playerId: number, itemId: number, quantity: number) {
  if (!Number.isSafeInteger(playerId) || playerId < 1 ||
      !Number.isSafeInteger(itemId) || itemId < 1 ||
      !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 9999) {
    throw new Error("INVALID_DONATION");
  }
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    // Lock player row first: serializes all Sanctuary donations for this player.
    const [[player]]: any = await conn.query(
      `SELECT id FROM players WHERE id=? FOR UPDATE`, [playerId]
    );
    if (!player) throw new Error("PLAYER_NOT_FOUND");
    const [[item]]: any = await conn.query(
      `SELECT id,name,effect_value FROM items
       WHERE id=? AND item_type='sacred_relic' AND effect_type='sanctuary_favor'
         AND effect_value BETWEEN 1 AND 100`, [itemId]
    );
    if (!item) throw new Error("NOT_A_SANCTUARY_RELIC");

    const [stacks]: any = await conn.query(
      `SELECT inventory_id,quantity FROM inventory
       WHERE player_id=? AND item_id=? AND player_item_id IS NULL AND equipped=0
       ORDER BY inventory_id FOR UPDATE`, [playerId,itemId]
    );
    const available = stacks.reduce((total: number, s: any) => total + toNumber(s.quantity),0);
    if (available < quantity) throw new Error("INSUFFICIENT_RELICS");
    let remaining = quantity;
    for (const stack of stacks) {
      if (remaining === 0) break;
      const take = Math.min(remaining,toNumber(stack.quantity));
      if (take <= 0) continue;
      if (take === toNumber(stack.quantity)) {
        await conn.query(`DELETE FROM inventory WHERE inventory_id=? AND player_id=?`, [stack.inventory_id,playerId]);
      } else {
        await conn.query(`UPDATE inventory SET quantity=quantity-?
                          WHERE inventory_id=? AND player_id=?`, [take,stack.inventory_id,playerId]);
      }
      remaining -= take;
    }
    if (remaining !== 0) throw new Error("DONATION_INVENTORY_MISMATCH");
    const gained = quantity * toNumber(item.effect_value);
    await conn.query(
      `INSERT INTO sanctuary_reputation(player_id,divinity) VALUES(?,?)
       ON DUPLICATE KEY UPDATE divinity=divinity+VALUES(divinity)`, [playerId,gained]
    );
    // source_key NULL allows multiple legitimate donations under the existing unique index.
    await conn.query(
      `INSERT INTO sanctuary_divinity_log(player_id,amount,source_type,source_key)
       VALUES(?,?,'donation',NULL)`, [playerId,gained]
    );
    await conn.commit();
    return { itemName: String(item.name), quantity, gained };
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally { conn.release(); }
}
