import express from "express";
import { publishWorldChat } from "../network/socketServer";
import { db } from "../db/index";
import { getInventory } from "../systems/inventory/inventoryService";

const router = express.Router();

let nextChatId = Date.now() * 1000;
const MAX_CHAT_LENGTH = 240;
const MAX_LINKED_ITEMS = 4;

function cleanLinkedIds(value: any): number[] {
  if (!Array.isArray(value)) return [];

  return [
    ...new Set(
      value
        .map(Number)
        .filter(
          id =>
            Number.isInteger(id) &&
            id > 0
        )
    )
  ].slice(0, MAX_LINKED_ITEMS);
}

// Resolve Relic metadata independently of the inventory view so chat always
// sends the same unique-effect information as the character page.
async function enrichRelicItems<T extends any>(items: T[]): Promise<T[]> {
  const ids = [...new Set(items.filter((item: any) =>
    String(item.rarity || "").toLowerCase() === "relic" &&
    Number.isInteger(Number(item.player_item_id)) && Number(item.player_item_id) > 0
  ).map((item: any) => Number(item.player_item_id)))];
  if (!ids.length) return items;
  const [rows]: any = await db.query(
    `SELECT pi.id AS player_item_id, ir.name AS relic_name,
            ir.icon AS relic_icon, ir.affix_name AS relic_affix_name,
            ir.affix_description AS relic_affix_description
       FROM player_items pi
       JOIN item_relics ir ON ir.id = pi.relic_id
      WHERE pi.id IN (${ids.map(() => "?").join(",")})`, ids
  );
  const byId = new Map((rows || []).map((r: any) => [Number(r.player_item_id), r]));
  return items.map((item: any) => {
    const relic: any = byId.get(Number(item.player_item_id));
    return relic ? {
      ...item,
      name: relic.relic_name || item.name,
      icon: relic.relic_icon || item.icon,
      relic_affix_name: relic.relic_affix_name || null,
      relic_affix_description: relic.relic_affix_description || null
    } : item;
  });
}

function buildItemSnapshot(item: any) {
  return {
    inventoryId: Number(item.id),
    itemId:
      item.item_id != null
        ? Number(item.item_id)
        : null,
    playerItemId:
      item.player_item_id != null
        ? Number(item.player_item_id)
        : null,

    name: String(
      item.name || "Unknown Item"
    ),
    category:
      item.category || null,
    itemType:
      item.item_type || null,
    slot:
      item.slot || null,
    armorWeight:
      item.armor_weight || null,
    weaponClass:
      item.weapon_class || null,

    value:
      item.value != null
        ? Number(item.value)
        : null,
    quantity:
      Math.max(
        1,
        Number(item.quantity) || 1
      ),
    icon:
      item.icon || null,
    rarity:
      item.rarity || "common",
    description:
      item.description || null,
    relicAffixName: item.relic_affix_name || null,
    relicAffixDescription: item.relic_affix_description || null,

    itemLevel:
      item.item_level != null
        ? Number(item.item_level)
        : null,
    baseAttack:
      item.base_attack != null
        ? Number(item.base_attack)
        : null,
    baseDefense:
      item.base_defense != null
        ? Number(item.base_defense)
        : null,
    attackSpeedMs:
      item.attack_speed_ms != null && Number(item.attack_speed_ms) > 0
        ? Number(item.attack_speed_ms)
        : String(item.slot || "").toLowerCase() === "weapon"
          ? 6000
          : null,

    rollJson:
      Array.isArray(item.roll_json)
        ? item.roll_json
        : []
  };
}

// =======================
// FETCH WORLD CHAT
// =======================
router.get("/api/chat/world", (req, res) => {
  if (!(req.session as any)?.playerId) return res.status(401).json({error: "Not logged in"});
  return res.json([]);
});

// =======================
// LINKABLE INVENTORY
// =======================
router.get(
  "/api/chat/linkable-items",
  async (req, res) => {
    try {
      const pid =
        Number(
          (req.session as any)
            ?.playerId
        );

      if (!pid) {
        return res
          .status(401)
          .json({
            error: "Not logged in"
          });
      }

      const inventory =
        await enrichRelicItems(await getInventory(pid));

      return res.json(
        inventory.map(
          buildItemSnapshot
        )
      );
    } catch (err) {
      console.error(
        "Chat linkable inventory failed:",
        err
      );

      return res
        .status(500)
        .json({
          error: "server_error"
        });
    }
  }
);

// =======================
// POST WORLD MESSAGE
// =======================
router.post(
  "/api/chat/world",
  async (req, res) => {
    const pid =
      Number(
        (req.session as any)
          ?.playerId
      );

    const message =
      String(
        req.body?.message || ""
      ).trim();

    const linkedInventoryIds =
      cleanLinkedIds(
        req.body?.linkedInventoryIds
      );

    if (!pid) {
      return res
        .status(401)
        .json({
          error: "Not logged in"
        });
    }

    if (
      !message &&
      linkedInventoryIds.length === 0
    ) {
      return res
        .status(400)
        .json({
          error: "Empty message"
        });
    }

    const cleanMessage =
      message.substring(
        0,
        MAX_CHAT_LENGTH
      );

    try {
      const [[player]]: any =
        await db.query(
          `
            SELECT p.name, COALESCE(a.image_url, '/images/avatars/default_adventurer.webp') AS portrait_url
            FROM players p LEFT JOIN avatars a ON a.id = p.equipped_avatar_id AND a.is_active = 1
            WHERE p.id = ?
            LIMIT 1
          `,
          [pid]
        );

      if (!player) {
        return res
          .status(404)
          .json({
            error:
              "Player not found"
          });
      }

      const inventory =
        linkedInventoryIds.length ? await enrichRelicItems(await getInventory(pid)) : [];

      const inventoryById =
        new Map(
          inventory.map(
            item => [
              Number(item.id),
              item
            ]
          )
        );

      const linkedItems =
        linkedInventoryIds.map(
          id =>
            inventoryById.get(id)
        );

      if (
        linkedItems.some(
          item => !item
        )
      ) {
        return res
          .status(400)
          .json({
            error:
              "One or more linked items are no longer in your inventory."
          });
      }

      const chatId = ++nextChatId;
      const payload = {
        id: chatId, player_id: pid, player_name: player.name,
        portrait_url: player.portrait_url, message: cleanMessage,
        created_at: new Date().toISOString(),
        item_links: linkedItems.map((item, index) => ({id: index, index, item: buildItemSnapshot(item)}))
      };
      publishWorldChat(chatId, pid, cleanMessage || linkedItems.map(item => `[${item?.name || "Item"}]`).join(" "), payload);
      return res.json({success: true, chatId, message: payload});
    } catch (err) {
      console.error(
        "World chat send failed:",
        err
      );

      return res
        .status(500)
        .json({
          error: "server_error"
        });
    }
  }
);

export default router;
