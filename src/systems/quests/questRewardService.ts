import { addItemWithConn, addPlayerItemToInventoryWithConn } from "../inventory/inventoryService";
import { generateLootFromBaseItem, type LootRarity } from "../inventory/lootGenerator";
import { db } from "../../db/index";

export async function resolveQuestItems(pid:number, raw:any, conn:any=db) {
  const entries=raw==null?[]:typeof raw==='string'?JSON.parse(raw):raw;
  if(!Array.isArray(entries)||entries.length>30) throw Error('Invalid quest reward configuration');
  const [[player]]:any=await conn.query('SELECT c.slug FROM players p LEFT JOIN classes c ON c.id=p.class_id WHERE p.id=?',[pid]);
  const result=[];
  for(const entry of entries){
    const e=entry.byClass?entry.byClass[String(player?.slug||'').toLowerCase()]:entry;
    if(!e) throw Error('Missing class quest reward');
    const quantity=e.quantity??1;
    if(!Number.isSafeInteger(quantity)||quantity<1||quantity>100) throw Error('Invalid reward quantity');
    if(e.baseItemId!=null){
      const rarity=e.rarity??'base', itemLevel=e.itemLevel;
      if(!Number.isSafeInteger(e.baseItemId)||e.baseItemId<1||!Number.isSafeInteger(itemLevel)||itemLevel<1||!['base','dormant','awakened','empowered','transcendent'].includes(rarity)) throw Error('Invalid equipment reward');
      const [[b]]:any=await conn.query('SELECT name,icon FROM item_bases WHERE id=? AND is_active=1 AND required_level<=? AND max_level>=?',[e.baseItemId,itemLevel,itemLevel]);
      if(!b) throw Error('Quest equipment unavailable');
      result.push({baseItemId:e.baseItemId,itemLevel,rarity:rarity as LootRarity,quantity,name:(rarity==='base'?'':rarity[0].toUpperCase()+rarity.slice(1)+' ')+b.name,icon:b.icon});
    }else{
      const quality=e.materialQuality??1;
      if(!Number.isSafeInteger(e.itemId)||e.itemId<1||![0,1,2].includes(quality)) throw Error('Invalid item reward');
      const [[i]]:any=await conn.query('SELECT name,icon FROM items WHERE id=?',[e.itemId]);
      if(!i) throw Error('Quest reward item unavailable');
      result.push({itemId:e.itemId,materialQuality:quality as 0|1|2,quantity,name:i.name,icon:i.icon});
    }
  }
  return result;
}
export async function grantQuestItems(conn:any,pid:number,qid:number,raw:any){
  if(raw==null)return [];
  await conn.query('SELECT id FROM players WHERE id=? FOR UPDATE',[pid]);
  await conn.query('SELECT inventory_id FROM inventory WHERE player_id=? FOR UPDATE',[pid]);
  const items=await resolveQuestItems(pid,raw,conn);
  for(const e of items){
    if(e.baseItemId!=null){
      for(let i=0;i<e.quantity;i++){
        const saved=await generateLootFromBaseItem({playerId:pid,baseItemId:e.baseItemId,itemLevel:e.itemLevel!,rarityOverride:e.rarity,sourceType:'quest',sourceId:qid,isClaimed:true,conn});
        if(!saved)throw Error('Quest equipment unavailable');
        await addPlayerItemToInventoryWithConn(conn,pid,saved.playerItemId);
      }
    }else await addItemWithConn(conn,pid,e.itemId!,e.quantity,e.materialQuality);
  }
  const [[cap]]:any=await conn.query("SELECT COALESCE(i.inventory_slots,0) AS bonus FROM inventory inv JOIN items i ON i.id=inv.item_id WHERE inv.player_id=? AND inv.equipped=1 AND i.slot='backpack' LIMIT 1",[pid]);
  const [[used]]:any=await conn.query('SELECT COUNT(*) AS used FROM inventory WHERE player_id=? AND equipped=0 AND quantity>0',[pid]);
  if(Number(used.used)>20+Math.max(0,Number(cap?.bonus||0)))throw Error('Inventory full. Free up space and turn in the quest again.');
  return items;
}
