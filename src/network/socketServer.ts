// src/socketServer.ts

import type { Server as HttpServer } from "http";
import {
  Server as SocketIOServer,
  type Socket,
} from "socket.io";

import { registerTitleSocket } from "./titleSocket";
import { registerWorldV3Socket } from "../routes/worldV3.routes";
import { registerTradeSocket } from "./tradeSocket";
import { registerPlayerSocket } from "./playerSocket";
import { registerPartySocket } from "./partySocket";
import { registerHuntSocket } from "./huntSocket";
import { registerCombatSocket } from "./combatSocket";
import { registerDungeonSocket } from "./dungeonSocket";

import {
  onPlayerStatePatch,
  onPlayerLevelUp,
} from "../systems/players/playerStateEvents";

let io: SocketIOServer | null = null;
const cosmeticStates = new Map<number, Record<string, string | number>>();
const cosmeticOptions: Record<string, string[]> = {
 masks: ["Off", "Celestial Visage", "Void Visage", "Phantom Mask", "Infernal Mask", "Frost Visage", "Storm Visage", "Arcane Mask", "Bloodmoon Mask", "Astral Visage", "Eclipse Mask"],
 mounts: ['Iron Vanguard','Astral Disc','Divine Ascension','Verdant Glider'],
 recall: ['Default','Divine Ascension','Infernal Departure','Void Passage','Stormstep','Frozen Departure','Gravebound Recall'],
 elemental: ["Off", "Celestial Neon", "Celestial Dark Fantasy", "Celestial Sacred Geometry", "Celestial Clockwork", "Celestial Spectral", "Celestial Crystalline", "Celestial Ink & Shadow", "Celestial Cosmic", "Celestial Gothic Stained Glass", "Celestial Ancient Relic"],
 footprints: ['Off','Ember Trail','Frost Trail','Nature Trail','Storm Trail','Void Trail','Divine Trail','Astral Trail','Bloodmoon Trail','Arcane Trail','Soulfire Trail'],
 halos: ['Off','Divine Halo','Void Halo'],
 wings: ['Off','Celestial Wings — Simple','Celestial Wings — Moderate','Celestial Wings — Extravagant','Void Wings — Simple','Void Wings — Moderate','Void Wings — Extravagant','Demonic Wings — Simple','Demonic Wings — Moderate','Demonic Wings — Extravagant'],
 familiars: ['Off','Blades of the Eternal','Celestial Constellation','Runes of Ascension','Astral Eclipse']
};
function validateCosmetics(raw: any) {
 if (!raw || typeof raw !== 'object' || ![0,5,10].includes(raw.tier) || typeof raw.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(raw.color)) return null;
 const config: Record<string,string|number> = {tier:raw.tier,color:raw.color};
 for (const [key, options] of Object.entries(cosmeticOptions)) {const value=key==='masks'?(raw[key]??'Off'):key==='recall'?(raw[key]??'Default'):key==='mounts'?(raw[key]??'Astral Disc'):raw[key];if (!options.includes(value)) return null;config[key]=value;}
 return config;
}

export function playerRoom(playerId: number) {
  return `player:${playerId}`;
}


/*
 * Lightweight world-presence broadcast.
 *
 * Movement remains authoritative in world.routes.ts. This event only tells
 * connected World clients that an authenticated player successfully moved.
 * Clients decide whether the player falls inside their current 11x11 buffer.
 */
export function isPlayerOnline(
  playerId: number
) {
  if (
    !io ||
    !Number.isInteger(playerId) ||
    playerId <= 0
  ) {
    return false;
  }

  const room =
    io.sockets.adapter.rooms.get(
      playerRoom(playerId)
    );

  return Boolean(
    room &&
    room.size > 0
  );
}

export function getOnlinePlayerIds() {
  if (!io) {
    return new Set<number>();
  }

  const online =
    new Set<number>();

  for (
    const [
      roomName,
      sockets
    ] of
    io.sockets.adapter.rooms
  ) {
    if (
      !roomName.startsWith(
        "player:"
      ) ||
      sockets.size <= 0
    ) {
      continue;
    }

    const playerId =
      Number(
        roomName.slice(
          "player:".length
        )
      );

    if (
      Number.isInteger(
        playerId
      ) &&
      playerId > 0
    ) {
      online.add(
        playerId
      );
    }
  }

  return online;
}

export function publishWorldPlayerMoved(payload: {
  playerId: number;
  name: string;
  level: number;
  x: number;
  y: number;
  partyMemberIds?: number[];
}) {
  if (!io) return;

  io.emit("world:player-moved", payload);
}

export function initializeSocketServer(
  server: HttpServer,
  sessionMiddleware: any,
) {
  if (io) {
    return io;
  }

  io = new SocketIOServer(server);

  // Allow Socket.IO's initial HTTP request to use the
  // same Express session as the rest of Guildforge.
  io.engine.use(sessionMiddleware);

  // Authenticate EVERY socket connection once here.
  io.use((socket, next) => {
    const playerId = Number(
      (socket.request as any).session?.playerId,
    );

    if (
      !Number.isInteger(playerId) ||
      playerId <= 0
    ) {
      return next(
        new Error("Not logged in."),
      );
    }

    socket.data.playerId = playerId;

    next();
  });


  /*
   * Forward service-level player state events to all
   * connected tabs belonging to that authenticated player.
   *
   * This keeps deep services independent of socketServer.ts
   * and avoids circular imports.
   */
  onPlayerStatePatch(
    (
      playerId,
      patch,
    ) => {
      emitPlayerStatePatch(
        playerId,
        patch,
      );
    },
  );


  /*
   * Level-up presentation event.
   * The client uses this for the existing banner + sound.
   */
  onPlayerLevelUp(
    (
      playerId,
      levelUp,
    ) => {
      emitToPlayer(
        playerId,
        "player:level-up",
        {
          levelUp,
        },
      );
    },
  );

  io.on("connection", socket => {
    const playerId = Number(
      socket.data.playerId,
    );

    // Every logged-in player automatically gets
    // their own private socket room.
    socket.join(playerRoom(playerId));
    socket.emit('world:cosmetics:snapshot', Array.from(cosmeticStates, ([playerId,config])=>({playerId,config})));
    let lastCosmeticUpdate=0;
    socket.on('world:cosmetics:set', (raw: unknown)=>{
      const config=validateCosmetics(raw);if(!config)return;
      const now=Date.now();if(now-lastCosmeticUpdate<150)return;lastCosmeticUpdate=now;
      cosmeticStates.set(playerId,config);
      io!.emit('world:cosmetics:update',{playerId,config});
    });

    /*
     * Presence is based on authenticated socket connectivity, not stale
     * database coordinates. A player with at least one connected tab is online.
     */
    io!.emit(
      "world:player-presence",
      {
        playerId,
        online: true,
      },
    );

    console.log(
      "Socket connected:",
      socket.id,
      "player:",
      playerId,
    );

    // Register feature-specific socket handlers.
    registerPlayerSocket(io!, socket);
    registerWorldV3Socket(socket);
    registerTitleSocket(io!, socket);
    registerTradeSocket(io!, socket);
    registerPartySocket(io!, socket);
    registerHuntSocket(io!, socket);
    registerCombatSocket(io!, socket);
    registerDungeonSocket(io!, socket);

    socket.on("disconnect", reason => {
      /*
       * Socket.IO has already removed this socket from its rooms when the
       * disconnect event fires. Only announce offline when no other tab/socket
       * for this authenticated player remains connected.
       */
      if (!isPlayerOnline(playerId)) {
        cosmeticStates.delete(playerId);
        io!.emit('world:cosmetics:update',{playerId,config:null});
        io!.emit(
          "world:player-presence",
          {
            playerId,
            online: false,
          },
        );
      }

      console.log(
        "Socket disconnected:",
        socket.id,
        "player:",
        playerId,
        "reason:",
        reason,
      );
    });
  });

  return io;
}

export function getSocketServer() {
  if (!io) {
    throw new Error(
      "Socket server has not been initialized.",
    );
  }

  return io;
}

export function emitToPlayer(
  playerId: number,
  event: string,
  payload?: any,
) {
  if (!io) return;

  if (
    !Number.isInteger(playerId) ||
    playerId <= 0
  ) {
    return;
  }

  io
    .to(playerRoom(playerId))
    .emit(event, payload);
}

export function emitPlayerStatePatch(
  playerId: number,
  patch: Record<string, any>,
) {
  if (!patch || typeof patch !== "object") {
    return;
  }

  emitToPlayer(
    playerId,
    "player:state",
    patch,
  );
}

export function publishWorldChat(chatId: number, playerId: number, message: string, payload?: any) {
  if (payload) io?.emit("world:chat-message", payload);
  io?.emit("world:chat-bubble", { playerId, message, chatId });
}
