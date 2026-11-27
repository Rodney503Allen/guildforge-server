// Escort marker styling, installed once by the world renderer.
if (!document.getElementById('gf-escort-marker-style')) {
  const style = document.createElement('style');
  style.id = 'gf-escort-marker-style';
  style.textContent = `.tile{position:relative}.gf-escort-marker{position:absolute;left:50%;top:50%;transform:translate(-50%,-60%);z-index:35;pointer-events:none;display:flex;flex-direction:column;align-items:center;filter:drop-shadow(0 2px 3px #000)}.gf-escort-marker__icon{font-size:23px;line-height:1}.gf-escort-marker__name{font-size:9px;line-height:1.2;color:#fff;background:#18231de8;border:1px solid #a9d3ad;border-radius:4px;padding:1px 4px;white-space:nowrap;max-width:88px;overflow:hidden;text-overflow:ellipsis}`;
  document.head.appendChild(style);
}
// public/world.js

let pendingCombatEnemy = null;
let lastMoveDir = null;

// ✅ Movement cooldown
const MOVE_COOLDOWN_MS = 500;

// Visible world is 7x7, with two hidden buffer tiles on each side
// (11x11 loaded total) for seamless scrolling.
const WORLD_VIEW_RADIUS = 3;
const WORLD_VIEW_SIZE = 7;
const WORLD_BUFFER_RADIUS = 5;
const WORLD_BUFFER_SIZE = 11;
const WORLD_SCROLL_MS = 480; // Nearly matches the 500ms step cadence, reducing the idle gap.
let lastMoveAt = 0;
let moveLock = false;

let currentResourceNode = null;

let dungeonReadyCheck = null;
let dungeonReadySelfId = null;
let dungeonReadyPollTimer = null;
let dungeonReadyCountdownTimer = null;
let dungeonReadyBusy = false;
let dungeonReadyTransitioning = false;

let dungeonSocket = null;
let dungeonSocketBound = false;

let worldPresenceSocket = null;
let worldPresenceSocketBound = false;
let nearbyWorldPlayers = new Map();
const worldTileCache = new Map();
const worldObjectCache = new Map();
let successfulWorldMovesSincePlayerResync = 0;
const WORLD_PLAYER_RESYNC_EVERY_MOVES = 8;
let currentWorldPlayerPosition = null;

/*
 * Once a ready check resolves, never allow an older pending snapshot
 * for that same check to render again. This protects against an
 * in-flight REST poll finishing after the websocket completion event.
 */
const resolvedDungeonReadyCheckIds =
  new Set();

let dungeonReadyFetchGeneration =
  0;

// ==========================================
// PROCEDURAL WORLD VISUAL TEST
// ==========================================
// Enable only with /world?procedural=1. Normal /world rendering is untouched.
const PROCEDURAL_WORLD_TEST =
  new URLSearchParams(window.location.search).get("procedural") === "1";

// Lock this once we settle on Valewyn's permanent seed.
const VALEWYN_WORLD_SEED = 582941;

// One neutral road texture is shaped at render time from neighboring road tiles.
const PROCEDURAL_ROAD_ASSET =
  "/images/world/procedural/roads/road.webp";

const PROCEDURAL_BIOMES = {
  coastal: {
    terrains: new Set(["plains"]),
    ground: "/images/world/procedural/coastal-lowlands/ground.webp",
    decorations: [
      "/images/world/procedural/coastal-lowlands/grass-01.webp",
      "/images/world/procedural/coastal-lowlands/grass-02.webp",
      "/images/world/procedural/coastal-lowlands/rocks-01.webp",
      "/images/world/procedural/coastal-lowlands/rocks-02.webp",
      "/images/world/procedural/coastal-lowlands/flowers-01.webp",
      "/images/world/procedural/coastal-lowlands/shrub-01.webp",
      "/images/world/procedural/coastal-lowlands/driftwood-01.webp"
    ]
  },

  blackfen: {
    terrains: new Set(["swamp"]),
    ground: "/images/world/procedural/blackfen-marsh/ground.webp",
    decorations: [
      "/images/world/procedural/blackfen-marsh/reeds-01.webp",
      "/images/world/procedural/blackfen-marsh/mud-01.webp",
      "/images/world/procedural/blackfen-marsh/deadbranch-01.webp",
      "/images/world/procedural/blackfen-marsh/mushrooms-01.webp",
      "/images/world/procedural/blackfen-marsh/swamprock-01.webp",
      "/images/world/procedural/blackfen-marsh/deadshrub-01.webp"
    ]
  },

  greenreach: {
    terrains: new Set(["forest"]),
    ground: "/images/world/procedural/greenreach-wilds/ground.webp",
    decorations: [
      "/images/world/procedural/greenreach-wilds/fern-01.webp",
      "/images/world/procedural/greenreach-wilds/fern-02.webp",
      "/images/world/procedural/greenreach-wilds/mushrooms-01.webp",
      "/images/world/procedural/greenreach-wilds/leafpile-01.webp",
      "/images/world/procedural/greenreach-wilds/bush-01.webp",
      "/images/world/procedural/greenreach-wilds/sapling-01.webp",
      "/images/world/procedural/greenreach-wilds/stump-01.webp",
      "/images/world/procedural/greenreach-wilds/tree-01.webp"
    ]
  },

  water: {
    terrains: new Set(["void", "water"]),
    ground: "/images/world/procedural/water/water.webp",
    decorations: []
  }
};

function hashWorldCoordinate(x, y, channel = 0) {
  let h = VALEWYN_WORLD_SEED | 0;

  h = Math.imul(h ^ Math.imul(Number(x) | 0, 374761393), 668265263);
  h = Math.imul(h ^ Math.imul(Number(y) | 0, 1274126177), 2246822519);
  h = Math.imul(h ^ Math.imul(Number(channel) | 0, 3266489917), 668265263);

  h ^= h >>> 13;
  h = Math.imul(h, 1274126177);
  h ^= h >>> 16;

  return h >>> 0;
}

function seededWorldRandom(x, y, channel = 0) {
  return hashWorldCoordinate(x, y, channel) / 4294967296;
}

function getDirectProceduralBiomeKey(tile) {
  if (!tile) return null;

  const terrain = String(tile.terrain || "")
    .trim()
    .toLowerCase();

  for (const [key, config] of Object.entries(PROCEDURAL_BIOMES)) {
    if (config.terrains.has(terrain)) {
      return key;
    }
  }

  return null;
}

function getProceduralBiomeKey(tile, x = null, y = null, tileMap = null) {
  if (!tile) return null;

  const directBiome = getDirectProceduralBiomeKey(tile);
  if (directBiome) return directBiome;

  const terrain = String(tile.terrain || "")
    .trim()
    .toLowerCase();

  if (terrain !== "road") {
    return null;
  }

  // First try the road tile's own region metadata.
  const regionName = String(
    tile.region_name ??
    tile.region ??
    tile.regionName ??
    ""
  ).trim().toLowerCase();

  if (regionName.includes("blackfen")) return "blackfen";
  if (regionName.includes("greenreach") || regionName.includes("wilds")) {
    return "greenreach";
  }
  if (regionName.includes("coastal") || regionName.includes("lowlands")) {
    return "coastal";
  }

  // Some existing road rows do not carry a biome-style region name. In that
  // case, infer the road's underlying biome from the nearest non-road terrain
  // in the currently-rendered world buffer. This makes old road tiles work
  // without changing world_map data.
  if (tileMap && Number.isFinite(Number(x)) && Number.isFinite(Number(y))) {
    const cx = Number(x);
    const cy = Number(y);

    for (let radius = 1; radius <= 5; radius++) {
      const counts = new Map();

      for (let dx = -radius; dx <= radius; dx++) {
        const dy = radius - Math.abs(dx);
        const candidates = dy === 0
          ? [[cx + dx, cy]]
          : [[cx + dx, cy - dy], [cx + dx, cy + dy]];

        for (const [tx, ty] of candidates) {
          const candidate = tileMap[`${tx},${ty}`];
          const biomeKey = getDirectProceduralBiomeKey(candidate);
          if (!biomeKey) continue;
          counts.set(biomeKey, (counts.get(biomeKey) || 0) + 1);
        }
      }

      if (counts.size) {
        return [...counts.entries()]
          .sort((a, b) => b[1] - a[1])[0][0];
      }
    }
  }

  return null;
}

function isProceduralRoadTile(tile) {
  return String(tile?.terrain || "")
    .trim()
    .toLowerCase() === "road";
}

function getRoadConnections(x, y, tileMap) {
  const roadAt = (tx, ty) =>
    isProceduralRoadTile(tileMap?.[`${tx},${ty}`]);

  return {
    north: roadAt(x, y - 1),
    south: roadAt(x, y + 1),
    east: roadAt(x + 1, y),
    west: roadAt(x - 1, y)
  };
}

function shouldUseProceduralTile(tile, replaceSprite, x, y, tileMap) {
  return Boolean(
    PROCEDURAL_WORLD_TEST &&
    tile &&
    !replaceSprite &&
    getProceduralBiomeKey(tile, x, y, tileMap)
  );
}

function getProceduralAssetKind(src) {
  const file = String(src || "").split("/").pop()?.toLowerCase() || "";

  if (file.startsWith("grass-")) return "grass";
  if (file.startsWith("rocks-")) return "rocks";
  if (file.startsWith("flowers-")) return "flowers";
  if (file.startsWith("shrub-")) return "shrub";
  if (file.startsWith("driftwood-")) return "driftwood";
  if (file.startsWith("reeds-")) return "reeds";
  if (file.startsWith("mud-")) return "mud";
  if (file.startsWith("deadbranch-")) return "deadbranch";
  if (file.startsWith("mushrooms-")) return "mushrooms";
  if (file.startsWith("swamprock-")) return "swamprock";
  if (file.startsWith("deadshrub-")) return "deadshrub";
  if (file.startsWith("fern-")) return "fern";
  if (file.startsWith("leafpile-")) return "leafpile";
  if (file.startsWith("bush-")) return "bush";
  if (file.startsWith("sapling-")) return "sapling";
  if (file.startsWith("stump-")) return "stump";
  if (file.startsWith("tree-")) return "tree";

  return "default";
}

function getProceduralPropSize(x, y, src, channel) {
  const kind = getProceduralAssetKind(src);
  const roll = seededWorldRandom(x, y, channel);

  const ranges = {
    grass: [20, 30],
    flowers: [18, 27],
    rocks: [22, 34],
    shrub: [25, 36],
    driftwood: [27, 39],
    reeds: [22, 34],
    mud: [34, 52],
    deadbranch: [27, 41],
    mushrooms: [19, 29],
    swamprock: [23, 35],
    deadshrub: [27, 41],
    fern: [24, 36],
    leafpile: [25, 39],
    bush: [30, 44],
    sapling: [34, 49],
    stump: [27, 38],
    tree: [60, 84],
    default: [20, 32]
  };

  const [min, max] = ranges[kind] || ranges.default;
  return min + roll * (max - min);
}

function getSafeProceduralPosition(x, y, sizePercent, channelBase) {
  const padding = 5;
  const min = padding;
  const max = Math.max(min, 100 - sizePercent - padding);
  const span = Math.max(0, max - min);

  return {
    xPercent: min + seededWorldRandom(x, y, channelBase + 1) * span,
    yPercent: min + seededWorldRandom(x, y, channelBase + 2) * span
  };
}

function getTransitionBiomeKey(x, y, biomeKey, tileMap) {
  if (!tileMap || !biomeKey) return null;

  const counts = new Map();
  const distances = new Map();

  for (let oy = -BIOME_TRANSITION_RADIUS; oy <= BIOME_TRANSITION_RADIUS; oy++) {
    for (let ox = -BIOME_TRANSITION_RADIUS; ox <= BIOME_TRANSITION_RADIUS; ox++) {
      if (ox === 0 && oy === 0) continue;

      const tx = x + ox;
      const ty = y + oy;
      const candidate = tileMap[`${tx},${ty}`];
      const candidateBiome = getProceduralBiomeKey(candidate, tx, ty, tileMap);

      if (!candidateBiome || candidateBiome === biomeKey) continue;

      const distance = Math.hypot(ox, oy);
      counts.set(candidateBiome, (counts.get(candidateBiome) || 0) + 1);

      const currentBest = distances.get(candidateBiome) ?? Infinity;
      if (distance < currentBest) distances.set(candidateBiome, distance);
    }
  }

  if (!counts.size) return null;

  return [...counts.keys()].sort((a, b) => {
    const distanceDelta = (distances.get(a) ?? Infinity) - (distances.get(b) ?? Infinity);
    if (Math.abs(distanceDelta) > 0.001) return distanceDelta;
    return (counts.get(b) || 0) - (counts.get(a) || 0);
  })[0];
}

// Biome boundaries use a continuous world-space noise field. Because the
// sampled coordinates are global rather than tile-local, the mask continues
// cleanly from one tile into the next instead of restarting as a rectangle.
const BIOME_TRANSITION_RADIUS = 3;
const BIOME_TRANSITION_WIDTH = 1.65;
const BIOME_TRANSITION_MAX_MIX = 0.50;
const BIOME_TRANSITION_MASK_SIZE = 24;
const biomeTransitionMaskCache = new Map();

function smoothWorldNoiseStep(t) {
  const v = Math.max(0, Math.min(1, t));
  return v * v * (3 - 2 * v);
}

function lerpWorldNoise(a, b, t) {
  return a + (b - a) * t;
}

function valueWorldNoise2D(x, y, channel = 0) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = x0 + 1;
  const y1 = y0 + 1;

  const sx = smoothWorldNoiseStep(x - x0);
  const sy = smoothWorldNoiseStep(y - y0);

  const n00 = seededWorldRandom(x0, y0, channel);
  const n10 = seededWorldRandom(x1, y0, channel);
  const n01 = seededWorldRandom(x0, y1, channel);
  const n11 = seededWorldRandom(x1, y1, channel);

  const north = lerpWorldNoise(n00, n10, sx);
  const south = lerpWorldNoise(n01, n11, sx);

  return lerpWorldNoise(north, south, sy);
}

function getWorldTransitionNoise(worldX, worldY) {
  const broad = valueWorldNoise2D(
    worldX * 0.72,
    worldY * 0.72,
    9011
  );

  const detail = valueWorldNoise2D(
    worldX * 1.85,
    worldY * 1.85,
    9012
  );

  return broad * 0.68 + detail * 0.32;
}

function getNearbyOppositeBiomeCells(x, y, biomeKey, tileMap, targetBiomeKey = null) {
  const oppositeBiomeKey = targetBiomeKey || getTransitionBiomeKey(x, y, biomeKey, tileMap);
  if (!oppositeBiomeKey || !tileMap) return [];

  const cells = [];

  for (let oy = -BIOME_TRANSITION_RADIUS; oy <= BIOME_TRANSITION_RADIUS; oy++) {
    for (let ox = -BIOME_TRANSITION_RADIUS; ox <= BIOME_TRANSITION_RADIUS; ox++) {
      const tx = x + ox;
      const ty = y + oy;
      const neighbor = tileMap[`${tx},${ty}`];

      if (getProceduralBiomeKey(neighbor) === oppositeBiomeKey) {
        cells.push({ x: tx, y: ty });
      }
    }
  }

  return cells;
}

function distancePointToWorldTile(worldX, worldY, tileX, tileY) {
  const nearestX = Math.max(tileX, Math.min(worldX, tileX + 1));
  const nearestY = Math.max(tileY, Math.min(worldY, tileY + 1));
  const dx = worldX - nearestX;
  const dy = worldY - nearestY;
  return Math.hypot(dx, dy);
}

function getDistanceToOppositeBiome(worldX, worldY, oppositeCells) {
  let best = Infinity;

  for (const cell of oppositeCells) {
    const distance = distancePointToWorldTile(
      worldX,
      worldY,
      cell.x,
      cell.y
    );

    if (distance < best) {
      best = distance;
    }
  }

  return best;
}

function getBiomeTransitionStrength(x, y, biomeKey, tileMap, targetBiomeKey = null) {
  const oppositeCells = getNearbyOppositeBiomeCells(
    x,
    y,
    biomeKey,
    tileMap,
    targetBiomeKey
  );

  if (!oppositeCells.length) return 0;

  const centerX = x + 0.5;
  const centerY = y + 0.5;
  const distance = getDistanceToOppositeBiome(
    centerX,
    centerY,
    oppositeCells
  );

  const normalized = 1 - Math.min(1, distance / BIOME_TRANSITION_WIDTH);
  return smoothWorldNoiseStep(normalized);
}

function createBiomeTransitionMask(x, y, biomeKey, tileMap, targetBiomeKey = null) {
  const oppositeCells = getNearbyOppositeBiomeCells(
    x,
    y,
    biomeKey,
    tileMap,
    targetBiomeKey
  );

  if (!oppositeCells.length) {
    return null;
  }

  // Include the nearby biome layout in the cache key so editing the world map
  // cannot leave a stale transition mask behind during development.
  const signature = oppositeCells
    .map(cell => `${cell.x}:${cell.y}`)
    .sort()
    .join("|");

  const cacheKey = `${x},${y},${biomeKey},${targetBiomeKey || "auto"},${signature}`;
  const cached = biomeTransitionMaskCache.get(cacheKey);
  if (cached) return cached;

  const canvas = document.createElement("canvas");
  canvas.width = BIOME_TRANSITION_MASK_SIZE;
  canvas.height = BIOME_TRANSITION_MASK_SIZE;

  const context = canvas.getContext("2d", {
    alpha: true,
    willReadFrequently: false
  });

  if (!context) {
    return null;
  }

  const image = context.createImageData(
    BIOME_TRANSITION_MASK_SIZE,
    BIOME_TRANSITION_MASK_SIZE
  );

  for (let py = 0; py < BIOME_TRANSITION_MASK_SIZE; py++) {
    for (let px = 0; px < BIOME_TRANSITION_MASK_SIZE; px++) {
      const localX = (px + 0.5) / BIOME_TRANSITION_MASK_SIZE;
      const localY = (py + 0.5) / BIOME_TRANSITION_MASK_SIZE;
      const worldX = x + localX;
      const worldY = y + localY;

      const distance = getDistanceToOppositeBiome(
        worldX,
        worldY,
        oppositeCells
      );

      // Push/pull the blend line with continuous noise. This produces marsh
      // fingers, damp pockets, and surviving grass without square gradients.
      const noise = getWorldTransitionNoise(worldX, worldY);
      const noiseOffset = (noise - 0.5) * 0.72;
      const effectiveDistance = Math.max(0, distance + noiseOffset);

      const normalized = 1 - Math.min(
        1,
        effectiveDistance / BIOME_TRANSITION_WIDTH
      );

      const blend =
        smoothWorldNoiseStep(normalized) *
        BIOME_TRANSITION_MAX_MIX;

      const alpha = Math.round(blend * 255);
      const index = (py * BIOME_TRANSITION_MASK_SIZE + px) * 4;

      image.data[index] = 0;
      image.data[index + 1] = 0;
      image.data[index + 2] = 0;
      image.data[index + 3] = alpha;
    }
  }

  context.putImageData(image, 0, 0);
  const dataUrl = canvas.toDataURL("image/png");
  biomeTransitionMaskCache.set(cacheKey, dataUrl);

  return dataUrl;
}

function getGreenreachDensity(x, y) {
  const broad = valueWorldNoise2D(
    x * 0.22,
    y * 0.22,
    7341
  );

  const detail = valueWorldNoise2D(
    x * 0.58,
    y * 0.58,
    7342
  );

  return Math.max(
    0,
    Math.min(1, broad * 0.78 + detail * 0.22)
  );
}

function chooseGreenreachDecorationAsset(x, y, channelBase, density) {
  const base = "/images/world/procedural/greenreach-wilds/";
  const roll = seededWorldRandom(x, y, channelBase);

  // Clearings favor low forest-floor detail. Dense cells increasingly favor
  // bushes, saplings and full tree canopies.
  let weighted;

  if (density < 0.28) {
    weighted = [
      ["fern-01.webp", 10],
      ["fern-02.webp", 9],
      ["mushrooms-01.webp", 16],
      ["leafpile-01.webp", 20],
      ["stump-01.webp", 12],
      ["sapling-01.webp", 16],
      ["bush-01.webp", 10],
      ["tree-01.webp", 7]
    ];
  } else if (density < 0.58) {
    weighted = [
      ["fern-01.webp", 9],
      ["fern-02.webp", 9],
      ["mushrooms-01.webp", 9],
      ["leafpile-01.webp", 10],
      ["bush-01.webp", 16],
      ["sapling-01.webp", 15],
      ["stump-01.webp", 6],
      ["tree-01.webp", 26]
    ];
  } else {
    weighted = [
      ["fern-01.webp", 6],
      ["fern-02.webp", 6],
      ["mushrooms-01.webp", 5],
      ["leafpile-01.webp", 6],
      ["bush-01.webp", 18],
      ["sapling-01.webp", 16],
      ["stump-01.webp", 4],
      ["tree-01.webp", 39]
    ];
  }

  const total = weighted.reduce((sum, [, weight]) => sum + weight, 0);
  let cursor = roll * total;

  for (const [file, weight] of weighted) {
    cursor -= weight;
    if (cursor <= 0) return base + file;
  }

  return base + weighted[weighted.length - 1][0];
}

function chooseProceduralDecorationAsset(
  x,
  y,
  biomeKey,
  transitionStrength,
  channelBase,
  transitionBiomeKey = null,
  forestDensity = null
) {
  const primary = PROCEDURAL_BIOMES[biomeKey];
  const oppositeKey = transitionBiomeKey;
  const opposite = oppositeKey ? PROCEDURAL_BIOMES[oppositeKey] : null;

  // Opposite-biome props gradually appear throughout the same transition band
  // used by the ground mask instead of only on the single touching edge tile.
  const blendChance = opposite
    ? Math.min(0.46, transitionStrength * 0.46)
    : 0;

  const useOpposite =
    opposite &&
    transitionStrength > 0 &&
    seededWorldRandom(x, y, channelBase + 7) < blendChance;

  const selectedBiomeKey = useOpposite ? oppositeKey : biomeKey;
  const pool = useOpposite ? opposite.decorations : primary.decorations;

  if (selectedBiomeKey === "greenreach") {
    return chooseGreenreachDecorationAsset(
      x,
      y,
      channelBase,
      forestDensity ?? getGreenreachDensity(x, y)
    );
  }

  const assetRoll = seededWorldRandom(x, y, channelBase);
  const assetIndex = Math.min(
    pool.length - 1,
    Math.floor(assetRoll * pool.length)
  );

  return pool[assetIndex];
}

function generateProceduralTileVisuals(x, y, tile, replaceSprite, tileMap) {
  if (!shouldUseProceduralTile(tile, replaceSprite, x, y, tileMap)) {
    return null;
  }

  const biomeKey = getProceduralBiomeKey(tile, x, y, tileMap);
  const biome = PROCEDURAL_BIOMES[biomeKey];

  // Procedural /world?procedural=1 should use the same water artwork for
  // void tiles as the regular world renderer, but without generating any
  // land-style decorations, biome transitions, or road overlays.
  if (biomeKey === "water") {
    return {
      biomeKey,
      ground: biome.ground,
      transitionGround: null,
      transitionMask: null,
      transitionStrength: 0,
      decorations: [],
      road: false,
      roadConnections: null
    };
  }

  const isRoad = isProceduralRoadTile(tile);
  const roadConnections = isRoad
    ? getRoadConnections(x, y, tileMap)
    : null;

  const transitionBiomeKey = getTransitionBiomeKey(
    x,
    y,
    biomeKey,
    tileMap
  );

  const transitionStrength = getBiomeTransitionStrength(
    x,
    y,
    biomeKey,
    tileMap,
    transitionBiomeKey
  );

  const decorations = [];
  const forestDensity = biomeKey === "greenreach"
    ? getGreenreachDensity(x, y)
    : null;

  const decorationCountRoll = seededWorldRandom(x, y, 10);
  let decorationCount = 0;

  if (!isRoad) {
    if (biomeKey === "blackfen") {
      decorationCount = decorationCountRoll < 0.20
        ? 0
        : decorationCountRoll < 0.67
          ? 1
          : 2;
    } else if (biomeKey === "greenreach") {
      if (forestDensity < 0.24) {
        decorationCount = decorationCountRoll < 0.58 ? 0 : 1;
      } else if (forestDensity < 0.48) {
        decorationCount = decorationCountRoll < 0.12 ? 0 : decorationCountRoll < 0.70 ? 1 : 2;
      } else if (forestDensity < 0.72) {
        decorationCount = decorationCountRoll < 0.10
          ? 1
          : decorationCountRoll < 0.60
            ? 2
            : 3;
      } else {
        decorationCount = decorationCountRoll < 0.10 ? 2 : 3;
      }
    } else {
      decorationCount = decorationCountRoll < 0.30
        ? 0
        : decorationCountRoll < 0.78
          ? 1
          : 2;
    }
  }

  for (let i = 0; i < decorationCount; i++) {
    const channelBase = 100 + i * 20;
    const src = chooseProceduralDecorationAsset(
      x,
      y,
      biomeKey,
      transitionStrength,
      channelBase,
      transitionBiomeKey,
      forestDensity
    );

    const sizePercent = getProceduralPropSize(
      x,
      y,
      src,
      channelBase + 3
    );

    const { xPercent, yPercent } = getSafeProceduralPosition(
      x,
      y,
      sizePercent,
      channelBase
    );

    const rotation = -6 + seededWorldRandom(x, y, channelBase + 4) * 12;
    const flipX = seededWorldRandom(x, y, channelBase + 5) >= 0.5;

    decorations.push({
      src,
      xPercent,
      yPercent,
      sizePercent,
      rotation,
      flipX
    });
  }

  const oppositeBiomeKey = transitionBiomeKey;
  const transitionMask = transitionStrength > 0 && oppositeBiomeKey
    ? createBiomeTransitionMask(
        x,
        y,
        biomeKey,
        tileMap,
        oppositeBiomeKey
      )
    : null;

  return {
    biomeKey,
    ground: biome.ground,
    transitionGround:
      transitionMask && oppositeBiomeKey
        ? PROCEDURAL_BIOMES[oppositeBiomeKey].ground
        : null,
    transitionMask,
    transitionStrength,
    decorations,
    road: isRoad
      ? {
          asset: PROCEDURAL_ROAD_ASSET,
          connections: roadConnections
        }
      : null
  };
}

let proceduralRoadImage = null;
let proceduralRoadImageReady = false;
let pendingRoadCanvasState = null;

function getProceduralRoadImage() {
  if (proceduralRoadImage) {
    return proceduralRoadImage;
  }

  proceduralRoadImage = new Image();
  proceduralRoadImage.decoding = "async";

  proceduralRoadImage.onload = () => {
    proceduralRoadImageReady = true;

    if (pendingRoadCanvasState) {
      drawProceduralRoadCanvas(
        pendingRoadCanvasState.grid,
        pendingRoadCanvasState.tileMap,
        pendingRoadCanvasState.minX,
        pendingRoadCanvasState.minY
      );
    }
  };

  proceduralRoadImage.onerror = () => {
    proceduralRoadImageReady = false;
    console.warn(
      "Guildforge procedural road texture failed to load:",
      PROCEDURAL_ROAD_ASSET
    );
  };

  proceduralRoadImage.src = PROCEDURAL_ROAD_ASSET;
  return proceduralRoadImage;
}

function ensureProceduralRoadCanvas(grid) {
  if (!grid) return null;

  let canvas = grid.querySelector(':scope > .procedural-road-canvas');

  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.className = 'procedural-road-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    grid.prepend(canvas);
  }

  return canvas;
}

function roundedRectPath(ctx, x, y, width, height, radius) {
  const r = Math.max(
    0,
    Math.min(radius, width / 2, height / 2)
  );

  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(
    x + width,
    y + height,
    x + width - r,
    y + height
  );
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawRoadMaskGeometry(ctx, tileMap, minX, minY, tileSize) {
  const roads = [];
  const roadSet = new Set();

  for (let r = 0; r < WORLD_BUFFER_SIZE; r++) {
    for (let c = 0; c < WORLD_BUFFER_SIZE; c++) {
      const x = minX + c;
      const y = minY + r;
      const tile = tileMap[`${x},${y}`];

      if (!tile || String(tile.terrain || '').toLowerCase() !== 'road') {
        continue;
      }

      roads.push({ x, y, c, r });
      roadSet.add(`${x},${y}`);
    }
  }

  if (!roads.length) {
    return false;
  }

  // The road texture no longer has a built-in black border, so the mask no
  // longer needs artificial overlap between neighboring cells. Each logical
  // road coordinate occupies its exact tile footprint.
  const inset = 0;
  const radius = tileSize * 0.14;

  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#fff';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const road of roads) {
    const px = road.c * tileSize + inset;
    const py = road.r * tileSize + inset;
    const size = tileSize - inset * 2;

    roundedRectPath(ctx, px, py, size, size, radius);
    ctx.fill();
  }

  const hasRoadAt = (x, y) =>
    roadSet.has(`${x},${y}`);

  /*
   * Connect CARDINAL neighbors at exactly one tile of width.
   *
   * Diagonal bridges are deliberately much stricter than before. Previously
   * every diagonal road neighbor received a bridge, which produced little
   * triangular/spine-shaped protrusions around wide roads and junctions.
   *
   * A diagonal bridge is now created only when the pair is a genuine
   * stair-step connection: neither of the two orthogonal cells between them
   * is road. If east/south (or the equivalent pair) already contains road,
   * the normal filled cells/cardinal joins define the shape and no diagonal
   * connector is added.
   */
  for (const road of roads) {
    const cx = road.c * tileSize + tileSize / 2;
    const cy = road.r * tileSize + tileSize / 2;

    const cardinalNeighbors = [
      [1, 0],
      [0, 1]
    ];

    for (const [dx, dy] of cardinalNeighbors) {
      if (!hasRoadAt(road.x + dx, road.y + dy)) {
        continue;
      }

      ctx.lineWidth = tileSize;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(
        cx + dx * tileSize,
        cy + dy * tileSize
      );
      ctx.stroke();
    }

    const diagonalNeighbors = [
      [1, 1],
      [-1, 1]
    ];

    for (const [dx, dy] of diagonalNeighbors) {
      const diagonalX = road.x + dx;
      const diagonalY = road.y + dy;

      if (!hasRoadAt(diagonalX, diagonalY)) {
        continue;
      }

      // The two cardinal cells that could already bridge this diagonal pair.
      const horizontalExists =
        hasRoadAt(road.x + dx, road.y);

      const verticalExists =
        hasRoadAt(road.x, road.y + dy);

      // If either orthogonal route already exists, this is part of a broad
      // corner/junction rather than a true diagonal-only stair step.
      if (horizontalExists || verticalExists) {
        continue;
      }

      ctx.lineWidth = tileSize * 0.72;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(
        cx + dx * tileSize,
        cy + dy * tileSize
      );
      ctx.stroke();
    }
  }

  return true;
}

function drawProceduralRoadCanvas(grid, tileMap, minX, minY) {
  if (!grid || !PROCEDURAL_WORLD_TEST) {
    return;
  }

  pendingRoadCanvasState = {
    grid,
    tileMap,
    minX,
    minY
  };

  const canvas = ensureProceduralRoadCanvas(grid);
  if (!canvas) return;

  const tileSize = getWorldTileSize();
  const width = Math.round(tileSize * WORLD_BUFFER_SIZE);
  const height = Math.round(tileSize * WORLD_BUFFER_SIZE);
  const dpr = Math.max(1, window.devicePixelRatio || 1);

  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const mask = document.createElement('canvas');
  mask.width = width;
  mask.height = height;

  const maskCtx = mask.getContext('2d');
  if (!maskCtx) return;

  const hasRoad = drawRoadMaskGeometry(
    maskCtx,
    tileMap,
    minX,
    minY,
    tileSize
  );

  if (!hasRoad) {
    canvas.hidden = true;
    return;
  }

  canvas.hidden = false;

  /*
   * Smooth the COMBINED road silhouette after all road cells and connectors
   * have been drawn.
   *
   * This is intentionally a world-shape operation rather than another
   * per-cell corner rule. The raw mask is blurred enough to soften stair-step
   * geometry, then thresholded back to an opaque binary mask so the road body
   * remains crisp. The later alpha-mask pass adds only a tiny edge feather.
   */
  const smoothedMask = document.createElement('canvas');
  smoothedMask.width = width;
  smoothedMask.height = height;

  const smoothedCtx = smoothedMask.getContext('2d');
  if (!smoothedCtx) return;

  const smoothingSource = document.createElement('canvas');
  smoothingSource.width = width;
  smoothingSource.height = height;

  const smoothingCtx = smoothingSource.getContext('2d');
  if (!smoothingCtx) return;

  smoothingCtx.save();
  smoothingCtx.filter =
    `blur(${Math.max(4, tileSize * 0.115)}px)`;
  smoothingCtx.drawImage(mask, 0, 0);
  smoothingCtx.restore();

  const smoothedPixels =
    smoothingCtx.getImageData(
      0,
      0,
      width,
      height
    );

  const pixelData =
    smoothedPixels.data;

  // Lower threshold slightly expands the blended silhouette and helps turn
  // stair-step diagonals into one continuous sloped ribbon without creating
  // the thin spines that the old diagonal-connector system produced.
  const silhouetteThreshold = 102;

  for (
    let i = 3;
    i < pixelData.length;
    i += 4
  ) {
    pixelData[i] =
      pixelData[i] >= silhouetteThreshold
        ? 255
        : 0;
  }

  smoothedCtx.putImageData(
    smoothedPixels,
    0,
    0
  );

  const roadImage = getProceduralRoadImage();
  if (!proceduralRoadImageReady || !roadImage.complete) {
    return;
  }

  // Build one continuous feathered alpha mask around the COMBINED road shape.
  // We deliberately avoid re-applying the hard mask afterward; the broad road
  // interior remains effectively opaque while the outer shoulder gets a much
  // softer transition into the biome beneath it.
  const alphaMask = document.createElement('canvas');
  alphaMask.width = width;
  alphaMask.height = height;

  const alphaCtx = alphaMask.getContext('2d');
  if (!alphaCtx) return;

  alphaCtx.save();

  /*
   * Give the road a controlled terrain-blend shoulder.
   *
   * The v22 road shape is already good, so we leave its geometry untouched.
   * This wider alpha feather only affects the OUTER perimeter of the combined
   * road silhouette. Because the road canvas sits over the procedural biome
   * ground, partially-transparent edge pixels naturally mix dirt with the
   * grass/swamp texture underneath instead of ending at a hard boundary.
   */
  alphaCtx.filter =
    `blur(${Math.max(2.4, tileSize * 0.055)}px)`;

  alphaCtx.globalAlpha = 1;
  alphaCtx.drawImage(
    smoothedMask,
    0,
    0
  );

  alphaCtx.restore();

  /*
   * Paint road.webp as a WORLD-ANCHORED mirrored texture.
   *
   * The earlier canvas versions anchored the texture to the current 11x11
   * buffer. Every time the server recenters that buffer after a logical step,
   * the road geometry stayed in the correct world location but the texture
   * phase restarted at canvas (0,0). That made the dirt appear to slide
   * underneath the player while walking.
   *
   * Here the texture phase is derived from absolute map coordinates
   * (minX/minY), so the same world coordinate always receives the same part
   * of road.webp. Adjacent large texture blocks are mirrored, which removes
   * hard repeat seams even when road.webp itself is not perfectly tileable.
   */
  ctx.save();
  ctx.globalAlpha = 0.97;

  const textureSize =
    Math.max(
      tileSize * 4,
      1
    );

  const worldPixelX =
    minX * tileSize;

  const worldPixelY =
    minY * tileSize;

  const firstPatternX =
    Math.floor(
      worldPixelX /
      textureSize
    ) - 1;

  const firstPatternY =
    Math.floor(
      worldPixelY /
      textureSize
    ) - 1;

  const lastPatternX =
    Math.ceil(
      (worldPixelX + width) /
      textureSize
    ) + 1;

  const lastPatternY =
    Math.ceil(
      (worldPixelY + height) /
      textureSize
    ) + 1;

  for (
    let patternY = firstPatternY;
    patternY <= lastPatternY;
    patternY++
  ) {
    for (
      let patternX = firstPatternX;
      patternX <= lastPatternX;
      patternX++
    ) {
      const localX =
        patternX * textureSize -
        worldPixelX;

      const localY =
        patternY * textureSize -
        worldPixelY;

      const flipX =
        Math.abs(patternX) % 2 === 1;

      const flipY =
        Math.abs(patternY) % 2 === 1;

      ctx.save();

      ctx.translate(
        localX + (flipX ? textureSize : 0),
        localY + (flipY ? textureSize : 0)
      );

      ctx.scale(
        flipX ? -1 : 1,
        flipY ? -1 : 1
      );

      ctx.drawImage(
        roadImage,
        0,
        0,
        textureSize,
        textureSize
      );

      ctx.restore();
    }
  }

  ctx.globalCompositeOperation =
    'destination-in';

  ctx.globalAlpha = 1;
  ctx.drawImage(alphaMask, 0, 0);

  ctx.restore();
}

// Roads are no longer rendered inside individual tile DOM nodes. They are
// painted once across the full 11x11 moving world buffer by the canvas above.
function renderProceduralRoad() {
  return "";
}

function renderProceduralTransitions(visuals) {
  if (
    !visuals?.transitionGround ||
    !visuals?.transitionMask
  ) {
    return "";
  }

  const mask = escapeHtml(visuals.transitionMask);

  return `
    <div
      class="procedural-biome-transition"
      aria-hidden="true"
      style="
        background-image:url('${escapeHtml(visuals.transitionGround)}');
        -webkit-mask-image:url('${mask}');
        mask-image:url('${mask}');
      "
    ></div>
  `;
}

function renderProceduralDecorations(visuals) {
  if (!visuals?.decorations?.length) {
    return "";
  }

  return visuals.decorations.map(decoration => {
    const scaleX = decoration.flipX ? -1 : 1;

    return `
      <img
        class="procedural-decoration"
        src="${escapeHtml(decoration.src)}"
        alt=""
        aria-hidden="true"
        style="
          left:${decoration.xPercent.toFixed(2)}%;
          top:${decoration.yPercent.toFixed(2)}%;
          width:${decoration.sizePercent.toFixed(2)}%;
          transform:rotate(${decoration.rotation.toFixed(2)}deg) scaleX(${scaleX});
        "
        onerror="this.style.display='none';"
      >
    `;
  }).join("");
}

// =======================
// INIT
// =======================
document.addEventListener("DOMContentLoaded", initWorldPage);

async function initWorldPage() {

  /*
   * Bind Dungeon websocket before checking REST state so incoming
   * party ready checks can appear as soon as possible.
   */
  void connectDungeonSocket();
  void connectWorldPresenceSocket();

  try {
    const res = await fetch("/combat/state", {
      credentials: "include"
    });
    const data = await res.json();

    if (data?.inCombat && data?.enemy) {
      openCombatModal(data.enemy);
      return;
    }

    const restoredDungeonReady =
      await fetchDungeonReadyCheck();

    if (
      restoredDungeonReady?.status ===
      "pending"
    ) {
      startDungeonReadyPolling();
    }

    const dungeonResponse =
      await fetch(
        "/api/dungeons/active",
        {
          credentials:
            "include",
          cache:
            "no-store"
        }
      );

    const dungeonData =
      await dungeonResponse.json();

    await refreshWorld();

    if (
      dungeonResponse.ok &&
      dungeonData?.dungeon &&
      typeof openDungeonModal ===
        "function"
    ) {
      await openDungeonModal();
      return;
    }
  } catch (err) {
    console.error("World init failed", err);
  }
}



// =======================
// HUD / NAV
// =======================
function updateNavHUD(data) {
  // Destination guidance now lives on the full World Map.
  // Keep this HUD hook for movement flavor and future activity state.
  const flavor = document.getElementById("movement-flavor");
  if (flavor) {
    flavor.textContent =
      data?.flavor ??
      "You press onward.";
  }
}

function setWorldTrackerCollapsed(panelId, bodyId, toggleId, collapsed) {
  const panel = document.getElementById(panelId);
  const body = document.getElementById(bodyId);
  const toggle = document.getElementById(toggleId);

  if (!panel || !body || !toggle) return;

  panel.classList.toggle("is-collapsed", collapsed);
  body.hidden = collapsed;
  toggle.setAttribute("aria-expanded", String(!collapsed));
}

function bindWorldTrackerToggle(panelId, bodyId, toggleId, storageKey) {
  const toggle = document.getElementById(toggleId);
  if (!toggle || toggle.dataset.bound === "1") return;

  toggle.dataset.bound = "1";

  let collapsed = false;
  try {
    collapsed = localStorage.getItem(storageKey) === "1";
  } catch (_) {}

  setWorldTrackerCollapsed(panelId, bodyId, toggleId, collapsed);

  toggle.addEventListener("click", () => {
    const panel = document.getElementById(panelId);
    const nextCollapsed = !panel?.classList.contains("is-collapsed");

    setWorldTrackerCollapsed(panelId, bodyId, toggleId, nextCollapsed);

    try {
      localStorage.setItem(storageKey, nextCollapsed ? "1" : "0");
    } catch (_) {}
  });
}

function bindWorldActivityTrackers() {
  bindWorldTrackerToggle(
    "huntTrackerPanel",
    "huntTrackerBody",
    "huntTrackerToggle",
    "gf-world-hunt-collapsed"
  );

  bindWorldTrackerToggle(
    "worldEventPanel",
    "worldEventTrackerBody",
    "worldEventTrackerToggle",
    "gf-world-event-collapsed"
  );
}

async function loadActiveHuntTracker() {
  try {
    const res = await fetch("/hunts/active", {
      method: "GET",
      credentials: "same-origin",
      headers: {
        Accept: "application/json"
      }
    });

    if (!res.ok) {
      throw new Error(
        `Active Hunt request failed (${res.status})`
      );
    }

    const data = await res.json();

    if (!data?.ok) {
      throw new Error(
        data?.error ||
        "Unable to load active Hunt."
      );
    }

    updateHuntTracker(
      data.hunt || null,
      null
    );

    return data.hunt || null;
  } catch (err) {
    console.warn(
      "Unable to refresh World Hunt tracker:",
      err
    );

    return null;
  }
}

function updateHuntTracker(activeHunt = null, nearby = null) {
  const panel = document.getElementById("huntTrackerPanel");
  const nameEl = document.getElementById("huntTrackerName");
  const content = document.getElementById("huntTrackerContent");

  if (!panel || !nameEl || !content) return;

  const nearbyObjects =
    Array.isArray(nearby?.objects)
      ? nearby.objects
      : [];

  const nearbyTarget =
    nearby?.huntTargets?.[0] ||
    nearbyObjects.find(
      obj => obj?.object_type === "hunt_target"
    ) ||
    window.__HUNT_TARGETS__?.[0] ||
    null;

  if (!activeHunt) {
    nameEl.textContent = "No Active Hunt";
    content.className = "world-tracker-empty";
    content.innerHTML =
      "Join or begin a Hunt to track its progress here.";
    return;
  }

  const huntDefinition =
    activeHunt.hunt ||
    {};

  const huntName =
    huntDefinition.name ||
    activeHunt.huntName ||
    "Active Hunt";

  nameEl.textContent = huntName;
  content.className = "hunt-tracker-content";

  const trackingProgress =
    Math.max(
      0,
      Number(activeHunt.trackingProgress || 0)
    );

  const trackingRequired =
    Math.max(
      0,
      Number(
        activeHunt.trackingRequired ??
        huntDefinition.trackingRequired ??
        0
      )
    );

  const trackingPercent =
    trackingRequired > 0
      ? Math.max(
          0,
          Math.min(
            100,
            (trackingProgress / trackingRequired) * 100
          )
        )
      : 0;

  const objectives =
    Array.isArray(activeHunt.objectives)
      ? activeHunt.objectives
      : [];

  const objectiveHtml =
    objectives.length
      ? objectives.map(objective => {
          const progress =
            Math.max(
              0,
              Number(objective.progressCount || 0)
            );

          const required =
            Math.max(
              1,
              Number(objective.requiredCount || 1)
            );

          const shownProgress =
            Math.min(progress, required);

          const complete =
            Boolean(objective.isComplete) ||
            shownProgress >= required;

          const description =
            escapeHtml(
              objective.description ||
              "Hunt objective"
            );

          const optional =
            objective.isRequired === false
              ? `<span class="hunt-objective__optional">Optional</span>`
              : "";

          return `
            <div class="hunt-objective${complete ? " is-complete" : ""}">
              <span class="hunt-objective__state" aria-hidden="true">
                ${complete ? "✓" : "◆"}
              </span>

              <div class="hunt-objective__body">
                <div class="hunt-objective__description">
                  ${description}
                  ${optional}
                </div>

                <div class="hunt-objective__progress">
                  ${shownProgress} / ${required}
                </div>
              </div>
            </div>
          `;
        }).join("")
      : `
          <div class="world-tracker-empty">
            No Hunt objectives are available.
          </div>
        `;

  const status =
    String(activeHunt.status || "tracking");

  let statusLabel = "Tracking";

  if (
    activeHunt.targetRevealed ||
    status === "revealed"
  ) {
    statusLabel = "Quarry Located";
  } else if (status === "engaged") {
    statusLabel = "Hunt Engaged";
  }

  const targetHtml =
    activeHunt.targetRevealed
      ? `
          <div class="hunt-tracker-target">
            <span class="hunt-tracker-target__label">
              Quarry Located
            </span>
            <span class="hunt-tracker-target__text">
              ${
                nearbyTarget
                  ? `${escapeHtml(nearbyTarget.name || huntName)} is nearby.`
                  : "The Hunt target has been revealed. Track it down."
              }
            </span>
          </div>
        `
      : "";

  content.innerHTML = `
    <div class="hunt-tracker-summary">
      <div class="hunt-tracker-summary__top">
        <span class="hunt-tracker-status">
          ${statusLabel}
        </span>

        ${
          trackingRequired > 0
            ? `
                <span class="hunt-tracker-summary__value">
                  ${trackingProgress} / ${trackingRequired}
                </span>
              `
            : ""
        }
      </div>

      ${
        trackingRequired > 0
          ? `
              <div
                class="hunt-tracker-progress__bar"
                role="progressbar"
                aria-valuemin="0"
                aria-valuemax="${trackingRequired}"
                aria-valuenow="${Math.min(trackingProgress, trackingRequired)}"
              >
                <span style="width:${trackingPercent}%"></span>
              </div>
            `
          : ""
      }
    </div>

    <div class="hunt-objectives">
      <div class="hunt-objectives__heading">
        Objectives
      </div>

      ${objectiveHtml}
    </div>

    ${targetHtml}
    ${Number(activeHunt.huntId) === 4 && status === "tracking" ? '<button type="button" onclick="openHuntResonance()">Resonance Stones</button>' : ''}
  `;
}


function getWorldTileSize() {
  /*
   * Read the ACTUAL rendered tile width rather than the old root-level
   * --tile value. The redesigned map sizes --tile locally on .grid-viewport
   * so it can fill the center panel while still showing exactly 9 full cells.
   */
  const tile =
    document.querySelector(
      "#Grid .tile"
    );

  if (tile) {
    // Use the layout width, unaffected by an in-flight grid animation.
    const width = tile.offsetWidth || tile.getBoundingClientRect().width;

    if (
      Number.isFinite(width) &&
      width > 0
    ) {
      return width;
    }
  }

  const viewport =
    document.querySelector(
      ".grid-viewport"
    );

  if (viewport) {
    const width =
      viewport.clientWidth /
      WORLD_VIEW_SIZE;

    if (
      Number.isFinite(width) &&
      width > 0
    ) {
      return width;
    }
  }

  return (
    parseFloat(
      getComputedStyle(
        document.documentElement
      ).getPropertyValue(
        "--tile"
      )
    ) || 58
  );
}

function getWorldGridBaseTransform() {
  const tileSize = getWorldTileSize();
  return {
    tileSize,
    x: -tileSize * (WORLD_BUFFER_RADIUS - WORLD_VIEW_RADIUS),
    y: -tileSize * (WORLD_BUFFER_RADIUS - WORLD_VIEW_RADIUS)
  };
}

function getWorldStepTarget(dir) {
  const base = getWorldGridBaseTransform();

  // Camera-follow movement: the player remains centered while the terrain
  // travels continuously beneath them one complete logical tile at a time.
  const offsets = {
    north: [0, base.tileSize],
    south: [0, -base.tileSize],
    west: [base.tileSize, 0],
    east: [-base.tileSize, 0]
  };

  const [dx, dy] = offsets[dir] || [0, 0];

  return {
    ...base,
    targetX: base.x + dx,
    targetY: base.y + dy
  };
}

function setWorldPlayerMotion(dir, moving) {
  const sprite = document.getElementById("worldPlayerSprite");
  if (!sprite) return;

  sprite.dataset.direction = dir || "south";
  sprite.classList.toggle("is-moving", Boolean(moving));
}

function positionWorldPlayerSprite() {
  const viewport = document.querySelector(".grid-viewport");
  const sprite = document.getElementById("worldPlayerSprite");
  if (!viewport || !sprite) return;

  // The camera always follows the logical center tile. Never anchor this
  // overlay using the animated tile's bounding box: that box moves during
  // scrolling, and re-anchoring it produces a visible snap at tile boundaries.
  sprite.style.position = "absolute";
  sprite.style.left = `${viewport.clientWidth / 2}px`;
  sprite.style.top = `${viewport.clientHeight / 2}px`;
  sprite.style.margin = "0";
}

function ensureWorldPlayerSprite() {
  const viewport = document.querySelector(".grid-viewport");
  if (!viewport) return null;

  let sprite = document.getElementById("worldPlayerSprite");

  if (!sprite) {
    sprite = document.createElement("div");
    sprite.id = "worldPlayerSprite";
    sprite.className = "world-player-sprite";
    sprite.dataset.direction = "south";
    sprite.setAttribute("aria-hidden", "true");
    sprite.innerHTML = `
      <span class="world-player-sprite__shadow"></span>
      <span class="world-player-sprite__body">◆</span>
    `;

    viewport.appendChild(sprite);
  } else if (sprite.parentElement !== viewport) {
    viewport.appendChild(sprite);
  }

  window.GFWorldEngine?.character(sprite);
  positionWorldPlayerSprite();
  ensureWorldPlayerResizeObserver();

  return sprite;
}

let worldPlayerResizeObserver = null;

function ensureWorldPlayerResizeObserver() {
  const viewport =
    document.querySelector(
      ".grid-viewport"
    );

  if (
    !viewport ||
    typeof ResizeObserver ===
      "undefined"
  ) {
    return;
  }

  if (worldPlayerResizeObserver) return;

  worldPlayerResizeObserver =
    new ResizeObserver(() => {
      /*
       * Container-query sizing can settle one paint after the browser
       * window changes. Re-center after layout has actually updated.
       */
      requestAnimationFrame(() => {
        resetWorldGridToBase();
        positionWorldPlayerSprite();
      });
    });

  worldPlayerResizeObserver.observe(
    viewport
  );
}

window.addEventListener(
  "resize",
  () => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        positionWorldPlayerSprite();
      });
    });
  }
);

function resetWorldGridToBase() {
  const grid = document.getElementById("Grid");
  if (!grid) return;

  grid.getAnimations?.().forEach(animation => animation.cancel());

  const base = getWorldGridBaseTransform();
  grid.style.transform = `translate3d(${base.x}px, ${base.y}px, 0)`;
}

// Keep the marker fixed at the viewport center. The CSS animates only its
// inner body with a subtle walking shake while the map scrolls beneath it.
function animateWorldPlayerStride(_dir) {
  // Intentionally no positional movement of the player marker.
}

function animateWorldTravelStep(dir) {
  const grid = document.getElementById("Grid");
  if (!grid || !dir) return Promise.resolve();

  ensureWorldPlayerSprite();
  setWorldPlayerMotion(dir, true);
  animateWorldPlayerStride(dir);

  const step = getWorldStepTarget(dir);

  grid.getAnimations?.().forEach(animation => animation.cancel());
  grid.style.transform = `translate3d(${step.x}px, ${step.y}px, 0)`;

  const animation = grid.animate(
    [
      {
        transform: `translate3d(${step.x}px, ${step.y}px, 0)`
      },
      {
        transform: `translate3d(${step.targetX}px, ${step.targetY}px, 0)`
      }
    ],
    {
      duration: WORLD_SCROLL_MS,
      easing: "linear",
      fill: "forwards"
    }
  );

  return animation.finished
    .then(() => {
      grid.style.transform =
        `translate3d(${step.targetX}px, ${step.targetY}px, 0)`;
      animation.cancel();
    })
    .catch(() => {});
}

function animateWorldRollback(dir) {
  const grid = document.getElementById("Grid");
  if (!grid || !dir) return Promise.resolve();

  const step = getWorldStepTarget(dir);

  grid.getAnimations?.().forEach(animation => animation.cancel());

  const animation = grid.animate(
    [
      {
        transform: `translate3d(${step.targetX}px, ${step.targetY}px, 0)`
      },
      {
        transform: `translate3d(${step.x}px, ${step.y}px, 0)`
      }
    ],
    {
      duration: 110,
      easing: "ease-out",
      fill: "forwards"
    }
  );

  return animation.finished
    .then(() => {
      resetWorldGridToBase();
    })
    .catch(() => {
      resetWorldGridToBase();
    });
}

function normalizeMoveDir(dir) {
  return dir === "north" || dir === "south" || dir === "west" || dir === "east"
    ? dir
    : "";
}
function showHuntProgress(progress) {
  if (!progress) {
    return;
  }

  loadActiveHuntTracker();

  if (!progress.advanced) {
    return;
  }

  if (!window.GFToast?.show) {
    return;
  }

  const trackingText =
    `${progress.trackingProgress}/${progress.trackingRequired} Tracking`;

  if (progress.objectiveComplete) {
    GFToast.show(
      "Hunt Objective Complete",
      `+${progress.trackingGain} Tracking • ${trackingText}`,
      {
        type: "success",
        durationMs: 3000
      }
    );
  } else {
    GFToast.show(
      "Hunt Progress",
      `+${progress.trackingGain} Tracking • ${trackingText}`,
      {
        type: "success",
        durationMs: 2400
      }
    );
  }

  if (progress.targetRevealed) {
    setTimeout(() => {
      GFToast.show(
        "Quarry Located",
        "The trail is complete. Your party has discovered its target.",
        {
          type: "success",
          durationMs: 4500
        }
      );
    }, 650);
  }
}

window.showHuntProgress =
  showHuntProgress;
// =======================
// COMBAT HELPERS
// =======================
function isInCombat() {
  const combatModal =
    document.getElementById(
      "combatModal"
    );

  const huntCombatModal =
    document.getElementById(
      "huntCombatModal"
    );

  const normalCombatActive =
    Boolean(
      combatModal &&
      !combatModal.classList.contains(
        "hidden"
      )
    );

  const huntCombatActive =
    Boolean(
      huntCombatModal &&
      !huntCombatModal.classList.contains(
        "hidden"
      )
    );

  const dungeonModal =
    document.getElementById(
      "dungeonModal"
    );

  const dungeonActive =
    Boolean(
      dungeonModal &&
      !dungeonModal.classList.contains(
        "hidden"
      )
    );

  const dungeonReadyModal =
    document.getElementById(
      "dungeonReadyModal"
    );

  const dungeonReadyActive =
    Boolean(
      dungeonReadyModal &&
      !dungeonReadyModal.classList.contains(
        "hidden"
      )
    );

  return (
    normalCombatActive ||
    huntCombatActive ||
    dungeonActive ||
    dungeonReadyActive
  );
}

function queueCombatOpen() {
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      if (pendingCombatEnemy) {
        openCombatModal(pendingCombatEnemy);
        pendingCombatEnemy = null;
      }
    });
  });
}



function professionActionLabel(professionName) {
  switch (String(professionName || "").toLowerCase()) {
    case "mining":
      return "Mining...";
    case "herbalism":
      return "Harvesting...";
    case "woodcutting":
      return "Chopping...";
    default:
      return "Gathering...";
  }
}

function playGatheringSound(professionName) {
  const soundKeys = {
    mining: "gathering_mining",
    herbalism: "gathering_herbalism",
    woodcutting: "gathering_woodcutting"
  };

  const key = soundKeys[String(professionName || "").toLowerCase()];
  if (!key) return null;

  // GFAudio applies master, mute, and SFX slider settings, including
  // changes made while this gathering loop is already playing.
  return window.GFAudio?.playLoopingSfx?.(key, { volume: 0.5 }) ?? null;
}

function playGatherCompleteSound() {
  void window.GFAudio?.playSfx?.("gathering_collected", { volume: 0.6 });
}

function playProfessionLevelSound() {
  void window.GFAudio?.playSfx?.("profession_level", { volume: 0.65 });
}
function showGatheringModal({ professionName, nodeName, durationMs }) {
  const modal = document.getElementById("gatheringModal");
  const icon = document.getElementById("gatheringModalIcon");
  const title = document.getElementById("gatheringModalTitle");
  const sub = document.getElementById("gatheringModalSub");
  const fill = document.getElementById("gatheringProgressFill");

  if (!modal || !icon || !title || !sub || !fill) return;



  icon.textContent = getResourceIcon(professionName);
  title.textContent = professionActionLabel(professionName);
  sub.textContent = nodeName || "Gathering resources";

  fill.style.transition = "none";
  fill.style.width = "0%";

  modal.classList.remove("hidden");

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      fill.style.transition = `width ${durationMs}ms linear`;
      fill.style.width = "100%";
    });
  });
}

function hideGatheringModal() {
  const modal = document.getElementById("gatheringModal");
  if (modal) modal.classList.add("hidden");
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}







// =======================
// ENEMY PORTRAIT
// =======================
function applyEnemyPortrait(enemy) {
  const img = document.getElementById("enemyPortrait");
  if (!img) return;

  let src = enemy?.img || "/images/default_creature.png";

  if (src && !src.startsWith("/") && !src.startsWith("http")) {
    src = "/" + src;
  }

  img.src = src;
  img.onerror = () => {
    img.onerror = null;
    img.src = "/images/default_creature.png";
  };
}

// =======================
// WORLD HEADER
// =======================
async function loadRegionName() {
  try {
    const res = await fetch("/world/current-region", {
      credentials: "include"
    });
    const data = await res.json();
    renderRegionHeader(data);
  } catch (err) {
    console.error("Failed to load region name", err);
  }
}

// Accepts either a /world/current-region response or a regionData block from /world/move
function renderRegionHeader(data) {
  const title =
    document.getElementById(
      "world-title"
    );

  if (!title || !data) {
    return;
  }

  /*
   * Normal regions/towns must NEVER retain
   * Dungeon-specific title styling.
   */
  title.classList.remove(
    "world-title--dungeon"
  );

  const min =
    Number(
      data.level_min ?? 1
    );

  const max =
    Number(
      data.level_max ?? min
    );

  const band =
    min === max
      ? `Lv ${min}`
      : `Lv ${min}–${max}`;

  const name =
    data.region_name ??
    "Unknown Region";

  title.textContent =
    `${name} (${band})`;

  title.classList.remove(
    "zone-easy",
    "zone-even",
    "zone-hard"
  );

  const diff =
    String(
      data.difficulty ||
      "even"
    ).toLowerCase();

  title.classList.add(
    diff === "easy"
      ? "zone-easy"
      : diff === "hard"
        ? "zone-hard"
        : "zone-even"
  );
}


async function renderDungeonWorldHeaderIfNeeded(
  terrain
) {
  if (
    String(
      terrain ||
      ""
    ).toLowerCase() !==
    "dungeon"
  ) {
    return false;
  }

  try {
    const response =
      await fetch(
        "/world/current-dungeon",
        {
          credentials:
            "include",
          cache:
            "no-store"
        }
      );

    const data =
      await response.json();

    if (
      !response.ok ||
      data.ok === false ||
      !data.dungeon?.name
    ) {
      return false;
    }

    const dungeon =
      data.dungeon;

    const title =
      document.getElementById(
        "world-title"
      );

    if (!title) {
      return true;
    }

    title.classList.add(
  "world-title--dungeon"
);

    const minLevel =
      Math.max(
        1,
        Number(
          dungeon.minLevel ??
          dungeon.min_level ??
          1
        ) || 1
      );

    const maxLevel =
      (dungeon.maxLevel ?? dungeon.max_level) ==
        null
        ? null
        : Math.max(
            minLevel,
            Number(
              dungeon.maxLevel ?? dungeon.max_level
            ) ||
            minLevel
          );

    const levelBand =
      maxLevel == null
        ? `Lv ${minLevel}+`
        : minLevel ===
          maxLevel
          ? `Lv ${minLevel}`
          : `Lv ${minLevel}–${maxLevel}`;

    title.textContent =
      `${dungeon.name} (${levelBand})`;

    title.classList.remove(
      "zone-easy",
      "zone-even",
      "zone-hard"
    );

    title.classList.add(
      "zone-even"
    );

    return true;
  } catch (error) {
    console.warn(
      "Unable to render Dungeon world header:",
      error
    );

    return false;
  }
}

// =======================
// SPRITE / OBJECT HELPERS
// =======================
function normalizeSpritePath(src) {
  if (!src) return null;
  return src.startsWith("/") ? src : `/${src}`;
}

function buildWorldObjectMap(worldObjects) {
  const map = new Map();

  for (const obj of worldObjects || []) {
    const key = `${Number(obj.x)},${Number(obj.y)}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(obj);
  }

  for (const [, list] of map) {
    list.sort((a, b) => Number(a.z_index || 0) - Number(b.z_index || 0));
  }

  return map;
}

function getTileVisualData(x, y, objectMap) {
  const key = `${x},${y}`;
  const objects = objectMap.get(key) || [];

  let replaceSprite = null;
  const overlays = [];

  for (const obj of objects) {
    const sprite = normalizeSpritePath(obj.tile_sprite);
    const visualType = String(obj.tile_visual_type || "none").toLowerCase();

    if (!sprite || visualType === "none") continue;

    if (visualType === "replace") {
      replaceSprite = sprite;
    } else if (visualType === "overlay") {
      overlays.push(sprite);
    }
  }

  return { replaceSprite, overlays };
}

function getQuestTargetVisualData(x, y, objectMap) {
  const objects = objectMap.get(`${x},${y}`) || [];
  const questObjects = objects.filter(obj => obj?.isQuestTarget === true);

  if (!questObjects.length) {
    return null;
  }

  const labels = [];

  for (const obj of questObjects) {
    for (const target of obj.questTargets || []) {
      const label = target?.objectiveText || target?.questTitle || obj?.name || "Quest Objective";
      if (label && !labels.includes(label)) labels.push(label);
    }
  }

  return {
    title: labels.join(" • ") || "Quest Objective"
  };
}

// =======================
// WORLD RENDER
// =======================
function renderCurrentResourcePanel(player, resourceNodes) {
  const panel = document.getElementById("currentResourcePanel");
  if (!panel) return;

  const node = (resourceNodes || []).find(n =>
    Number(n.map_x) === Number(player.map_x) &&
    Number(n.map_y) === Number(player.map_y)
  );

  if (!node) {
    currentResourceNode = null;
    panel.hidden = true;
    panel.innerHTML = "";
    return;
  }

  currentResourceNode = node;
  panel.hidden = false;

  const displayName = node.affixName
    ? `${node.affixName} ${node.nodeName}`
    : node.nodeName;

  panel.innerHTML = `
    <div class="resource-panel__head">
      <div class="resource-panel__icon">${getResourceIcon(node.professionName)}</div>
      <div>
        <div class="resource-panel__name">${escapeHtml(displayName)}</div>
        <div class="resource-panel__sub">
          ${escapeHtml(node.professionName)} • ${escapeHtml(node.rarity || "common")} • Uses: ${Number(node.remaining_uses || 0)}
        </div>
      </div>
    </div>

    <div class="resource-panel__body">
      <div class="resource-panel__desc">
        ${escapeHtml(node.description || "A harvestable resource node.")}
      </div>

      <div class="resource-panel__meta">
        Required Level: ${Number(node.required_level || 1)}
      </div>

      <button class="resource-panel__btn" onclick="gatherResourceNode(${Number(node.spawnedNodeId)})">
        Gather
      </button>
    </div>
  `;
}


// Shared render logic — used by both refreshWorld() and moveWorld()
function renderWorldFromData({
  player,
  tiles,
  guildMap,
  worldObjects,
  resourceNodes,
  nearbyPlayers = null,
  partialTiles = false,
  partialWorldObjects = false,
  huntClues = [],
  huntTargets = [],
  worldEventMapSpawns = [],
  treasureChests = [],
  escort = null
}) {
  currentWorldPlayerPosition = {
    x: Number(player?.map_x),
    y: Number(player?.map_y)
  };

  if (Array.isArray(nearbyPlayers)) {
    nearbyWorldPlayers =
      new Map(
        nearbyPlayers
          .map(otherPlayer => [
            Number(otherPlayer.id),
            otherPlayer
          ])
          .filter(([playerId]) =>
            Number.isInteger(playerId) &&
            playerId > 0
          )
      );
  }

  if (!partialTiles) {
    worldTileCache.clear();
  }

  for (const t of tiles || []) {
    worldTileCache.set(
      `${Number(t.x)},${Number(t.y)}`,
      t
    );
  }

  // Keep only the newly-centered 11x11 window after merging an entering strip.
  const bufferMinX =
    Number(player?.map_x) - WORLD_BUFFER_RADIUS;
  const bufferMaxX =
    Number(player?.map_x) + WORLD_BUFFER_RADIUS;
  const bufferMinY =
    Number(player?.map_y) - WORLD_BUFFER_RADIUS;
  const bufferMaxY =
    Number(player?.map_y) + WORLD_BUFFER_RADIUS;

  for (const [key, tile] of worldTileCache.entries()) {
    const x = Number(tile?.x);
    const y = Number(tile?.y);

    if (
      x < bufferMinX ||
      x > bufferMaxX ||
      y < bufferMinY ||
      y > bufferMaxY
    ) {
      worldTileCache.delete(key);
    }
  }

  const tileMap = {};

  for (const [key, tile] of worldTileCache.entries()) {
    tileMap[key] = tile;
  }


  if (!partialWorldObjects) {
    worldObjectCache.clear();
  }

  for (const obj of worldObjects || []) {
    worldObjectCache.set(Number(obj.id), obj);
  }

  // Prune objects that left the newly centered 11x11 buffer.
  for (const [objectId, obj] of worldObjectCache.entries()) {
    const x = Number(obj?.x);
    const y = Number(obj?.y);
    if (x < bufferMinX || x > bufferMaxX || y < bufferMinY || y > bufferMaxY) {
      worldObjectCache.delete(objectId);
    }
  }

  const objectMap =
    buildWorldObjectMap(
      Array.from(worldObjectCache.values())
    );


  const resourceMap =
    new Map();

  for (
    const node of
    resourceNodes || []
  ) {
    const key =
      `${Number(node.map_x)},${Number(node.map_y)}`;

    resourceMap.set(
      key,
      node
    );
  }


  const huntClueMap =
    new Map();

  for (
    const clue of
    huntClues || []
  ) {
    const key =
      `${Number(clue.x)},${Number(clue.y)}`;

    huntClueMap.set(
      key,
      clue
    );
  }


  const huntTargetMap =
    new Map();

  for (
    const target of
    huntTargets || []
  ) {
    const key =
      `${Number(target.x)},${Number(target.y)}`;

    huntTargetMap.set(
      key,
      target
    );
  }


  const worldEventMap =
    new Map();

  for (
    const spawn of
    worldEventMapSpawns || []
  ) {
    const key =
      `${Number(spawn.x)},${Number(spawn.y)}`;

    /*
     * Keep an array because multiple event objects are allowed to share a
     * world tile. It is uncommon, but the renderer should not silently drop
     * one if event seeding ever creates that situation.
     */
    if (!worldEventMap.has(key)) {
      worldEventMap.set(
        key,
        []
      );
    }

    worldEventMap
      .get(key)
      .push(spawn);
  }


  const chestMap = new Map((treasureChests || []).map(chest => [`${chest.x},${chest.y}`, chest]));

  const grid =
    document.getElementById(
      "Grid"
    );

  if (!grid) return;

  const html = [];

  const minX =
    Number(player.map_x) - WORLD_BUFFER_RADIUS;

  const minY =
    Number(player.map_y) - WORLD_BUFFER_RADIUS;

  for (let r = 0; r < WORLD_BUFFER_SIZE; r++) {
    for (let c = 0; c < WORLD_BUFFER_SIZE; c++) {
      const x = minX + c;
      const y = minY + r;
      const t = tileMap[`${x},${y}`];

      if (!t) {
        html.push(`<div class="tile void" data-x="${x}" data-y="${y}"></div>`);
        continue;
      }

      const isPlayer = x === Number(player.map_x) && y === Number(player.map_y);
      const chest = chestMap.get(`${x},${y}`);
      const resourceNode =
        resourceMap.get(
          `${x},${y}`
        );

      const huntClue =
        huntClueMap.get(
          `${x},${y}`
        );

      const huntTarget =
        huntTargetMap.get(
          `${x},${y}`
        );

      const worldEventSpawns =
        worldEventMap.get(
          `${x},${y}`
        ) || [];

      const questTarget =
        getQuestTargetVisualData(
          x,
          y,
          objectMap
        );

      const {
        replaceSprite,
        overlays
      } =
        getTileVisualData(
          x,
          y,
          objectMap
        );

      const proceduralVisuals =
        generateProceduralTileVisuals(
          x,
          y,
          t,
          replaceSprite,
          tileMap
        );

      const terrainClass =
        replaceSprite || proceduralVisuals
          ? ""
          : t.terrain;

      const normalizedTerrain = String(t.terrain || "")
        .trim()
        .toLowerCase();

      const baseStyle = replaceSprite
        ? ` style="background-image: url('${escapeHtml(replaceSprite)}');"`
        : proceduralVisuals
          ? ` style="background-image: url('${escapeHtml(proceduralVisuals.ground)}');"`
          : normalizedTerrain === "water"
            ? ` style="background-image: url('/images/world/procedural/water/water.webp');"`
            : "";

      const proceduralTransitionHtml =
        renderProceduralTransitions(
          proceduralVisuals
        );

      const proceduralDecorationHtml =
        renderProceduralDecorations(
          proceduralVisuals
        );

      const proceduralRoadHtml =
        renderProceduralRoad(
          proceduralVisuals
        );

      const huntClueHtml =
  huntClue
    ? `
      <div
        class="hunt-clue-marker"
        title="${escapeHtml(huntClue.name)}"
      >
        ${
          huntClue.icon &&
          String(huntClue.icon).startsWith("/")
            ? `
              <img
                src="${escapeHtml(huntClue.icon)}"
                alt=""
              >
            `
            : `
              <span>
                ${escapeHtml(
                  huntClue.icon || "🐾"
                )}
              </span>
            `
        }
      </div>
    `
    : "";

    const huntTargetHtml =
  huntTarget
    ? `
      <div
        class="hunt-target-marker"
        title="${escapeHtml(
          huntTarget.name ||
          "Hunt Target"
        )}"
      >
        ${
          huntTarget.image
            ? `
              <img
                src="${escapeHtml(
                  huntTarget.image
                )}"
                alt=""
                onerror="
                  this.onerror=null;
                  this.src='/images/default_creature.png';
                "
              >
            `
            : `
              <span
                class="hunt-target-marker__symbol"
              >
                ☠
              </span>
            `
        }

        <span
          class="hunt-target-marker__badge"
        >
          HUNT
        </span>
      </div>
    `
    : "";

      const worldEventMapHtml =
        worldEventSpawns.length
          ? `
            <div
              class="world-event-map-markers"
              aria-hidden="true"
            >
              ${worldEventSpawns
                .map(
                  (spawn) => `
                    <span
                      class="world-event-map-marker world-event-map-marker--${escapeHtml(
                        String(
                          spawn.spawnType ||
                          "INTERACT"
                        ).toLowerCase()
                      )}"
                      title="${escapeHtml(
                        spawn.name ||
                        "World Event"
                      )}"
                    >
                      ${escapeHtml(
                        spawn.icon ||
                        "❗"
                      )}
                    </span>
                  `
                )
                .join("")}
            </div>
          `
          : "";

      const questTargetHtml = questTarget
        ? `
          <div
            class="quest-target-marker"
            title="${escapeHtml(questTarget.title)}"
            aria-hidden="true"
          >
            <span class="quest-target-sparkle quest-target-sparkle--one">✦</span>
            <span class="quest-target-sparkle quest-target-sparkle--two">✧</span>
            <span class="quest-target-sparkle quest-target-sparkle--three">✦</span>
            <span class="quest-target-marker__diamond">◆</span>
          </div>
        `
        : "";

      const overlayHtml = overlays.map(src => `
        <img class="tile-overlay" src="${escapeHtml(src)}" alt="">
      `).join("");

      const resourceHtml = resourceNode ? `
        <div
          class="resource-node-marker"
          title="${escapeHtml(resourceNode.nodeName)}"
        >
          <img
            src="${escapeHtml(resourceNode.image)}"
            class="resource-node-image resource-${escapeHtml((resourceNode.affixName || "common").toLowerCase())}"
            alt="${escapeHtml(resourceNode.nodeName)}"
          >
        </div>
      ` : "";

      /*
       * Dungeon entrances use the terrain artwork itself:
       * /images/map_tiles/dungeon.webp
       */
      const dungeonHtml =
        "";

      html.push(`
        <div
          class="tile ${escapeHtml(terrainClass)} ${questTarget ? "has-quest-target" : ""} ${isPlayer ? "player" : ""} ${isPlayer && lastMoveDir ? `moving-${lastMoveDir}` : ""}"
          data-x="${x}"
          data-y="${y}"${baseStyle}
        >
          ${proceduralTransitionHtml}
          ${proceduralDecorationHtml}
          ${proceduralRoadHtml}
          ${overlayHtml}
          ${resourceHtml}
          ${chest ? `<img class="gf-treasure-chest" src="${escapeHtml(chest.image)}" alt="${escapeHtml(chest.name)}" title="${escapeHtml(chest.name)}" style="position:absolute;left:20%;top:20%;width:60%;height:60%;object-fit:contain;z-index:8;pointer-events:none;" />` : ""}
          ${dungeonHtml}
          ${huntClueHtml}
          ${huntTargetHtml}
          ${worldEventMapHtml}
          ${questTargetHtml}
          ${escort && escort.status === "active" && Number(escort.x) === x && Number(escort.y) === y ? `
            <div class="gf-escort-marker" title="Escort: ${escapeHtml(escort.name || "Traveler")}" aria-label="Escort NPC">
              <span class="gf-escort-marker__icon">🚶</span>
              <span class="gf-escort-marker__name">${escapeHtml(escort.name || "Traveler")}</span>
            </div>
          ` : ""}
        </div>
      `);
    }
  }

  grid.innerHTML = html.join("");
  renderSharedCampfireMarkers();

  renderNearbyWorldPlayers();

  // Draw every road cell as one continuous world-level layer. Because the
  // canvas lives inside #Grid it moves through the exact same camera transform
  // as the terrain during continuous WASD travel.
  if (window.GFWorldEngine?.enabled) {
    window.GFWorldEngine.paint(grid, tileMap, minX, minY, objectMap);
  } else {
    drawProceduralRoadCanvas(grid, tileMap, minX, minY);
  }

  // Every server-confirmed tile boundary recenters the hidden 11x11 buffer.
  // The visible world does not jump because the old end frame and new base
  // frame show the exact same world coordinates.
  resetWorldGridToBase();
  ensureWorldPlayerSprite();

  const currentTile = tileMap[`${player.map_x},${player.map_y}`];

  const enterTownBtn =
    document.getElementById(
      "enter-town-btn"
    );

  const enterDungeonBtn =
    document.getElementById(
      "enter-dungeon-btn"
    );

  const currentTerrain =
    String(
      currentTile?.terrain ||
      ""
    ).toLowerCase();

  if (enterTownBtn) {
    enterTownBtn.hidden = currentTerrain !== "town";
    enterTownBtn.style.display = currentTerrain === "town" ? "inline-flex" : "none";
  }

  if (enterDungeonBtn) {
    enterDungeonBtn.hidden = currentTerrain !== "dungeon";
    enterDungeonBtn.style.display = currentTerrain === "dungeon" ? "inline-flex" : "none";
  }

  if (
    currentTerrain ===
    "dungeon"
  ) {
    void renderDungeonWorldHeaderIfNeeded(
      currentTerrain
    );
  }

  const coords = document.querySelector(".coords");
  if (coords) {
    coords.textContent = `X: ${player.map_x}  ·  Y: ${player.map_y}`;
  }

  renderCurrentResourcePanel(player, resourceNodes || []);
}


function isWorldCoordinateInLoadedBuffer(x, y) {
  if (
    !currentWorldPlayerPosition ||
    !Number.isFinite(Number(x)) ||
    !Number.isFinite(Number(y))
  ) {
    return false;
  }

  return (
    Math.abs(
      Number(x) -
      Number(
        currentWorldPlayerPosition.x
      )
    ) <= WORLD_BUFFER_RADIUS &&
    Math.abs(
      Number(y) -
      Number(
        currentWorldPlayerPosition.y
      )
    ) <= WORLD_BUFFER_RADIUS
  );
}

function createNearbyWorldPlayerMarker(otherPlayer) {
  const marker =
    document.createElement(
      "div"
    );

  marker.className =
    "world-nearby-player";

  if (
    otherPlayer.isPartyMember
  ) {
    marker.classList.add(
      "is-party-member"
    );
  }

  marker.dataset.playerId =
    String(
      otherPlayer.id
    );

  // Other players are social interaction targets. Keep our own centered
  // player marker separate/non-interactive, but make nearby players fully
  // accessible from mouse, touch, and keyboard.
  marker.setAttribute(
    "role",
    "button"
  );

  marker.setAttribute(
    "tabindex",
    "0"
  );

  marker.setAttribute(
    "aria-label",
    `View ${otherPlayer.name}'s player card, level ${otherPlayer.level}`
  );

  marker.title =
    `View ${otherPlayer.name}'s player card`;

  const openPlayerCard = () => {
    const playerId =
      Number(
        marker.dataset.playerId
      );

    if (
      !Number.isInteger(playerId) ||
      playerId <= 0
    ) {
      return;
    }

    if (
      window.GFPlayerCard &&
      typeof window.GFPlayerCard.open ===
        "function"
    ) {
      window.GFPlayerCard.open(
        playerId
      );
      return;
    }

    console.warn(
      "GFPlayerCard is unavailable on the World page."
    );
  };

  marker.addEventListener(
    "click",
    event => {
      event.preventDefault();
      event.stopPropagation();
      openPlayerCard();
    }
  );

  marker.addEventListener(
    "keydown",
    event => {
      if (
        event.key !== "Enter" &&
        event.key !== " "
      ) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      openPlayerCard();
    }
  );

  const name =
    document.createElement(
      "span"
    );

  name.className =
    "world-nearby-player__name";

  name.textContent =
    String(
      otherPlayer.name ||
      "Adventurer"
    );

  const shadow =
    document.createElement(
      "span"
    );

  shadow.className =
    "world-nearby-player__shadow";

  const body =
    document.createElement(
      "span"
    );

  body.className =
    "world-nearby-player__body";

  body.textContent =
    "◆";

  marker.append(
    name,
    shadow,
    body
  );

  return marker;
}

// Remote markers live above the tile grid. A terrain redraw must never destroy
// them, and a socket update must never teleport them to the destination first.
const remoteWorldVisuals = new Map();
let remoteWorldLayer = null;
let remoteWorldAnimationRunning = false;

function getRemoteWorldLayer() {
  const grid = document.getElementById('Grid');
  const viewport = grid?.closest('.grid-viewport');
  if (!viewport) return null;
  if (remoteWorldLayer?.parentElement !== viewport) {
    remoteWorldLayer = document.createElement('div');
    remoteWorldLayer.className = 'world-remote-player-layer';
    viewport.appendChild(remoteWorldLayer);
  }
  return remoteWorldLayer;
}

function positionRemoteWorldPlayers(now) {
  const layer = getRemoteWorldLayer();
  const grid = document.getElementById('Grid');
  if (!layer || !grid) {
    remoteWorldAnimationRunning = false;
    return;
  }
  const viewportRect = layer.getBoundingClientRect();
  const firstTile = grid.querySelector('.tile[data-x][data-y]');
  if (firstTile) {
    const firstRect = firstTile.getBoundingClientRect();
    const originX = Number(firstTile.dataset.x);
    const originY = Number(firstTile.dataset.y);
    const tileWidth = firstRect.width;
    const tileHeight = firstRect.height;
    for (const [id, state] of remoteWorldVisuals) {
      if (!nearbyWorldPlayers.has(id)) {
        state.marker.remove();
        remoteWorldVisuals.delete(id);
        continue;
      }
      const progress = state.startedAt == null
        ? 1
        : Math.min(1, Math.max(0, (now - state.startedAt) / WORLD_SCROLL_MS));
      const x = state.fromX + (state.toX - state.fromX) * progress;
      const y = state.fromY + (state.toY - state.fromY) * progress;
      state.visualX = x;
      state.visualY = y;
      state.marker.style.left = `${firstRect.left - viewportRect.left + (x - originX + .5) * tileWidth}px`;
      state.marker.style.top = `${firstRect.top - viewportRect.top + (y - originY + .5) * tileHeight}px`;
      state.marker.classList.toggle('is-moving', progress < 1);
      if (progress >= 1) state.startedAt = null;
    }
  }
  requestAnimationFrame(positionRemoteWorldPlayers);
}

function renderNearbyWorldPlayer(otherPlayer) {
  const playerId = Number(otherPlayer?.id);
  if (!Number.isInteger(playerId) || playerId <= 0 ||
      playerId === Number(window.__PLAYER_ID__)) return;

  const x = Number(otherPlayer.map_x ?? otherPlayer.x);
  const y = Number(otherPlayer.map_y ?? otherPlayer.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  if (!isWorldCoordinateInLoadedBuffer(x, y)) {
    nearbyWorldPlayers.delete(playerId);
    remoteWorldVisuals.get(playerId)?.marker.remove();
    remoteWorldVisuals.delete(playerId);
    return;
  }

  const layer = getRemoteWorldLayer();
  if (!layer) return;
  const normalized = {
    ...otherPlayer, id: playerId, map_x: x, map_y: y,
    name: String(otherPlayer.name || 'Adventurer'),
    level: Math.max(1, Number(otherPlayer.level) || 1),
    isPartyMember: Boolean(otherPlayer.isPartyMember)
  };
  nearbyWorldPlayers.set(playerId, normalized);

  let state = remoteWorldVisuals.get(playerId);
  if (!state) {
    const marker = createNearbyWorldPlayerMarker(normalized);
    layer.appendChild(marker);
    state = { marker, fromX: x, fromY: y, toX: x, toY: y,
      visualX: x, visualY: y, startedAt: null };
    remoteWorldVisuals.set(playerId, state);
  } else if (state.toX !== x || state.toY !== y) {
    // Begin from the actual currently displayed location, even when another
    // socket update arrives before the preceding step has finished.
    state.fromX = state.visualX;
    state.fromY = state.visualY;
    state.toX = x;
    state.toY = y;
    state.startedAt = performance.now();
  }

  const marker = state.marker;
  marker.querySelector('.world-nearby-player__name').textContent = normalized.name;
  marker.classList.toggle('is-party-member', normalized.isPartyMember);
  marker.setAttribute('aria-label', `View ${normalized.name}'s player card, level ${normalized.level}`);
  marker.title = `View ${normalized.name}'s player card`;
  if (marker.parentElement !== layer) layer.appendChild(marker);
  if (!remoteWorldAnimationRunning) {
    remoteWorldAnimationRunning = true;
    requestAnimationFrame(positionRemoteWorldPlayers);
  }
}

function renderNearbyWorldPlayers() {
  // Preserve existing marker nodes and in-flight animations on every redraw.
  for (const [id, state] of remoteWorldVisuals) {
    if (!nearbyWorldPlayers.has(id)) {
      state.marker.remove();
      remoteWorldVisuals.delete(id);
    }
  }
  for (const player of nearbyWorldPlayers.values()) renderNearbyWorldPlayer(player);
}

async function resyncNearbyWorldPlayers() {
  try {
    const res =
      await fetch("/world/nearby-players", {
        credentials: "include",
        cache: "no-store"
      });

    if (!res.ok) return;

    const data = await res.json();

    if (!Array.isArray(data?.players)) return;

    nearbyWorldPlayers =
      new Map(
        data.players
          .map(otherPlayer => [
            Number(otherPlayer.id),
            otherPlayer
          ])
          .filter(([playerId]) =>
            Number.isInteger(playerId) &&
            playerId > 0
          )
      );

    // Update markers in place during resync; only remove players no longer nearby.
    const liveIds = new Set(nearbyWorldPlayers.keys());
    for (const [id, state] of remoteWorldVisuals) {
      if (!liveIds.has(id)) { state.marker.remove(); remoteWorldVisuals.delete(id); }
    }
    for (const otherPlayer of nearbyWorldPlayers.values()) {
      renderNearbyWorldPlayer(otherPlayer);
    }
  } catch (err) {
    console.warn(
      "Unable to resync nearby world players:",
      err
    );
  }
}


async function connectWorldPresenceSocket() {
  if (
    worldPresenceSocketBound &&
    worldPresenceSocket
  ) {
    return worldPresenceSocket;
  }

  try {
    let socket =
      window.GFSocket;

    if (
      !socket &&
      window.GFSocketReady
    ) {
      socket =
        await window.GFSocketReady;
    }

    if (
      !socket ||
      typeof socket.on !==
        "function"
    ) {
      console.warn(
        "World presence websocket is unavailable."
      );

      return null;
    }

    worldPresenceSocket =
      socket;

    if (
      !worldPresenceSocketBound
    ) {
      worldPresenceSocketBound =
        true;

      socket.on(
        "world:player-presence",
        payload => {
          const playerId =
            Number(
              payload?.playerId
            );

          if (
            !Number.isInteger(
              playerId
            ) ||
            playerId <= 0 ||
            playerId ===
              Number(
                window.__PLAYER_ID__
              )
          ) {
            return;
          }

          if (
            payload?.online === false
          ) {
            nearbyWorldPlayers.delete(
              playerId
            );

            document
              .querySelector(
                `.world-nearby-player[data-player-id="${playerId}"]`
              )
              ?.remove();
            remoteWorldVisuals.delete(playerId);

            return;
          }

          /*
           * A newly connected player may already be standing inside our
           * current 11x11 buffer. Refresh once so their location and party
           * relationship come from the authoritative nearby-player query.
           */
          if (
            payload?.online === true
          ) {
            void resyncNearbyWorldPlayers();
          }
        }
      );

      socket.on(
        "world:player-moved",
        payload => {
          const playerId =
            Number(
              payload?.playerId
            );

          if (
            !Number.isInteger(
              playerId
            ) ||
            playerId <= 0 ||
            playerId ===
              Number(
                window.__PLAYER_ID__
              )
          ) {
            return;
          }

          const existing =
            nearbyWorldPlayers.get(
              playerId
            );

          renderNearbyWorldPlayer({
            id: playerId,
            name:
              payload?.name ??
              existing?.name ??
              "Adventurer",
            level:
              payload?.level ??
              existing?.level ??
              1,
            map_x:
              Number(
                payload?.x
              ),
            map_y:
              Number(
                payload?.y
              ),
            isPartyMember:
              Array.isArray(
                payload?.partyMemberIds
              )
                ? payload.partyMemberIds.includes(
                    Number(
                      window.__PLAYER_ID__
                    )
                  )
                : Boolean(
                    existing?.isPartyMember
                  )
          });
        }
      );
    }

    return socket;
  } catch (err) {
    console.warn(
      "Unable to bind World presence websocket:",
      err
    );

    return null;
  }
}

// Initial page load — still fetches /world/partial directly
async function refreshWorld() {
  const res = await fetch("/world/partial", {
    credentials: "include"
  });

  const data = await res.json();

  renderWorldFromData(data);
  updateNavHUD(data);

  if (window.GFWorldEvents?.syncFromCurrentRegion) {
    await window.GFWorldEvents.syncFromCurrentRegion();
  }

  // NEW
  await loadNearbyObjects();
}

function enterTown() {
  window.location.href = "/town/enter";
}

let enteringDungeon =
  false;


async function connectDungeonSocket() {
  if (
    dungeonSocketBound &&
    dungeonSocket
  ) {
    return dungeonSocket;
  }

  try {
    let socket =
      window.GFSocket;

    if (
      !socket &&
      window.GFSocketReady
    ) {
      socket =
        await window.GFSocketReady;
    }

    if (
      !socket ||
      typeof socket.on !==
        "function"
    ) {
      console.warn(
        "Dungeon websocket is unavailable."
      );

      return null;
    }

    dungeonSocket =
      socket;

    if (
      !dungeonSocketBound
    ) {
      dungeonSocketBound =
        true;

      /*
       * Every ready-check mutation is pushed here immediately.
       * This is what makes the modal appear for party members
       * without them clicking Enter Dungeon themselves.
       */
      socket.on(
        "dungeon:ready-check",
        async (
          payload
        ) => {
          const check =
            payload?.readyCheck;

          if (
            !check
          ) {
            return;
          }

          const incomingReadyCheckId =
            Number(
              check.id
            );

          if (
            resolvedDungeonReadyCheckIds.has(
              incomingReadyCheckId
            )
          ) {
            return;
          }

          const me =
            (
              check.players ??
              []
            ).find(
              player =>
                Number(
                  player.playerId
                ) ===
                Number(
                  window.__PLAYER_ID__ ??
                  dungeonReadySelfId
                )
            );

          /*
           * Ignore malformed broadcasts not containing this player.
           * The server already targets frozen roster members directly,
           * but this protects us from stale party-room subscriptions.
           */
          const sameVisibleCheck =
            Number(
              dungeonReadyCheck?.id
            ) ===
            Number(
              check.id
            );

          if (
            !me &&
            !sameVisibleCheck
          ) {
            return;
          }

          if (
            me
          ) {
            dungeonReadySelfId =
              Number(
                me.playerId
              );
          }

          /*
           * A completed ready check must NEVER be rendered again.
           * Rendering first would remove .hidden and put the ready
           * modal back over the newly-opened Dungeon modal.
           */
          if (
            check.status ===
            "completed"
          ) {
            const resolvedId =
              Number(
                check.id
              );

            if (
              Number.isInteger(
                resolvedId
              ) &&
              resolvedId > 0
            ) {
              resolvedDungeonReadyCheckIds.add(
                resolvedId
              );
            }

            dungeonReadyFetchGeneration++;

            document
              .getElementById(
                "dungeonReadyModal"
              )
              ?.remove();

            await transitionDungeonReadyCheck(
              check
            );

            return;
          }

          renderDungeonReadyCheck(
            check
          );

          if (
            check.status ===
              "cancelled" ||
            check.status ===
              "expired"
          ) {
            setTimeout(
              closeDungeonReadyModal,
              900
            );
          }
        }
      );

      socket.on(
        "dungeon:ready-check-resolved",
        async (
          payload
        ) => {
          const check =
            payload?.readyCheck;

          if (
            !check
          ) {
            return;
          }

          /*
           * This event is emitted directly to every frozen ready-check
           * participant's private player socket room. Do not gate it on
           * dungeonReadySelfId: a non-initiating player may receive this
           * before their fallback REST poll ever learns their own ID.
           */
          if (
            check.status ===
            "completed"
          ) {
            const resolvedId =
              Number(
                check.id
              );

            if (
              Number.isInteger(
                resolvedId
              ) &&
              resolvedId > 0
            ) {
              resolvedDungeonReadyCheckIds.add(
                resolvedId
              );
            }

            dungeonReadyFetchGeneration++;

            document
              .getElementById(
                "dungeonReadyModal"
              )
              ?.remove();

            await transitionDungeonReadyCheck(
              check
            );

            return;
          }

          if (
            check.status ===
              "cancelled" ||
            check.status ===
              "expired"
          ) {
            renderDungeonReadyCheck(
              check
            );

            setTimeout(
              closeDungeonReadyModal,
              700
            );
          }
        }
      );


      socket.on(
        "dungeon:changed",
        async () => {
          /*
           * Reserved for broader Dungeon lifecycle updates.
           * Refresh active Dungeon state when we begin using this event.
           */
        }
      );

      socket.on(
        "connect",
        () => {
          socket.emit(
            "dungeon:subscribe"
          );
        }
      );
    }

    /*
     * Subscribe immediately if already connected. This joins the
     * current Dungeon party room for future party-wide updates.
     */
    if (
      socket.connected
    ) {
      socket.emit(
        "dungeon:subscribe"
      );
    }

    return socket;
  } catch (
    error
  ) {
    console.error(
      "Dungeon websocket setup failed:",
      error
    );

    return null;
  }
}


function ensureDungeonReadyModal() {
  let modal = document.getElementById("dungeonReadyModal");

  if (modal) return modal;

  document.body.insertAdjacentHTML("beforeend", `
    <div id="dungeonReadyModal" class="dungeon-ready-modal hidden" role="dialog" aria-modal="true">
      <div class="dungeon-ready-backdrop" aria-hidden="true"></div>

      <section class="dungeon-ready-card frame-host">
        <span class="frame-border panel" aria-hidden="true"></span>

        <header class="dungeon-ready-header">
          <div>
            <div class="dungeon-ready-kicker">Dungeon Expedition</div>
            <h2 id="dungeonReadyTitle">Ready Check</h2>
          </div>

          <div id="dungeonReadyCountdown" class="dungeon-ready-countdown">0:30</div>
        </header>

        <div class="dungeon-ready-content">
          <p id="dungeonReadyStatus" class="dungeon-ready-status">
            Waiting for the party...
          </p>

          <div id="dungeonReadyParticipants" class="dungeon-ready-participants"></div>
          <div id="dungeonReadyError" class="dungeon-ready-error" hidden></div>
        </div>

        <footer class="dungeon-ready-footer">
          <button id="dungeonReadyToggleBtn" class="dungeon-btn dungeon-btn--primary" type="button">
            Ready
          </button>

          <button id="dungeonReadyCancelBtn" class="dungeon-btn dungeon-btn--ghost" type="button">
            Cancel
          </button>
        </footer>
      </section>
    </div>
  `);

  modal = document.getElementById("dungeonReadyModal");

  document.getElementById("dungeonReadyToggleBtn")
    ?.addEventListener("click", toggleDungeonReadyState);

  document.getElementById("dungeonReadyCancelBtn")
    ?.addEventListener("click", cancelDungeonReadyCheck);

  return modal;
}

function showDungeonReadyError(message = "") {
  const root = document.getElementById("dungeonReadyError");
  if (!root) return;

  root.hidden = !message;
  root.textContent = message;
}

function stopDungeonReadyTimers() {
  if (dungeonReadyPollTimer) {
    clearInterval(dungeonReadyPollTimer);
    dungeonReadyPollTimer = null;
  }

  if (dungeonReadyCountdownTimer) {
    clearInterval(dungeonReadyCountdownTimer);
    dungeonReadyCountdownTimer = null;
  }
}

function closeDungeonReadyModal() {
  stopDungeonReadyTimers();

  dungeonReadyCheck =
    null;

  dungeonReadyBusy =
    false;

  enteringDungeon =
    false;

  document
    .getElementById(
      "dungeonReadyModal"
    )
    ?.remove();
}

function renderDungeonReadyCountdown() {
  const root = document.getElementById("dungeonReadyCountdown");
  if (!root || !dungeonReadyCheck) return;

  if (dungeonReadyCheck.status !== "pending") {
    root.textContent = "0:00";
    return;
  }

  const remaining = Math.max(
    0,
    new Date(dungeonReadyCheck.expiresAt).getTime() - Date.now()
  );

  const seconds = Math.ceil(remaining / 1000);

  root.textContent = `0:${String(seconds).padStart(2, "0")}`;
}

function renderDungeonReadyCheck(check) {
  if (!check) {
    return;
  }

  const readyCheckId =
    Number(
      check.id
    );

  const dungeonModal =
    document.getElementById(
      "dungeonModal"
    );

  const dungeonAlreadyOpen =
    Boolean(
      dungeonModal &&
      !dungeonModal.classList.contains(
        "hidden"
      )
    );

  /*
   * Never recreate the ready-check modal after this check has
   * completed, and never allow any ready-check UI to sit over
   * an already-open Dungeon session.
   */
  if (
    resolvedDungeonReadyCheckIds.has(
      readyCheckId
    ) ||
    dungeonAlreadyOpen
  ) {
    document
      .getElementById(
        "dungeonReadyModal"
      )
      ?.remove();

    return;
  }

  dungeonReadyCheck = check;

  const modal = ensureDungeonReadyModal();
  modal?.classList.remove("hidden");

  const title = document.getElementById("dungeonReadyTitle");
  if (title) title.textContent = check.dungeonName || "Dungeon Ready Check";

  const players = Array.isArray(check.players) ? check.players : [];
  const readyCount = players.filter(player => player.isReady).length;

  const status = document.getElementById("dungeonReadyStatus");

  if (status) {
    status.textContent =
      check.status === "pending"
        ? `${readyCount} of ${players.length} adventurers ready`
        : check.status === "completed"
          ? "The expedition is entering the dungeon..."
          : check.status === "expired"
            ? "The ready check expired."
            : "The ready check was cancelled.";
  }

  const list = document.getElementById("dungeonReadyParticipants");

  if (list) {
    list.innerHTML = players.map(player => `
      <div class="dungeon-ready-player ${player.isReady ? "is-ready" : ""}">
        <div>
          <strong>${escapeHtml(player.name)}</strong>
          <span>
            ${player.className ? `${escapeHtml(player.className)} • ` : ""}
            Lv. ${Number(player.level)}
          </span>
        </div>

        <div class="dungeon-ready-player__state">
          ${player.isReady ? "✓ Ready" : "… Waiting"}
        </div>
      </div>
    `).join("");
  }

  const me = players.find(
    player => Number(player.playerId) === Number(dungeonReadySelfId)
  );

  const toggle = document.getElementById("dungeonReadyToggleBtn");

  if (toggle) {
    toggle.disabled = dungeonReadyBusy || check.status !== "pending";
    toggle.textContent = me?.isReady ? "Unready" : "Ready";
  }

  const cancel = document.getElementById("dungeonReadyCancelBtn");

  if (cancel) {
    const canCancel =
      Number(check.createdByPlayerId) === Number(dungeonReadySelfId) ||
      Boolean(me?.isLeader);

    cancel.style.display = canCancel ? "inline-block" : "none";
    cancel.disabled = dungeonReadyBusy || check.status !== "pending";
  }

  renderDungeonReadyCountdown();
}

async function transitionDungeonReadyCheck(check) {
  if (
    check?.status !== "completed" ||
    !check.instanceId
  ) {
    return;
  }

  const readyCheckId =
    Number(
      check.id
    );

  /*
   * Mark this check resolved immediately. Any older pending snapshot
   * already in flight will be ignored when it eventually returns.
   */
  if (
    Number.isInteger(
      readyCheckId
    ) &&
    readyCheckId > 0
  ) {
    resolvedDungeonReadyCheckIds.add(
      readyCheckId
    );
  }

  dungeonReadyFetchGeneration++;

  if (
    dungeonReadyTransitioning
  ) {
    /*
     * Even if another completion handler is already opening the
     * Dungeon, make absolutely sure this overlay is gone.
     */
    document
      .getElementById(
        "dungeonReadyModal"
      )
      ?.remove();

    return;
  }

  dungeonReadyTransitioning =
    true;

  stopDungeonReadyTimers();

  dungeonReadyCheck =
    null;

  dungeonReadyBusy =
    false;

  enteringDungeon =
    false;

  document
    .getElementById(
      "dungeonReadyModal"
    )
    ?.remove();

  try {
    if (
      typeof openDungeonModal ===
      "function"
    ) {
      await openDungeonModal();
    } else {
      window.location.href =
        "/dungeon";

      return;
    }

    /*
     * Final DOM guarantee. If an old async render raced with the
     * Dungeon opening, remove the ready overlay again afterward.
     */
    document
      .getElementById(
        "dungeonReadyModal"
      )
      ?.remove();
  } catch (error) {
    console.error(
      "Failed to transition into Dungeon:",
      error
    );
  } finally {
    dungeonReadyTransitioning =
      false;
  }
}

async function fetchDungeonReadyCheck() {
  const fetchGeneration =
    dungeonReadyFetchGeneration;

  try {
    const response =
      await fetch(
        "/api/dungeons/ready-check",
        {
          credentials:
            "include",
          cache:
            "no-store"
        }
      );

    const data =
      await response.json();

    /*
     * A completion event happened while this request was in flight.
     * Its response is now stale and must not touch the ready UI.
     */
    if (
      fetchGeneration !==
      dungeonReadyFetchGeneration
    ) {
      return null;
    }

    if (
      !response.ok ||
      data.ok === false
    ) {
      throw new Error(
        data.error ||
        "Unable to load Dungeon ready check."
      );
    }

    dungeonReadySelfId =
      Number(
        data.playerId ||
        0
      ) ||
      dungeonReadySelfId;

    if (
      !data.readyCheck
    ) {
      if (
        dungeonReadyCheck
      ) {
        try {
          const activeResponse =
            await fetch(
              "/api/dungeons/active",
              {
                credentials:
                  "include",
                cache:
                  "no-store"
              }
            );

          const activeData =
            await activeResponse.json();

          if (
            fetchGeneration !==
            dungeonReadyFetchGeneration
          ) {
            return null;
          }

          if (
            activeResponse.ok &&
            activeData?.dungeon
          ) {
            stopDungeonReadyTimers();

            dungeonReadyCheck =
              null;

            dungeonReadyBusy =
              false;

            enteringDungeon =
              false;

            document
              .getElementById(
                "dungeonReadyModal"
              )
              ?.remove();

            if (
              typeof openDungeonModal ===
              "function"
            ) {
              await openDungeonModal();
            } else {
              window.location.href =
                "/dungeon";
            }

            document
              .getElementById(
                "dungeonReadyModal"
              )
              ?.remove();

            return null;
          }
        } catch (
          activeError
        ) {
          console.warn(
            "Could not verify Dungeon after ready-check cleanup:",
            activeError
          );
        }

        closeDungeonReadyModal();
      }

      return null;
    }

    const readyCheckId =
      Number(
        data.readyCheck.id
      );

    if (
      resolvedDungeonReadyCheckIds.has(
        readyCheckId
      )
    ) {
      return null;
    }

    if (
      data.readyCheck.status ===
      "completed"
    ) {
      await transitionDungeonReadyCheck(
        data.readyCheck
      );

      return data.readyCheck;
    }

    renderDungeonReadyCheck(
      data.readyCheck
    );

    if (
      data.readyCheck.status !==
      "pending"
    ) {
      setTimeout(
        closeDungeonReadyModal,
        900
      );
    }

    return data.readyCheck;
  } catch (error) {
    console.warn(
      "Dungeon ready-check refresh failed:",
      error
    );

    return null;
  }
}

function startDungeonReadyPolling() {
  stopDungeonReadyTimers();

  /*
   * WebSocket is authoritative for live updates.
   * This slow poll is only a reconnect/fallback safety net.
   */
  dungeonReadyPollTimer = window.setInterval(
    fetchDungeonReadyCheck,
    5000
  );

  dungeonReadyCountdownTimer = window.setInterval(
    renderDungeonReadyCountdown,
    200
  );
}

async function toggleDungeonReadyState() {
  if (
    dungeonReadyBusy ||
    !dungeonReadyCheck ||
    dungeonReadyCheck.status !== "pending"
  ) {
    return;
  }

  dungeonReadyBusy = true;
  showDungeonReadyError("");

  try {
    const me = dungeonReadyCheck.players?.find(
      player => Number(player.playerId) === Number(dungeonReadySelfId)
    );

    const response = await fetch("/api/dungeons/ready-check/ready", {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        ready: !Boolean(me?.isReady)
      })
    });

    const data = await response.json();

    if (!response.ok || data.ok === false) {
      throw new Error(data.error || "Unable to update ready state.");
    }

    dungeonReadySelfId = Number(data.playerId || 0) || dungeonReadySelfId;
    renderDungeonReadyCheck(data.readyCheck);

    if (data.readyCheck?.status === "completed") {
      await transitionDungeonReadyCheck(data.readyCheck);
    }
  } catch (error) {
    showDungeonReadyError(error?.message || "Unable to update ready state.");
  } finally {
    dungeonReadyBusy = false;

    if (dungeonReadyCheck) {
      renderDungeonReadyCheck(dungeonReadyCheck);
    }
  }
}

async function cancelDungeonReadyCheck() {
  if (
    dungeonReadyBusy ||
    !dungeonReadyCheck ||
    dungeonReadyCheck.status !== "pending"
  ) {
    return;
  }

  dungeonReadyBusy = true;
  showDungeonReadyError("");

  try {
    const response = await fetch("/api/dungeons/ready-check/cancel", {
      method: "POST",
      credentials: "include"
    });

    const data = await response.json();

    if (!response.ok || data.ok === false) {
      throw new Error(data.error || "Unable to cancel Dungeon ready check.");
    }

    renderDungeonReadyCheck(data.readyCheck);
    setTimeout(closeDungeonReadyModal, 700);
  } catch (error) {
    showDungeonReadyError(error?.message || "Unable to cancel Dungeon ready check.");
  } finally {
    dungeonReadyBusy = false;
  }
}


async function enterDungeonFromWorld() {
  if (
    isInCombat() ||
    enteringDungeon
  ) {
    return;
  }

  enteringDungeon =
    true;

  const button =
    document.getElementById(
      "enter-dungeon-btn"
    );

  if (button) {
    button.disabled =
      true;

    button.textContent =
      "Entering...";
  }

  try {
    /*
     * Ensure the current player is subscribed before the leader starts
     * the check. Other party members are still guaranteed delivery via
     * their private player socket rooms.
     */
    await connectDungeonSocket();

    /*
     * Resolve the dungeon from the player's current tile.
     * This keeps the world frontend generic; it does not
     * hard-code Stormvault's dungeon ID.
     */
    const resolveResponse =
      await fetch(
        "/world/current-dungeon",
        {
          credentials:
            "include",
          cache:
            "no-store"
        }
      );

    const resolved =
      await resolveResponse.json();

    if (
      !resolveResponse.ok ||
      resolved.ok === false ||
      !resolved.dungeon?.id
    ) {
      throw new Error(
        resolved.error ===
          "not_on_dungeon_tile"
          ? "You must stand on the dungeon entrance."
          : resolved.error ===
              "dungeon_not_configured"
            ? "This dungeon entrance is not configured yet."
            : resolved.error ||
              "Unable to identify this dungeon."
      );
    }

    const dungeonId =
      Number(
        resolved.dungeon.id
      );

    /*
     * If the player already has an active dungeon,
     * rejoin that run instead of treating it as an error.
     */
    const activeResponse =
      await fetch(
        "/api/dungeons/active",
        {
          credentials:
            "include",
          cache:
            "no-store"
        }
      );

    const activeData =
      await activeResponse.json();

    if (
      activeResponse.ok &&
      activeData?.dungeon
    ) {
      if (
        typeof openDungeonModal ===
        "function"
      ) {
        await openDungeonModal();
      } else {
        window.location.href =
          "/dungeon";
      }

      return;
    }

    const readyResponse =
      await fetch(
        `/api/dungeons/${dungeonId}/ready-check/start`,
        {
          method: "POST",
          credentials: "include"
        }
      );

    const readyData =
      await readyResponse.json();

    if (
      !readyResponse.ok ||
      readyData.ok === false
    ) {
      throw new Error(
        readyData.error ||
        "Unable to start Dungeon ready check."
      );
    }

    dungeonReadySelfId =
      Number(
        readyData.playerId ||
        0
      ) ||
      dungeonReadySelfId;

    if (readyData.readyCheck) {
      renderDungeonReadyCheck(
        readyData.readyCheck
      );
    }

    if (
      readyData.readyCheck?.status ===
      "completed"
    ) {
      await transitionDungeonReadyCheck(
        readyData.readyCheck
      );

      return;
    }

    startDungeonReadyPolling();
    enteringDungeon = false;

  } catch (err) {
    console.error(
      "Dungeon entry failed:",
      err
    );

    showErrorToast(
      err?.message ||
      "Unable to enter the dungeon.",
      "Dungeon Entry Failed"
    );

    if (button) {
      button.disabled =
        false;

      button.textContent =
        "Enter Dungeon";
    }

    enteringDungeon =
      false;
  }
}

window.enterDungeonFromWorld =
  enterDungeonFromWorld;

// =======================
// MOVEMENT
// =======================
// Classic tile-RPG movement: key state is continuous, but the authoritative
// server position remains integer-based. A released key finishes the current
// tile step, then stops cleanly on the next tile center.
const heldWorldDirections = new Set();
let mostRecentWorldDirection = null;
let gfClickTarget = null;
function gfClickDirection() {
  if (!gfClickTarget || !currentWorldPlayerPosition) return null;
  const start = currentWorldPlayerPosition;
  const key = (x,y) => `${x},${y}`;
  const goal = key(gfClickTarget.x,gfClickTarget.y);
  const queue = [{...start,first:null}], seen = new Set([key(start.x,start.y)]);
  for (let i=0;i<queue.length;i++) {
    const p=queue[i];
    if(key(p.x,p.y)===goal){if(!p.first)gfClickTarget=null;return p.first;}
    for(const [dir,dx,dy] of [['north',0,-1],['south',0,1],['west',-1,0],['east',1,0]]){
      const x=p.x+dx,y=p.y+dy,k=key(x,y),tile=worldTileCache.get(k);
      if(seen.has(k)||!tile||['water','void'].includes(String(tile.terrain).toLowerCase()))continue;
      seen.add(k);queue.push({x,y,first:p.first||dir});
    }
  }
  gfClickTarget=null;return null;
}
document.addEventListener('click', e => {
  if(!window.GFWorldEngine?.enabled || isInCombat() || pendingCombatEnemy || moveLock || heldWorldDirections.size) return;
  if(e.target.closest('button,a,input,.world-nearby-player,.tile-overlay,.resource-node-marker,.gf-treasure-chest,.hunt-target-marker,.hunt-clue-marker'))return;
  const tile=e.target.closest('#Grid > .tile');
  if(!tile)return;
  gfClickTarget={x:Number(tile.dataset.x),y:Number(tile.dataset.y)};
  continueHeldWorldMovement();
});

function directionFromWorldKey(key) {
  switch (String(key || "").toLowerCase()) {
    case "arrowup":
    case "w":
      return "north";
    case "arrowdown":
    case "s":
      return "south";
    case "arrowleft":
    case "a":
      return "west";
    case "arrowright":
    case "d":
      return "east";
    default:
      return null;
  }
}

function getHeldWorldDirection() {
  if (
    mostRecentWorldDirection &&
    heldWorldDirections.has(mostRecentWorldDirection)
  ) {
    return mostRecentWorldDirection;
  }

  return heldWorldDirections.values().next().value || null;
}

function isWorldTypingTarget(target) {
  const tag = String(target?.tagName || "").toLowerCase();

  return (
    tag === "input" ||
    tag === "textarea" ||
    tag === "select" ||
    target?.isContentEditable
  );
}

function continueHeldWorldMovement() {
  if (moveLock || isInCombat() || pendingCombatEnemy) return;

  const dir = getHeldWorldDirection() || gfClickDirection();
  if (!dir) {
    setWorldPlayerMotion(lastMoveDir || "south", false);
    return;
  }

  void moveWorld(dir);
}

document.addEventListener("keydown", (e) => {
  const dir = directionFromWorldKey(e.key);
  if (!dir || isWorldTypingTarget(e.target)) return;

  e.preventDefault();

  if (isInCombat()) return;

  gfClickTarget = null;
  const wasHeld = heldWorldDirections.has(dir);
  heldWorldDirections.add(dir);
  mostRecentWorldDirection = dir;

  if (!wasHeld) {
    continueHeldWorldMovement();
  }
});

document.addEventListener("keyup", (e) => {
  const dir = directionFromWorldKey(e.key);
  if (!dir || isWorldTypingTarget(e.target)) return;

  e.preventDefault();
  heldWorldDirections.delete(dir);

  if (mostRecentWorldDirection === dir) {
    mostRecentWorldDirection = null;
  }
});

window.addEventListener("blur", () => {
  gfClickTarget = null;
  heldWorldDirections.clear();
  mostRecentWorldDirection = null;
});


async function syncWorldAudio(region, terrain) {
  let audio = window.GFAudio;

  if (
    !audio ||
    typeof audio.playRegionMusic !== "function" ||
    typeof audio.playTerrainAmbience !== "function"
  ) {
    try {
      audio = await window.GFAudioReady;
    } catch (err) {
      console.warn(
        "Unable to initialize Guildforge world audio:",
        err
      );
      return;
    }
  }

  if (!audio) return;

  const tasks = [];

  if (
    region &&
    typeof audio.playRegionMusic === "function"
  ) {
    tasks.push(
      audio.playRegionMusic(region)
    );
  }

  if (
    terrain &&
    typeof audio.playTerrainAmbience === "function"
  ) {
    tasks.push(
      audio.playTerrainAmbience(terrain)
    );
  }

  if (document.body && terrain) {
    document.body.dataset.gfTerrain =
      String(terrain);
  }

  if (!tasks.length) return;

  await Promise.allSettled(tasks);
}

async function moveWorld(dir) {
  dir = normalizeMoveDir(dir);

  if (!dir || isInCombat() || moveLock) return;

  const moveStartedAt = performance.now();

  moveLock = true;
  lastMoveDir = dir;
  lastMoveAt = Date.now();

  console.log(`[MOVE ${dir}] start`);

  // Begin visual travel immediately. The network request runs in parallel,
  // so the world starts moving on the same frame the key is pressed.
  const animationStartedAt = performance.now();

  const visualStepPromise =
    animateWorldTravelStep(dir).then(() => {
      console.log(
        `[MOVE ${dir}] animation finished: ${Math.round(
          performance.now() - animationStartedAt
        )}ms`
      );
    });

  let movementReleased = false;

  /*
   * Release the movement lock as soon as the server-confirmed world buffer
   * has been installed. Non-critical UI/network work is allowed to finish
   * afterward so held WASD does not pause on every tile boundary.
   */
  function releaseMovementForNextStep() {
    if (movementReleased) return;

    movementReleased = true;

    // Preserve the original 500 ms per-tile pace even when the server
    // responds faster than the visual animation. Keep the lock until then.
    const remainingCooldownMs = Math.max(
      0,
      MOVE_COOLDOWN_MS - (Date.now() - lastMoveAt)
    );
    window.setTimeout(() => {
      moveLock = false;

      if (!isInCombat() && !pendingCombatEnemy && (heldWorldDirections.size || gfClickTarget)) {
        continueHeldWorldMovement();
      } else {
        setWorldPlayerMotion(lastMoveDir || dir, false);
      }
    }, remainingCooldownMs);

    console.log(
      `[MOVE ${dir}] movement unlocked: ${Math.round(
        performance.now() - moveStartedAt
      )}ms`
    );

  }

  try {
    const requestStartedAt =
      performance.now();

    const responsePromise =
      fetch(`/world/move/${dir}`, {
        credentials: "include",
        cache: "no-store"
      }).then(async res => {
        const responseReceivedAt =
          performance.now();

        const data =
          await res.json();

        console.log(
          `[MOVE ${dir}] server + JSON: ${Math.round(
            performance.now() - requestStartedAt
          )}ms`,
          `(response headers: ${Math.round(
            responseReceivedAt - requestStartedAt
          )}ms)`
        );

        return {
          res,
          data
        };
      });

    const waitStartedAt =
      performance.now();

    const [responseResult] =
      await Promise.all([
        responsePromise,
        visualStepPromise
      ]);

    console.log(
      `[MOVE ${dir}] animation + server barrier: ${Math.round(
        performance.now() - waitStartedAt
      )}ms`,
      `(total: ${Math.round(
        performance.now() - moveStartedAt
      )}ms)`
    );

    const { res, data } =
      responseResult;

    if (!res.ok || !data?.success) {
      gfClickTarget = null;
      const rollbackStartedAt =
        performance.now();

      await animateWorldRollback(dir);

      console.log(
        `[MOVE ${dir}] rollback: ${Math.round(
          performance.now() - rollbackStartedAt
        )}ms`
      );

      return;
    }

    // Install the newly-centered 11x11 buffer immediately at the tile boundary.
    const renderStartedAt =
      performance.now();

    if (data.world) {
      renderWorldFromData(
        data.world
      );

      // Movement responses are socket-first for other-player state. Re-render
      // known players against our new viewport, with an occasional lightweight
      // authoritative resync for stationary players we may have walked toward.
      renderNearbyWorldPlayers();

      successfulWorldMovesSincePlayerResync += 1;

      if (
        successfulWorldMovesSincePlayerResync >=
        WORLD_PLAYER_RESYNC_EVERY_MOVES
      ) {
        successfulWorldMovesSincePlayerResync = 0;
        void resyncNearbyWorldPlayers();
      }
    } else {
      resetWorldGridToBase();
    }

    console.log(
      `[MOVE ${dir}] world render: ${Math.round(
        performance.now() - renderStartedAt
      )}ms`
    );

    /*
     * Combat must be handled BEFORE unlocking movement. If this step triggered
     * an encounter, held movement is cleared and no next tile step may start.
     */
    if (
      data.inCombat &&
      data.enemy
    ) {
      gfClickTarget = null;
      heldWorldDirections.clear();
      mostRecentWorldDirection =
        null;

      setWorldPlayerMotion(
        dir,
        false
      );

      pendingCombatEnemy =
        data.enemy;

      queueCombatOpen();
    }

    /*
     * This is the important smoothing change:
     * once the authoritative position and visual buffer agree, movement is
     * free to continue. Everything below is presentation/support work.
     */
    releaseMovementForNextStep();

    const postMoveStartedAt =
      performance.now();

    /*
     * None of these should block the next tile animation.
     */
    syncWorldAudio(
      data.region,
      data.terrain
    ).catch(err => {
      console.warn(
        "Unable to sync world audio after movement:",
        err
      );
    });

    if (data.nearbyObjects) {
      const nearbyStartedAt =
        performance.now();

      renderNearbyObjects(
        buildNearbyObjectsFromWorldCache(data.nearbyObjects)
      );

      console.log(
        `[MOVE ${dir}] nearby objects render: ${Math.round(
          performance.now() - nearbyStartedAt
        )}ms`
      );
    }

    if (data.regionData) {
      const regionHeaderStartedAt =
        performance.now();

      renderRegionHeader(
        data.regionData
      );

      console.log(
        `[MOVE ${dir}] region header render: ${Math.round(
          performance.now() - regionHeaderStartedAt
        )}ms`
      );

      if (
        data.regionChanged &&
        window.GFWorldEvents?.setRegion &&
        data.regionData.region_id != null
      ) {
        const eventSyncStartedAt =
          performance.now();

        /*
         * Fire-and-forget. World Event panel synchronization is not movement
         * critical and should never hold the player at a tile center.
         */
        Promise.resolve(
          window.GFWorldEvents.setRegion(
            Number(
              data.regionData.region_id
            )
          )
        )
          .then(() => {
            console.log(
              `[MOVE ${dir}] world-event region sync: ${Math.round(
                performance.now() - eventSyncStartedAt
              )}ms`
            );
          })
          .catch(err => {
            console.warn(
              "Unable to sync World Event region after movement:",
              err
            );
          });
      }
    }

    if (
      String(
        data.terrain || ""
      ).toLowerCase() ===
      "dungeon"
    ) {
      const dungeonHeaderStartedAt =
        performance.now();

      /*
       * Dungeon header lookup is also presentation-only. Do not block travel.
       */
      Promise.resolve(
        renderDungeonWorldHeaderIfNeeded(
          data.terrain
        )
      )
        .then(() => {
          console.log(
            `[MOVE ${dir}] dungeon header sync: ${Math.round(
              performance.now() - dungeonHeaderStartedAt
            )}ms`
          );
        })
        .catch(err => {
          console.warn(
            "Unable to sync Dungeon world header:",
            err
          );
        });
    }

    const hudStartedAt =
      performance.now();

    updateNavHUD(data);

    console.log(
      `[MOVE ${dir}] HUD update: ${Math.round(
        performance.now() - hudStartedAt
      )}ms`
    );

    if (
      data.huntProgress?.advanced
    ) {
      showHuntProgress(
        data.huntProgress
      );
    }

    console.log(
      `[MOVE ${dir}] post-move work dispatched: ${Math.round(
        performance.now() - postMoveStartedAt
      )}ms`
    );

    console.log(
      `[MOVE ${dir}] TOTAL function path: ${Math.round(
        performance.now() - moveStartedAt
      )}ms`
    );
  } catch (err) {
    gfClickTarget = null;
    console.error(
      "World movement failed",
      err
    );

    const rollbackStartedAt =
      performance.now();

    await animateWorldRollback(
      dir
    );

    console.log(
      `[MOVE ${dir}] error rollback: ${Math.round(
        performance.now() - rollbackStartedAt
      )}ms`
    );
  } finally {
    /*
     * Success releases movement early above. This fallback only handles
     * failed/rejected/error paths so the movement lock can never get stuck.
     */
    if (!movementReleased) {
      releaseMovementForNextStep();
    }
  }
}

// =======================
// NEARBY OBJECTS / INTERACTIONS
// =======================

// Initial page load — still fetches directly
async function loadNearbyObjects() {
  try {
    const res = await fetch("/api/world/nearby-objects", {
      credentials: "include"
    });
    const data = await res.json();

    if (!data?.success) {
      renderNearbyObjects([]);
      return;
    }

    renderNearbyObjects(data.objects || []);
  } catch (err) {
    console.error("Failed to load nearby objects", err);
    renderNearbyObjects([]);
  }
}

function buildNearbyObjectsFromWorldCache(serverObjects = []) {
  const playerX = Number(currentWorldPlayerPosition?.x);
  const playerY = Number(currentWorldPlayerPosition?.y);

  // Ordinary world objects come from the merged 11x11 cache. Movement only
  // receives an entering strip, so using the server movement list alone would
  // make previously visible interactables disappear from the sidebar.
  const cachedWorldObjects = Array.from(worldObjectCache.values()).map(obj => {
    const x = Number(obj?.x);
    const y = Number(obj?.y);
    const interactionRadius = Math.max(0, Number(obj?.interaction_radius) || 1);
    const distance = Math.abs(playerX - x) + Math.abs(playerY - y);

    return {
      id: Number(obj?.id),
      name: String(obj?.name || "Unknown Object"),
      object_type: String(obj?.object_type || "quest"),
      region_name: obj?.region_name ?? null,
      x,
      y,
      interaction_radius: interactionRadius,
      inRange: distance <= interactionRadius,
      distance,
      icon: obj?.icon ?? null
    };
  });

  // Hunt clues/targets and world-event interactions are dynamic collections
  // that are not stored in worldObjectCache. Keep those from the authoritative
  // movement response and discard its ordinary strip objects to avoid duplicates.
  const dynamicTypes = new Set([
    "hunt_clue",
    "hunt_target",
    "world_event_interact",
    "treasure_chest"
  ]);

  const dynamicObjects = Array.isArray(serverObjects)
    ? serverObjects.filter(obj => dynamicTypes.has(String(obj?.object_type || "")))
    : [];

  return [
    ...cachedWorldObjects,
    ...dynamicObjects
  ];
}

function renderNearbyObjects(objects) {
  const list = document.getElementById("worldInteractList");
  if (!list) return;

  const badge = document.getElementById("nav-nearby-count");
  if (badge) {
    badge.textContent = String(
      objects?.length || 0
    );
  }

  if (!objects || objects.length === 0) {
    list.innerHTML = `
      <div class="world-interact__empty">
        Nothing to interact with nearby.
      </div>
    `;
    return;
  }

  const sorted = [...objects].sort((a, b) => {
    if (!!a.inRange !== !!b.inRange) {
      return a.inRange ? -1 : 1;
    }

    return (
      Number(a.distance || 0) -
      Number(b.distance || 0)
    );
  });

  list.innerHTML = sorted
    .map(obj => {

      const isTreasureChest = obj.object_type === "treasure_chest";
      const isHuntClue =
        obj.object_type ===
        "hunt_clue";

      const isHuntTarget =
        obj.object_type ===
        "hunt_target";

      const isWorldEventInteract =
        obj.object_type ===
        "world_event_interact";

      const isSeasonalVendor =
        obj.object_type ===
        "seasonal_vendor";

      const isHalloweenPumpkin =
        obj.object_type === "seasonal_object" &&
        String(obj.name || "").toLowerCase().includes("halloween pumpkin");

      const rangeText =
        obj.inRange
          ? `
            <span class="world-interact__status in-range">
              In range
            </span>
          `
          : `
            <span class="world-interact__status out-of-range">
              ${Number(obj.distance)} tiles away
            </span>
          `;

      let btn = "";

      if (!obj.inRange) {

        btn = `
          <button
            class="world-interact__btn"
            disabled
          >
            Too Far
          </button>
        `;

        } else if (isTreasureChest) {
          btn = `<button class="world-interact__btn" onclick="openWorldTreasureChest(${Number(obj.id)},${Number(obj.generation)})">Open Chest</button>`;

        } else if (isHuntClue) {

          btn = `
            <button
              class="world-interact__btn"
              onclick="
                investigateHuntClue(
                  ${Number(obj.id)}
                )
              "
            >
              Investigate
            </button>
          `;

} else if (isHuntTarget) {

  const huntStatus =
    String(
      obj.status || ""
    ).toLowerCase();

  const encounterEngaged =
    huntStatus === "engaged";

  btn = `
    <button
      class="
        world-interact__btn
        world-interact__btn--hunt
      "
      onclick="
        ${
          encounterEngaged
            ? "rejoinHuntEncounter()"
            : `confrontHuntTarget(${Number(obj.partyHuntId)})`
        }
      "
    >
      ${
        encounterEngaged
          ? "Rejoin"
          : "Confront"
      }
    </button>
  `;

} else if (isSeasonalVendor) {

  btn = `
    <button
      class="world-interact__btn world-interact__btn--seasonal"
      onclick="openHallowedVendor(${Number(obj.id)})"
    >
      Browse Wares
    </button>
  `;

} else if (isHalloweenPumpkin) {

  btn = `
    <button
      class="world-interact__btn world-interact__btn--seasonal"
      onclick="smashHalloweenPumpkin(${Number(obj.id)})"
    >
      Smash Pumpkin
    </button>
  `;

} else if (isWorldEventInteract) {

  btn = `
    <button
      class="
        world-interact__btn
        world-interact__btn--event
      "
      onclick="
        interactWithWorldEvent(
          ${Number(obj.id)}
        )
      "
    >
      Investigate
    </button>
  `;

} else {

        btn = `
          <button
            class="world-interact__btn"
            onclick="
              interactWithWorldObject(
                ${Number(obj.id)}
              )
            "
          >
            Interact
          </button>
        `;

      }

      const typeLabel =
        isTreasureChest ? "Treasure Chest" : isHuntClue
          ? "Hunt Clue"
          : isHuntTarget
            ? "Hunt Quarry"
            : isWorldEventInteract
              ? "World Event"
              : isHalloweenPumpkin
                ? "All Hallows' Eve"
              : isSeasonalVendor
                ? "Seasonal Merchant"
                : String(
                  obj.object_type ||
                  "object"
                );

      return `
        <div
          class="
            world-interact__row
            ${isHuntClue
              ? "world-interact__row--hunt-clue"
              : ""}

            ${isHuntTarget
              ? "world-interact__row--hunt-target"
              : ""}

            ${isWorldEventInteract
              ? "world-interact__row--world-event"
              : ""}
          "
        >

          <div class="world-interact__meta">

            <div class="world-interact__name">
              ${
                obj.icon
                  ? `${escapeHtml(obj.icon)} `
                  : ""
              }
              ${escapeHtml(obj.name)}
            </div>

            <div class="world-interact__sub">
              (${Number(obj.x)}, ${Number(obj.y)})
              •
              ${escapeHtml(typeLabel)}
            </div>

          </div>

          <div class="world-interact__actions">
            ${rangeText}
            ${btn}
          </div>

        </div>
      `;
    })
    .join("");
}

async function interactWithWorldEvent(
  spawnId
) {
  if (isInCombat()) {
    return;
  }

  try {
    const res =
      await fetch(
        `/api/world-event/interact/${Number(spawnId)}`,
        {
          method: "POST",
          credentials: "include"
        }
      );

    const data =
      await res.json();

    if (
      !res.ok ||
      data.success === false
    ) {
      const error =
        String(
          data?.error ||
          "Unable to interact with the event."
        );

      if (error === "too_far_away") {
        showErrorToast(
          "Move directly onto the event location before interacting.",
          "World Event"
        );
        return;
      }

      if (
        error ===
        "world_event_interaction_not_found"
      ) {
        showErrorToast(
          "That event interaction is no longer available.",
          "World Event"
        );

        await loadNearbyObjects();
        return;
      }

      if (
        error ===
        "world_event_objective_not_active"
      ) {
        showErrorToast(
          "That objective is no longer active.",
          "World Event"
        );

        await refreshWorld();
        return;
      }

      throw new Error(error);
    }

    const updates =
      Array.isArray(
        data?.worldEventProgress?.updates
      )
        ? data.worldEventProgress.updates
        : [];

    const update =
      updates[0] || null;

    if (
      update &&
      window.GFToast?.show
    ) {
      GFToast.show(
        update.objectiveJustCompleted
          ? "World Event Objective Complete"
          : "World Event Progress",

        `${update.currentAmount}/${update.targetAmount} ${String(
          update.objectiveKey || "Objective"
        )
          .replaceAll("_", " ")
          .replace(/\b\w/g, c => c.toUpperCase())}`,

        {
          type: "success",
          durationMs:
            update.objectiveJustCompleted
              ? 3600
              : 2600
        }
      );
    }

    const resolution =
      data?.worldEventResolution;

    if (
      resolution?.resolved &&
      resolution?.outcome &&
      window.GFToast?.show
    ) {
      setTimeout(
        () => {
          GFToast.show(
            resolution.advancedPhase
              ? "World Event Escalated"
              : "World Event Resolved",

            resolution.outcome.name ||
              "The event has changed.",

            {
              type: "success",
              durationMs: 4200
            }
          );
        },
        500
      );
    }

    /*
     * Refresh both the world buffer and Nearby list. A consumed event
     * interaction should disappear immediately, and a resolved branch may
     * have changed the active event phase/spawns.
     */
    await refreshWorld();

  } catch (err) {
    console.error(
      "World Event interaction failed:",
      err
    );

    showErrorToast(
      err?.message ||
        "Unable to interact with the event.",
      "World Event"
    );
  }
}

window.interactWithWorldEvent =
  interactWithWorldEvent;


async function investigateHuntClue(
  clueId
) {
  if (isInCombat()) {
    return;
  }

  try {

    const res =
      await fetch(
        `/hunts/clues/${clueId}/investigate`,
        {
          method: "POST",
          credentials: "include"
        }
      );

    const data =
      await res.json();


    if (
      !res.ok ||
      data.ok === false
    ) {
      throw new Error(
        data.error ||
        "Unable to investigate clue."
      );
    }


    /*
     * Show the clue itself using the
     * existing discovery/lore modal.
     */
    if (data.clue) {
      openLoreModal(
        data.clue.name ||
          "Hunt Clue",

        data.clue.description ||
          "You examine the evidence."
      );
    }


    /*
     * Shared Hunt progress notification.
     */
    if (
      data.huntProgress?.advanced
    ) {
      showHuntProgress(
        data.huntProgress
      );
    }


    /*
     * Refresh Nearby so the clue
     * immediately disappears after
     * investigation.
     */
    await loadNearbyObjects();

  } catch (err) {

    console.error(
      "Hunt clue investigation failed:",
      err
    );

    showErrorToast(
      err.message ||
      "Unable to investigate clue."
    );

  }
}

let huntConfronting =
  false;

async function confrontHuntTarget(
  partyHuntId
) {
  if (
    isInCombat() ||
    huntConfronting
  ) {
    return;
  }

  huntConfronting = true;

  try {

    /*
     * Ask the server to create/start
     * the shared Hunt encounter.
     *
     * The server remains authoritative:
     * it should verify party membership,
     * Hunt state and player position.
     */
    const res =
      await fetch(
        "/hunts/active/confront",
        {
          method: "POST",
          credentials: "include",

          headers: {
            "Content-Type":
              "application/json"
          },

          body:
            JSON.stringify({
              partyHuntId:
                Number(
                  partyHuntId
                )
            })
        }
      );

    const data =
      await res.json();

    if (
      !res.ok ||
      data.ok === false
    ) {
      throw new Error(
        data.error ||
        "Unable to confront the Hunt target."
      );
    }


    /*
     * Ensure this player is registered
     * as an active encounter participant.
     *
     * If createHuntEncounter() already
     * does this for the initiating player,
     * this route should simply return
     * the existing participation state.
     */



    /*
     * Open the shared combat UI.
     */
    if (
      typeof window
        .openHuntCombatModal ===
      "function"
    ) {

      await window
        .openHuntCombatModal();

    } else {

      throw new Error(
        "Hunt combat UI is unavailable."
      );
    }


    /*
     * Refresh world/Nearby state.
     * Hunt status should now be engaged.
     */
    await loadNearbyObjects();

  } catch (err) {

    console.error(
      "Hunt confrontation failed:",
      err
    );

    showErrorToast(
      err.message ||
      "Unable to confront the Hunt target.",
      "Hunt Failed"
    );

  } finally {

    huntConfronting =
      false;
  }
}

async function rejoinHuntEncounter() {
  if (
    isInCombat() ||
    huntConfronting
  ) {
    return;
  }

  huntConfronting = true;

  try {

    /*
     * Reattach this player to the
     * existing shared Hunt encounter.
     */
    const joinRes =
      await fetch(
        "/hunts/encounter/join",
        {
          method: "POST",
          credentials: "include"
        }
      );

    const joinData =
      await joinRes.json();

    if (
      !joinRes.ok ||
      joinData.ok === false
    ) {
      throw new Error(
        joinData.error ||
        "Unable to rejoin the Hunt encounter."
      );
    }


    /*
     * Now that the server has confirmed
     * participation, open the combat UI.
     */
    if (
      typeof window
        .openHuntCombatModal !==
      "function"
    ) {
      throw new Error(
        "Hunt combat UI is unavailable."
      );
    }

    await window
      .openHuntCombatModal();

  } catch (err) {

    console.error(
      "Hunt rejoin failed:",
      err
    );

    showErrorToast(
      err.message ||
      "Unable to rejoin the Hunt encounter.",
      "Hunt Failed"
    );

    /*
     * Refresh stale world state if the
     * encounter has actually ended.
     */
    try {
      await refreshWorld();
    } catch (_) {}

  } finally {

    huntConfronting =
      false;
  }
}

window.rejoinHuntEncounter =
  rejoinHuntEncounter;

window.rejoinHuntEncounter =
  rejoinHuntEncounter;

window.confrontHuntTarget =
  confrontHuntTarget;

function ensureHallowedVendorUi() {
  if (!document.getElementById("hallowedVendorStyles")) {
    const style = document.createElement("style");
    style.id = "hallowedVendorStyles";
    style.textContent = `
      .hallowed-vendor-backdrop{position:fixed;inset:0;background:rgba(5,3,8,.78);z-index:100000;display:flex;align-items:center;justify-content:center;padding:20px;backdrop-filter:blur(3px)}
      .hallowed-vendor{width:min(560px,100%);background:linear-gradient(180deg,#201527 0%,#100d14 100%);border:1px solid #8f5a28;box-shadow:0 20px 70px #000,0 0 35px rgba(214,115,36,.16);border-radius:12px;color:#eee2d0;overflow:hidden}
      .hallowed-vendor__header{padding:20px 22px 16px;border-bottom:1px solid rgba(222,139,58,.24);position:relative}
      .hallowed-vendor__title{font-size:24px;font-weight:800;color:#f0a34a;letter-spacing:.02em}
      .hallowed-vendor__dialogue{margin-top:7px;color:#bdb0bd;font-style:italic;line-height:1.45}
      .hallowed-vendor__close{position:absolute;right:14px;top:12px;border:0;background:transparent;color:#bfb4bd;font-size:26px;cursor:pointer}
      .hallowed-vendor__currency{padding:12px 22px;background:rgba(0,0,0,.2);font-weight:700;color:#ffd38d}
      .hallowed-vendor__reward{display:grid;grid-template-columns:92px 1fr;gap:16px;padding:22px}
      .hallowed-vendor__portrait{width:92px;height:92px;object-fit:cover;border-radius:8px;border:2px solid #c67a2d;background:#09070a}
      .hallowed-vendor__reward-name{font-size:18px;font-weight:800;color:#f1d7ae}
      .hallowed-vendor__desc{margin:6px 0 14px;color:#bfb5bd;line-height:1.4}
      .hallowed-vendor__cost{font-weight:800;color:#f0a34a;margin-bottom:12px}
      .hallowed-vendor__buy{border:1px solid #a96429;background:linear-gradient(#7c3e18,#4f250f);color:#fff0d3;padding:9px 14px;border-radius:6px;font-weight:800;cursor:pointer}
      .hallowed-vendor__buy:hover:not(:disabled){filter:brightness(1.14)}
      .hallowed-vendor__buy:disabled{opacity:.5;cursor:not-allowed}
      .hallowed-vendor__owned{color:#9fd18b;font-weight:800}
      @media(max-width:520px){.hallowed-vendor__reward{grid-template-columns:1fr}.hallowed-vendor__portrait{width:110px;height:110px}}
    `;
    document.head.appendChild(style);
  }

  let backdrop = document.getElementById("hallowedVendorBackdrop");
  if (!backdrop) {
    backdrop = document.createElement("div");
    backdrop.id = "hallowedVendorBackdrop";
    backdrop.className = "hallowed-vendor-backdrop";
    backdrop.style.display = "none";
    backdrop.addEventListener("click", event => {
      if (event.target === backdrop) closeHallowedVendor();
    });
    document.body.appendChild(backdrop);
  }
  return backdrop;
}

function closeHallowedVendor() {
  const backdrop = document.getElementById("hallowedVendorBackdrop");
  if (backdrop) backdrop.style.display = "none";
}

async function openHallowedVendor(objectId) {
  if (isInCombat()) return;

  try {
    const res = await fetch(`/api/seasonal-vendor/${Number(objectId)}`, { credentials: "include" });
    const data = await res.json();

    if (!res.ok) {
      if (data?.error === "too_far_away") {
        showErrorToast("Move closer to the Headless Horseman before browsing his wares.", "Too Far Away");
        return;
      }
      throw new Error(data?.error || "Unable to open seasonal vendor.");
    }

    renderHallowedVendor(data, Number(objectId));
  } catch (err) {
    console.error("Failed to open Hallowed vendor", err);
    showErrorToast("The Headless Horseman's wares could not be loaded.", "Vendor Unavailable");
  }
}

function renderHallowedVendor(data, objectId) {
  const backdrop = ensureHallowedVendorUi();
  const vendor = data?.vendor || {};
  const currency = data?.currency || {};
  const reward = data?.reward || {};
  const bag = data?.bag || null;
  const owned = !!reward.owned;
  const canAfford = Number(currency.quantity || 0) >= Number(reward.cost || 0);
  const canAffordBag = !!bag && Number(currency.quantity || 0) >= Number(bag.cost || 0);

  backdrop.innerHTML = `
    <div class="hallowed-vendor" role="dialog" aria-modal="true" aria-label="${escapeHtml(vendor.name || "The Headless Horseman")}">
      <div class="hallowed-vendor__header">
        <button class="hallowed-vendor__close" onclick="closeHallowedVendor()" aria-label="Close">&times;</button>
        <div class="hallowed-vendor__title">${escapeHtml(vendor.name || "The Headless Horseman")}</div>
        <div class="hallowed-vendor__dialogue">${escapeHtml(vendor.dialogue || "")}</div>
      </div>
      ${renderHallowedQuestBlock(data?.quest, objectId)}
      <div class="hallowed-vendor__currency">Candy Corn: ${Number(currency.quantity || 0)}</div>
      <div class="hallowed-vendor__reward">
        ${reward.imageUrl ? `<img class="hallowed-vendor__portrait" src="${escapeHtml(reward.imageUrl)}" alt="${escapeHtml(reward.name || "Hallowed Alpha Portrait")}">` : `<div class="hallowed-vendor__portrait"></div>`}
        <div>
          <div class="hallowed-vendor__reward-name">${escapeHtml(reward.name || "Hallowed Alpha Portrait")}</div>
          <div class="hallowed-vendor__desc">${escapeHtml(reward.description || "Exclusive Guildforge Alpha Hallowed portrait.")}</div>
          <div class="hallowed-vendor__cost">Cost: ${Number(reward.cost || 0)} Candy Corn</div>
          ${owned
            ? `<div class="hallowed-vendor__owned">Unlocked</div>`
            : `<button class="hallowed-vendor__buy" ${canAfford ? "" : "disabled"} onclick="purchaseHallowedPortrait(${Number(objectId)})">${canAfford ? "Unlock Portrait" : "Not Enough Candy Corn"}</button>`}
        </div>
      </div>
      ${bag ? `
        <div class="hallowed-vendor__reward">
          ${bag.icon ? `<img class="hallowed-vendor__portrait" src="/${escapeHtml(String(bag.icon).replace(/^\/+/, ""))}" alt="${escapeHtml(bag.name || "Trick-or-Treat Bag")}">` : `<div class="hallowed-vendor__portrait"></div>`}
          <div>
            <div class="hallowed-vendor__reward-name">${escapeHtml(bag.name || "Trick-or-Treat Bag")}</div>
            <div class="hallowed-vendor__desc">${escapeHtml(bag.description || "A suspiciously spacious Halloween sack.")}</div>
            <div class="hallowed-vendor__cost">+${Number(bag.inventorySlots || 10)} Inventory Slots &bull; Cost: ${Number(bag.cost || 100)} Candy Corn</div>
            ${bag.owned
              ? `<div class="hallowed-vendor__owned">Owned</div>`
              : !bag.unlocked
                ? `<button class="hallowed-vendor__buy" disabled>Complete Smashing Good Fun</button>`
                : `<button class="hallowed-vendor__buy" ${canAffordBag ? "" : "disabled"} onclick="purchaseHallowedBag(${Number(objectId)})">${canAffordBag ? "Buy Trick-or-Treat Bag" : "Not Enough Candy Corn"}</button>`}
          </div>
        </div>
      ` : ""}
    </div>
  `;
  backdrop.style.display = "flex";
}

function renderHallowedQuestBlock(quest, objectId) {
  if (!quest) return "";
  const status = String(quest.status || "available").toLowerCase();
  const progress = Number(quest.progress || 0);
  const required = Number(quest.required || 10);
  const done = ["completed", "claimed"].includes(status);
  return `
    <div class="hallowed-vendor__reward hallowed-vendor__quest">
      <div>
        <div class="hallowed-vendor__reward-name">${escapeHtml(quest.title || "Smashing Good Fun")}</div>
        <div class="hallowed-vendor__desc">${escapeHtml(quest.description || "Smash ten Halloween pumpkins.")}</div>
        ${status === "available"
          ? `<button class="hallowed-vendor__buy" onclick="acceptHallowedSmashQuest(${Number(objectId)})">Accept Quest</button>`
          : status === "completed"
            ? `<div class="hallowed-vendor__cost">Pumpkins Smashed: ${required}/${required}</div>
               <button class="hallowed-vendor__buy" onclick="turnInHallowedSmashQuest(${Number(objectId)})">Turn In Quest</button>`
            : status === "claimed"
              ? `<div class="hallowed-vendor__owned">Completed — ${required}/${required} Pumpkins Smashed</div>`
              : `<div class="hallowed-vendor__cost">Pumpkins Smashed: ${progress}/${required}</div>`}
      </div>
    </div>
  `;
}

async function acceptHallowedSmashQuest(objectId) {
  try {
    const res = await fetch(`/api/seasonal-vendor/${Number(objectId)}/quest/accept`, {
      method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error || "Quest acceptance failed.");
    if (window.GFToast?.show) GFToast.show("Quest Accepted", "Smashing Good Fun — smash 10 Halloween Pumpkins.", { type: "success", durationMs: 3200 });
    await openHallowedVendor(objectId);
    await refreshWorld();
    await loadNearbyObjects();
    if (typeof refreshTrackedQuest === "function") await refreshTrackedQuest();
  } catch (err) {
    console.error("Halloween quest acceptance failed", err);
    showErrorToast("The quest could not be accepted.", "Quest Unavailable");
  }
}


async function turnInHallowedSmashQuest(objectId) {
  try {
    const res = await fetch(`/api/seasonal-vendor/${Number(objectId)}/quest/turn-in`, {
      method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }
    });
    const data = await res.json();
    if (!res.ok) {
      if (data?.error === "quest_not_completed") return showErrorToast("You still have pumpkins left to smash.", "Quest Not Complete");
      if (data?.error === "quest_already_claimed") return showErrorToast("You've already turned this quest in.", "Already Completed");
      if (data?.error === "too_far_away") return showErrorToast("Move closer to the Headless Horseman.", "Too Far Away");
      throw new Error(data?.error || "Quest turn-in failed.");
    }

    if (window.GFToast?.show) {
      GFToast.show("Quest Complete", "Smashing Good Fun has been turned in to the Headless Horseman.", { type: "success", durationMs: 3400 });
    }

    await openHallowedVendor(objectId);
    if (typeof refreshTrackedQuest === "function") await refreshTrackedQuest();
  } catch (err) {
    console.error("Halloween quest turn-in failed", err);
    showErrorToast("The quest could not be turned in.", "Turn In Failed");
  }
}

async function smashHalloweenPumpkin(objectId) {
  if (isInCombat()) return;
  try {
    const res = await fetch(`/api/world/destroy/${Number(objectId)}`, {
      method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }
    });
    const data = await res.json();
    if (!res.ok) {
      if (data?.error === "pumpkin_already_smashed") return showErrorToast("You've already smashed this pumpkin.", "Already Smashed");
      if (data?.error === "no_active_destroy_objective") return showErrorToast("The Headless Horseman hasn't asked you to smash pumpkins yet.", "No Active Quest");
      if (data?.error === "too_far_away") return showErrorToast("Move closer to the pumpkin.", "Too Far Away");
      throw new Error(data?.error || "Pumpkin smash failed.");
    }
    const update = data?.updatedObjectives?.[0];
    if (window.GFToast?.show && update) {
      const complete = Number(update.is_complete) === 1;
      GFToast.show(complete ? "Smashing Good Fun Complete!" : "Pumpkin Smashed!", `${Number(update.progress_count)}/${Number(update.required_count)} pumpkins smashed.`, { type: "success", durationMs: 2600 });
    }
    await refreshWorld();
    await loadNearbyObjects();
    if (typeof refreshTrackedQuest === "function") await refreshTrackedQuest();
  } catch (err) {
    console.error("Halloween pumpkin smash failed", err);
    showErrorToast("The pumpkin stubbornly refuses to smash.", "Smash Failed");
  }
}

async function purchaseHallowedPortrait(objectId) {
  try {
    const res = await fetch(`/api/seasonal-vendor/${Number(objectId)}/purchase`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" }
    });
    const data = await res.json();

    if (!res.ok) {
      if (data?.error === "not_enough_candy_corn") {
        showErrorToast(`You need ${Number(data.required || 50)} Candy Corn.`, "Not Enough Candy Corn");
        await openHallowedVendor(objectId);
        return;
      }
      if (data?.error === "already_owned") {
        await openHallowedVendor(objectId);
        return;
      }
      if (data?.error === "too_far_away") {
        closeHallowedVendor();
        showErrorToast("You moved too far away from the Headless Horseman.", "Too Far Away");
        return;
      }
      throw new Error(data?.error || "Purchase failed.");
    }

    if (window.GFToast?.show) {
      GFToast.show("Portrait Unlocked", "The Hallowed Alpha Portrait is now available on your Character page.", { type: "success", durationMs: 3600 });
    }
    await openHallowedVendor(objectId);
  } catch (err) {
    console.error("Hallowed portrait purchase failed", err);
    showErrorToast("The portrait could not be unlocked.", "Purchase Failed");
  }
}

async function purchaseHallowedBag(objectId) {
  try {
    const res = await fetch(`/api/seasonal-vendor/${Number(objectId)}/purchase-bag`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" }
    });
    const data = await res.json();

    if (!res.ok) {
      if (data?.error === "quest_required") {
        showErrorToast("Complete and turn in Smashing Good Fun first.", "Quest Required");
        return;
      }
      if (data?.error === "not_enough_candy_corn") {
        showErrorToast(`You need ${Number(data.required || 100)} Candy Corn.`, "Not Enough Candy Corn");
        await openHallowedVendor(objectId);
        return;
      }
      if (data?.error === "already_owned") {
        await openHallowedVendor(objectId);
        return;
      }
      if (data?.error === "too_far_away") {
        closeHallowedVendor();
        showErrorToast("You moved too far away from the Headless Horseman.", "Too Far Away");
        return;
      }
      if (data?.error === "seasonal_bag_not_found") {
        showErrorToast("The Trick-or-Treat Bag item is missing from the item database.", "Bag Unavailable");
        return;
      }
      throw new Error(data?.error || "Bag purchase failed.");
    }

    if (window.GFToast?.show) {
      GFToast.show("Trick-or-Treat Bag Purchased!", `The ${Number(data.inventorySlots || 10)}-slot backpack has been added to your inventory.`, { type: "success", durationMs: 3600 });
    }
    await openHallowedVendor(objectId);
  } catch (err) {
    console.error("Hallowed bag purchase failed", err);
    showErrorToast("The Trick-or-Treat Bag could not be purchased.", "Purchase Failed");
  }
}

window.openHallowedVendor = openHallowedVendor;
window.closeHallowedVendor = closeHallowedVendor;
window.purchaseHallowedPortrait = purchaseHallowedPortrait;
window.purchaseHallowedBag = purchaseHallowedBag;
window.acceptHallowedSmashQuest = acceptHallowedSmashQuest;
window.turnInHallowedSmashQuest = turnInHallowedSmashQuest;
window.smashHalloweenPumpkin = smashHalloweenPumpkin;

async function interactWithWorldObject(objectId, puzzleAction = false) {
  if (isInCombat()) return;

  try {
    const res = await fetch(`/api/world/interact/${objectId}`, {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(puzzleAction ? { action: "puzzle" } : {})
    });

    const data = await res.json();

    if (!res.ok) {
      if (data?.error === "too_far_away") {
        alert("You are too far away to interact with that.");
        return;
      }

      if (data?.error === "world_object_not_found") {
        alert("That object is no longer available.");
        await loadNearbyObjects();
        return;
      }

      alert("Interaction failed.");
      return;
    }

    if (data?.storyPending) {
      if (window.GuildforgeStory?.show) window.GuildforgeStory.show(data.storyScene);
      else window.GuildforgeStory?.refresh?.();
      return;
    }

    if (data?.openPuzzle) {
      await openGuildforgePuzzle(data.puzzleId);
      return;
    }

    if (data?.lore) {
      openLoreModal(data.lore.title, data.lore.text,
        data.puzzleAction ? { label: data.puzzleAction.label, objectId } : null,
        { imageUrl: data.lore.imageUrl, feedback: data.puzzleFeedback });
    }

    await loadNearbyObjects();

    if (typeof refreshTrackedQuest === "function") {
      try {
        await refreshTrackedQuest();
      } catch (err) {
        console.warn("refreshTrackedQuest failed", err);
      }
    }

    if (typeof loadQuestList === "function") {
      try {
        await loadQuestList();
      } catch (err) {
        console.warn("loadQuestList failed", err);
      }
    }
  } catch (err) {
    console.error("Interaction failed", err);
    alert("Interaction failed.");
  }
}


function getResourceIcon(professionName) {
  switch (String(professionName || "").toLowerCase()) {
    case "mining":
      return "⛏️";
    case "herbalism":
      return "🌿";
    case "woodcutting":
      return "🪓";
    default:
      return "✨";
  }
}

function showErrorToast(message, title = "Action Failed") {
  if (window.GFToast?.show) {
    GFToast.show(title, message, {
      type: "error",
      durationMs: 2400
    });
    return;
  }

  console.warn(`${title}: ${message}`);
}

async function gatherResourceNode(spawnedNodeId) {
  if (isInCombat()) return;

  const panel = document.getElementById("currentResourcePanel");
  const btn = panel?.querySelector(".resource-panel__btn");

  let sound = null;

  if (btn) btn.disabled = true;

  try {
    const res = await fetch(`/api/gathering/gather/${spawnedNodeId}`, {
      method: "POST",
      credentials: "include"
    });

    const data = await res.json();

    if (!res.ok) {
      showErrorToast(
        formatGatheringError(data?.error || "Failed to gather resource.")
      );
      return;
    }

    const gatherTime = Number(data.gatherTimeMs || 1800);

    showGatheringModal({
      professionName: data.professionName,
      nodeName: data.nodeName,
      durationMs: gatherTime
    });

    sound = playGatheringSound(data.professionName);

    await sleep(gatherTime);

    playGatherCompleteSound();

    const itemsText = (data.gatheredItems || [])
      .map(item => `${item.quantity}x ${item.name}`)
      .join(", ");

    if (window.GFToast?.show) {
      GFToast.show(
        data.nodeName,
        `+${data.xpGained} ${data.professionName} XP${itemsText ? ` • ${itemsText}` : ""}`,
        {
          type: "success",
          durationMs: 2600
        }
      );
    }

    if (data.leveledUp && window.GFToast?.show) {
      playProfessionLevelSound();

      GFToast.show(
        "Profession Increased!",
        `${data.professionName} reached Level ${data.newLevel}!`,
        {
          type: "success",
          durationMs: 4500
        }
      );
    }

    await refreshWorld();

    if (typeof loadInventory === "function") {
      await loadInventory();
    }
  } catch (err) {
    console.error("Gathering failed", err);
    showErrorToast("Gathering failed.");
  } finally {
    // Stop the manager-owned loop even if gathering exits with an error.
    sound?.stop();

    hideGatheringModal();

    if (btn) btn.disabled = false;
  }
}
function formatGatheringError(error) {
  switch (String(error)) {
    case "inventory_full":
      return "Your inventory is full.";

    case "missing_gathering_tool":
      return "You don't have the required gathering tool equipped.";

    case "invalid_gathering_tool":
      return "The equipped tool is not valid for this resource.";

    case "profession_level_too_low":
      return "Your profession level is too low to gather this resource.";

    case "node_not_found_or_expired":
      return "That resource has already been depleted.";

    case "too_far_from_node":
      return "Move onto the resource before gathering.";

    default:
      return error || "Gathering failed.";
  }
}

// =======================
// REST MODAL
// =======================
async function openRest() {
  if (isInCombat()) return;

  const root = document.getElementById("rest-root");
  if (!root) {
    console.error("Missing #rest-root in world page.");
    return;
  }

  try {
    const res = await fetch("/rest/modal", {
      credentials: "include"
    });

    const html = await res.text();
    root.innerHTML = html;

    if (typeof window.initRestModal === "function") {
      window.initRestModal();
    }
  } catch (err) {
    console.error("Failed to open rest modal", err);
  }
}

function closeRestModal() {
  if (typeof window.clearRestIntervals === "function") {
    window.clearRestIntervals();
  }

  const root = document.getElementById("rest-root");
  if (root) root.innerHTML = "";
}

document.addEventListener("keydown", e => {
  if (e.key === "Escape") {
    const modal = document.getElementById("rest-root");

    if (modal && modal.children.length) {
      closeRestModal();
    }
  }
});

window.openRest = openRest;
window.closeRestModal = closeRestModal;


// =======================
// LORE MODAL
// =======================
function openLoreModal(title, text, action = null, details = {}) {
  window.GuildforgeInteractions.show({
    title, text, ...details,
    actions: action ? [{ label: action.label, run: () => interactWithWorldObject(action.objectId, true) }] : []
  });
}

function closeLoreModal() {
  window.GuildforgeInteractions.close();
}

/* =========================================
   PARTY QUICK VIEW
========================================= */

function escapePartyHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}


async function loadWorldPartyStatus() {
  const status =
    document.getElementById(
      "partyQuickStatus"
    );

  if (!status) return;

  try {

    const response =
      await fetch("/party");

    const data =
      await response.json();

    if (
      !response.ok ||
      !data.ok
    ) {
      throw new Error(
        data.error ||
        "Unable to load party."
      );
    }

    if (!data.party) {

      status.textContent =
        "No active party";

      return;
    }

    status.textContent =
      `${data.party.members.length} / ${data.party.maxMembers} adventurers`;

  } catch (err) {

    console.error(
      "Party status failed:",
      err
    );

    status.textContent =
      "Party unavailable";

  }
}


async function openPartyQuickView() {

  const modal =
    document.getElementById(
      "partyQuickModal"
    );

  const body =
    document.getElementById(
      "partyQuickBody"
    );

  if (!modal || !body) {
    return;
  }

  modal.classList.remove(
    "hidden"
  );

  body.innerHTML = `
    <div class="party-quick-loading">
      Gathering your company...
    </div>
  `;

  try {

    const response =
      await fetch("/party");

    const data =
      await response.json();

    if (
      !response.ok ||
      !data.ok
    ) {
      throw new Error(
        data.error ||
        "Unable to load party."
      );
    }

    const party =
      data.party;


    if (!party) {

      body.innerHTML = `
        <div class="party-quick-empty">
          You are not currently part of an
          adventuring company.
        </div>
      `;

      return;
    }


    body.innerHTML =
      party.members
        .map(renderPartyQuickMember)
        .join("");

  } catch (err) {

    console.error(
      "Party quick view failed:",
      err
    );

    body.innerHTML = `
      <div class="party-quick-empty">
        Unable to load your party.
      </div>
    `;

  }
}


function renderPartyQuickMember(
  member
) {

  const hpPercent =
    member.maxhp > 0
      ? Math.max(
          0,
          Math.min(
            100,
            (
              member.hpoints /
              member.maxhp
            ) * 100
          )
        )
      : 0;


  const spPercent =
    member.maxspoints > 0
      ? Math.max(
          0,
          Math.min(
            100,
            (
              member.spoints /
              member.maxspoints
            ) * 100
          )
        )
      : 0;


  return `
    <div class="party-quick-member">

      <div class="party-quick-member__top">

        <div>

          <div class="party-quick-member__name">
            ${escapePartyHtml(member.name)}
          </div>

          <div class="party-quick-member__meta">
            ${escapePartyHtml(member.className)}
            · Level ${member.level}
          </div>

        </div>

        ${
          member.isLeader
            ? `
              <span class="party-quick-leader">
                👑 Leader
              </span>
            `
            : ""
        }

      </div>


      <div class="party-quick-bars">

        <div class="party-quick-stat">

          <span>HP</span>

          <div class="party-quick-track">
            <div
              class="party-quick-fill hp"
              style="width:${hpPercent}%"
            ></div>
          </div>

          <span>
            ${member.hpoints}/${member.maxhp}
          </span>

        </div>


        <div class="party-quick-stat">

          <span>SP</span>

          <div class="party-quick-track">
            <div
              class="party-quick-fill sp"
              style="width:${spPercent}%"
            ></div>
          </div>

          <span>
            ${member.spoints}/${member.maxspoints}
          </span>

        </div>

      </div>

    </div>
  `;
}


function closePartyQuickView() {

  document
    .getElementById(
      "partyQuickModal"
    )
    ?.classList.add(
      "hidden"
    );
}
loadWorldPartyStatus();
// =======================
// UTILS
// =======================
function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

// ============================================================================
// FULL WORLD MAP
// ============================================================================
(() => {
  let modal, viewport, canvas, ctx, closeBtn, centerBtn, hoverCard;
  let mapData = null;
  let terrainImageCache = new Map();
  let scale = 1;
  let offsetX = 0;
  let offsetY = 0;
  let dragging = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragOriginX = 0;
  let dragOriginY = 0;
  let resizeObserver = null;

  const MIN_SCALE = 4;
  const MAX_SCALE = 36;

  const TERRAIN_COLORS = {
    grass: "#71865a", plains: "#84936a", forest: "#435f42",
    swamp: "#465a49", marsh: "#465a49", mountain: "#77766f",
    mountains: "#77766f", snow: "#c6ced0", snow_forest: "#829292",
    snow_mountain: "#aeb8bb", ice: "#a9c4ca", water: "#405d70",
    ocean: "#304e63", coast: "#7d856a", sand: "#a69469",
    desert: "#a98d5d", road: "#88765e", town: "#a47b4f",
    dungeon: "#66535b", void: "#171b1c"
  };

  function terrainColor(name) {
    const key = String(name || "void").toLowerCase();
    return TERRAIN_COLORS[key] || "#65705a";
  }

  function bounds() {
    const tiles = mapData?.tiles || [];
    if (!tiles.length) return { minX:0,maxX:0,minY:0,maxY:0,width:1,height:1 };
    let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
    for (const t of tiles) {
      minX=Math.min(minX,Number(t.x)); maxX=Math.max(maxX,Number(t.x));
      minY=Math.min(minY,Number(t.y)); maxY=Math.max(maxY,Number(t.y));
    }
    return { minX,maxX,minY,maxY,width:maxX-minX+1,height:maxY-minY+1 };
  }

  function resizeCanvas() {
    if (!canvas || !viewport) return;
    const rect = viewport.getBoundingClientRect();
    const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
    canvas.width = Math.max(1, Math.floor(rect.width*dpr));
    canvas.height = Math.max(1, Math.floor(rect.height*dpr));
    canvas.style.width = `${rect.width}px`;
    canvas.style.height = `${rect.height}px`;
    ctx = canvas.getContext("2d");
    ctx.setTransform(dpr,0,0,dpr,0,0);
    draw();
  }

  function screenPoint(x,y,b) {
    return {
      x: offsetX + (Number(x)-b.minX)*scale,
      y: offsetY + (Number(y)-b.minY)*scale
    };
  }

  function fitMap() {
    if (!mapData || !viewport) return;
    const b=bounds(), rect=viewport.getBoundingClientRect();
    const pad=36;
    scale=Math.max(MIN_SCALE,Math.min(MAX_SCALE,Math.min(
      (rect.width-pad*2)/b.width,
      (rect.height-pad*2)/b.height
    )));
    offsetX=(rect.width-b.width*scale)/2;
    offsetY=(rect.height-b.height*scale)/2;
    draw();
  }

  function centerOnPlayer() {
    if (!mapData?.player || !viewport) return;
    const b=bounds(), rect=viewport.getBoundingClientRect();
    const p=screenPoint(mapData.player.x,mapData.player.y,b);
    offsetX += rect.width/2 - (p.x+scale/2);
    offsetY += rect.height/2 - (p.y+scale/2);
    draw();
  }

  function drawMarker(x,y,label,kind,b) {
    const p=screenPoint(x,y,b);
    const cx=p.x+scale/2, cy=p.y+scale/2;
    if (cx < -30 || cy < -30 || cx > viewport.clientWidth+30 || cy > viewport.clientHeight+30) return;
    const radius=Math.max(4,Math.min(8,scale*.34));
    ctx.save();
    ctx.shadowColor="rgba(0,0,0,.8)";
    ctx.shadowBlur=6;

    if (kind==="haven" || kind==="town") {
      ctx.fillStyle="#d4b166";
      ctx.strokeStyle="#211a10";
      ctx.lineWidth=2;
      ctx.beginPath();
      ctx.moveTo(cx,cy-radius-3);
      ctx.lineTo(cx+radius+3,cy-1);
      ctx.lineTo(cx+radius-1,cy-1);
      ctx.lineTo(cx+radius-1,cy+radius+3);
      ctx.lineTo(cx-radius+1,cy+radius+3);
      ctx.lineTo(cx-radius+1,cy-1);
      ctx.lineTo(cx-radius-3,cy-1);
      ctx.closePath();
      ctx.fill(); ctx.stroke();
    } else if (kind==="dungeon") {
      ctx.fillStyle="#b88bcb";
      ctx.strokeStyle="#211725";
      ctx.lineWidth=2;
      ctx.beginPath();
      ctx.moveTo(cx,cy-radius-4);
      ctx.lineTo(cx+radius+4,cy);
      ctx.lineTo(cx,cy+radius+4);
      ctx.lineTo(cx-radius-4,cy);
      ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.fillStyle="#241929";
      ctx.beginPath(); ctx.arc(cx,cy,Math.max(2,radius*.35),0,Math.PI*2); ctx.fill();
    } else {
      ctx.fillStyle=kind==="you" ? "#f3cf67" : kind==="party" ? "#73c7ff" : "#ead8a2";
      ctx.beginPath(); ctx.arc(cx,cy,radius,0,Math.PI*2); ctx.fill();
      ctx.lineWidth=2; ctx.strokeStyle="#171717"; ctx.stroke();
    }

    ctx.shadowBlur=0;
    if (label && scale >= 8) {
      ctx.font="600 12px system-ui, sans-serif";
      ctx.textAlign="center";
      ctx.textBaseline="bottom";
      ctx.lineWidth=3;
      ctx.strokeStyle="rgba(0,0,0,.9)";
      ctx.strokeText(label,cx,cy-radius-6);
      ctx.fillStyle="#f5ead1";
      ctx.fillText(label,cx,cy-radius-6);
    }
    ctx.restore();
  }

  function draw() {
    if (!ctx || !mapData || !viewport) return;
    const rect=viewport.getBoundingClientRect();
    ctx.clearRect(0,0,rect.width,rect.height);
    ctx.fillStyle="#111719"; ctx.fillRect(0,0,rect.width,rect.height);
    const b=bounds();

    for (const t of mapData.tiles || []) {
      const p=screenPoint(t.x,t.y,b);
      if (p.x+scale<0 || p.y+scale<0 || p.x>rect.width || p.y>rect.height) continue;
      ctx.fillStyle=terrainColor(t.terrain);
      ctx.fillRect(Math.floor(p.x),Math.floor(p.y),Math.ceil(scale+.25),Math.ceil(scale+.25));
      if (scale >= 14) {
        ctx.strokeStyle="rgba(0,0,0,.12)";
        ctx.lineWidth=1;
        ctx.strokeRect(Math.floor(p.x)+.5,Math.floor(p.y)+.5,Math.ceil(scale)-1,Math.ceil(scale)-1);
      }
    }

    for (const l of mapData.locations || []) {
      drawMarker(l.x,l.y,l.name,(l.type==="town" ? "haven" : l.type==="dungeon" ? "dungeon" : "location"),b);
    }
    for (const p of mapData.party || []) {
      drawMarker(p.x,p.y,p.name,"party",b);
    }
    drawMarker(mapData.player.x,mapData.player.y,"You","you",b);
  }

  async function loadMap() {
    const res=await fetch("/api/world/map",{credentials:"include",cache:"no-store"});
    if (!res.ok) throw new Error(`World map request failed (${res.status})`);
    mapData=await res.json();
  }

  async function open() {
    if (!modal) init();
    modal.classList.remove("hidden");
    modal.setAttribute("aria-hidden","false");
    document.body.classList.add("world-map-open");
    try {
      await loadMap();
      resizeCanvas();
      fitMap();
    } catch (err) {
      console.error(err);
      if (window.GFToast?.show) GFToast.show("World Map","Unable to load the world map.",{type:"error"});
    }
  }

  function close() {
    if (!modal) return;
    modal.classList.add("hidden");
    modal.setAttribute("aria-hidden","true");
    document.body.classList.remove("world-map-open");
  }

  function tileAtPointer(clientX,clientY) {
    if (!mapData || !viewport) return null;
    const rect=viewport.getBoundingClientRect();
    const b=bounds();
    const sx=clientX-rect.left, sy=clientY-rect.top;
    const x=Math.floor((sx-offsetX)/scale+b.minX);
    const y=Math.floor((sy-offsetY)/scale+b.minY);
    return (mapData.tiles||[]).find(t=>Number(t.x)===x && Number(t.y)===y) || null;
  }

  function hideHoverCard() {
    if (!hoverCard) return;
    hoverCard.hidden = true;
    hoverCard.style.display = "none";
  }

  function updateHoverCard(e) {
    if (!hoverCard || dragging || !mapData) {
      hideHoverCard();
      return;
    }

    const tile=tileAtPointer(e.clientX,e.clientY);
    if (!tile) {
      hideHoverCard();
      return;
    }

    const region=String(tile.regionName || "Unknown Region");
    const location=(mapData.locations||[]).find(l=>Number(l.x)===Number(tile.x) && Number(l.y)===Number(tile.y));
    const specialType =
      region === "Haven" || region === "Dungeon"
        ? region
        : null;

    hoverCard.innerHTML =
      specialType
        ? `<strong>${escapeHtmlMap(location?.name || specialType)}</strong>` +
          `<span>${escapeHtmlMap(specialType)}</span>` +
          `<small>(${Number(tile.x)}, ${Number(tile.y)})</small>`
        : `<strong>${escapeHtmlMap(region)}</strong>` +
          (location ? `<span>${escapeHtmlMap(location.name)}</span>` : "") +
          `<small>(${Number(tile.x)}, ${Number(tile.y)})</small>`;

    // The hover card is promoted to <body> in init(), so position it in
    // viewport coordinates. This keeps it completely outside the map
    // viewport's overflow:hidden / border stacking context.
    const cardWidth = 210;
    const cardHeight = 86;
    const gap = 14;
    const px = Math.min(
      e.clientX + gap,
      Math.max(8, window.innerWidth - cardWidth - 8)
    );
    const py = Math.min(
      e.clientY + gap,
      Math.max(8, window.innerHeight - cardHeight - 8)
    );

    hoverCard.style.left = `${px}px`;
    hoverCard.style.top = `${py}px`;
    hoverCard.hidden = false;
    hoverCard.style.display = "block";
  }

  function escapeHtmlMap(value) {
    return String(value ?? "").replace(/[&<>"']/g,ch=>({
      "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
    })[ch]);
  }

  function init() {
    modal=document.getElementById("fullWorldMapModal");
    viewport=document.getElementById("fullWorldMapViewport");
    canvas=document.getElementById("fullWorldMapCanvas");
    closeBtn=document.getElementById("worldMapCloseBtn");
    centerBtn=document.getElementById("worldMapCenterBtn");
    hoverCard=document.getElementById("worldMapHoverCard");
    if (!modal || !viewport || !canvas) return;

    // Keep the hover tooltip outside the viewport. The viewport intentionally
    // clips the canvas while panning, so a tooltip left inside it can be
    // clipped or trapped in its stacking context by the decorative frame.
    if (hoverCard && hoverCard.parentElement !== document.body) {
      document.body.appendChild(hoverCard);
    }

    closeBtn?.addEventListener("click",close);
    centerBtn?.addEventListener("click",centerOnPlayer);
    modal.addEventListener("mousedown",e=>{ if(e.target===modal) close(); });

    viewport.addEventListener("wheel",e=>{
      e.preventDefault();
      if (!mapData) return;
      const rect=viewport.getBoundingClientRect();
      const mx=e.clientX-rect.left, my=e.clientY-rect.top;
      const old=scale;
      const next=Math.max(MIN_SCALE,Math.min(MAX_SCALE,old*(e.deltaY<0?1.14:.88)));
      if(next===old) return;
      offsetX=mx-(mx-offsetX)*(next/old);
      offsetY=my-(my-offsetY)*(next/old);
      scale=next; draw();
    },{passive:false});

    viewport.addEventListener("pointerdown",e=>{
      dragging=true; viewport.setPointerCapture(e.pointerId);
      dragStartX=e.clientX; dragStartY=e.clientY;
      dragOriginX=offsetX; dragOriginY=offsetY;
      viewport.classList.add("is-dragging");
    });
    viewport.addEventListener("pointermove",e=>{
      if (dragging) {
        offsetX=dragOriginX+(e.clientX-dragStartX);
        offsetY=dragOriginY+(e.clientY-dragStartY);
        draw();
        hideHoverCard();
      }
    });

    // Hover belongs to the actual map surface. Keeping this on the canvas
    // prevents decorative viewport/frame layers from swallowing tile hover.
    canvas.addEventListener("pointermove",e=>{
      if (!dragging) updateHoverCard(e);
    });
    canvas.addEventListener("mousemove",e=>{
      if (!dragging) updateHoverCard(e);
    });
    canvas.addEventListener("pointerleave",hideHoverCard);
    viewport.addEventListener("pointerleave",hideHoverCard);
    const endDrag=e=>{
      dragging=false;
      viewport.classList.remove("is-dragging");
      try { viewport.releasePointerCapture(e.pointerId); } catch {}

      // Re-evaluate the tile immediately after panning ends instead of
      // requiring the mouse to leave/re-enter the map before hover returns.
      updateHoverCard(e);
    };
    viewport.addEventListener("pointerup",endDrag);
    viewport.addEventListener("pointercancel",endDrag);

    resizeObserver=new ResizeObserver(()=>resizeCanvas());
    resizeObserver.observe(viewport);
  }

  document.addEventListener("DOMContentLoaded",init);
  document.addEventListener("keydown",e=>{
    if (e.key==="Escape" && modal && !modal.classList.contains("hidden")) close();
    if ((e.key==="m" || e.key==="M") && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const tag=String(document.activeElement?.tagName||"").toLowerCase();
      if (tag==="input" || tag==="textarea" || document.activeElement?.isContentEditable) return;
      e.preventDefault();
      if (modal && !modal.classList.contains("hidden")) close(); else void open();
    }
  });

  // Keep party markers moving while the map is open using the existing global socket.
  document.addEventListener("DOMContentLoaded",()=>{
    const socket=window.GFSocket;
    if (!socket?.on) return;
    socket.on("world:player-moved",payload=>{
      if (!mapData || !modal || modal.classList.contains("hidden")) return;
      const id=Number(payload?.playerId);
      const member=(mapData.party||[]).find(p=>Number(p.id)===id);
      if (!member) return;
      member.x=Number(payload?.x);
      member.y=Number(payload?.y);
      draw();
    });
  });

  window.openFullWorldMap=open;
  window.closeFullWorldMap=close;
})();


// =======================
// WORLD RIGHT-RAIL TRACKERS
// =======================
document.addEventListener("DOMContentLoaded", () => {
  bindWorldActivityTrackers();
  loadActiveHuntTracker();
});


async function openWorldTreasureChest(id, generation) {
  try {
    const res = await fetch(`/api/world/treasure-chest/${id}/open`, {
      method: "POST", credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ generation })
    });
    const result = await res.json();
    if (!res.ok) {
      const message = result.error === "chest_already_opened"
        ? "Someone has already opened this chest."
        : result.error === "too_far_away"
          ? "Stand on the chest tile to open it."
          : "Could not open the treasure chest.";
      if (window.GFToast?.show) GFToast.show("Treasure Chest", message, { type: "error", durationMs: 4000 });
      else console.warn(message);
    } else {
      const loot = Array.isArray(result.loot) ? result.loot : [];
      const lines = loot.map(entry => {
        const quantity = Math.max(1, Number(entry.quantity) || 1);
        return entry.kind === "gold"
          ? `${quantity.toLocaleString()} Gold`
          : `${String(entry.name || "Item")} ×${quantity}${entry.itemLevel ? ` (Lv. ${entry.itemLevel})` : ""}`;
      });
      const rarity = String(result.rarity || "common");
      const title = `${rarity.charAt(0).toUpperCase()}${rarity.slice(1)} Chest Opened!`;
      if (window.GFToast?.show) {
        GFToast.show(title, lines.join(" • ") || "Treasure claimed!", {
          type: "success", durationMs: 7500
        });
      } else console.info(title, lines.join(" • "));
    }
    await refreshWorld();
  } catch (err) {
    console.error("Treasure chest interaction failed", err);
    if (window.GFToast?.show) GFToast.show("Treasure Chest", "Could not open the chest.", { type: "error" });
  }
}
window.openWorldTreasureChest = openWorldTreasureChest;

// Puzzle UI v1 — self-contained modal; no additional HTML/CSS required.
async function openGuildforgePuzzle(puzzleId) {
  const old=document.getElementById('gf-puzzle-overlay'); if(old) old.remove();
  const overlay=document.createElement('div');overlay.id='gf-puzzle-overlay';
  overlay.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.8);z-index:99999;display:grid;place-items:center;padding:20px';
  const panel=document.createElement('div');panel.style.cssText='width:min(460px,95vw);background:#172234;color:#e9edf7;border:1px solid #61718a;border-radius:12px;padding:24px;text-align:center';
  overlay.appendChild(panel);document.body.appendChild(overlay);
  const close=()=>overlay.remove();overlay.addEventListener('click',e=>{if(e.target===overlay)close();});
  async function refresh(){
    const res=await fetch(`/api/puzzles/${puzzleId}`,{credentials:'include'});const data=await res.json();
    if(!res.ok){panel.textContent=data.error||'Puzzle unavailable';return;}
    panel.replaceChildren();
    const title=document.createElement('h2');title.textContent=data.name;panel.appendChild(title);
    const clue=document.createElement('p');clue.textContent=data.clue;panel.appendChild(clue);
    const status=document.createElement('p');status.textContent=data.solved?'The mechanism awakens. Puzzle solved!':`Runes activated: ${data.progress.length} · Mistakes: ${data.attempts}`;panel.appendChild(status);
    const buttons=document.createElement('div');buttons.style.cssText='display:flex;gap:8px;justify-content:center;flex-wrap:wrap';panel.appendChild(buttons);
    if(!data.solved) for(const symbol of data.symbols){const b=document.createElement('button');b.textContent=symbol;b.style.cssText='padding:12px 16px;background:#2b3d57;color:white;border:1px solid #8093aa;border-radius:6px;cursor:pointer';buttons.appendChild(b);
      b.onclick=async()=>{buttons.querySelectorAll('button').forEach(x=>x.disabled=true);try{const r=await fetch(`/api/puzzles/${puzzleId}/action`,{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({symbol})});const result=await r.json();if(!r.ok)throw new Error(result.error||'Puzzle action failed');await refresh();if(result.solved){if(typeof refreshTrackedQuest==='function')await refreshTrackedQuest();if(typeof loadQuestList==='function')await loadQuestList();}}catch(e){alert(e.message);await refresh();}};
    }
    const exit=document.createElement('button');exit.textContent='Close';exit.style.cssText='margin-top:20px;padding:8px 20px';exit.onclick=close;panel.appendChild(exit);
  }
  await refresh();
}

// Shared world campfires. Separate from static world_objects so a fire can
// expire or be placed by another player without invalidating world tile caches.
let sharedCampfires = [];
let sharedCampfirePollInFlight = false;

function renderSharedCampfireMarkers() {
  const grid = document.getElementById("Grid");
  if (!grid) return;
  grid.querySelectorAll(".gf-shared-campfire").forEach(node => node.remove());
  const now = Date.now();
  for (const fire of sharedCampfires) {
    if (Number(fire.expiresAt) <= now) continue;
    const x = Number(fire.x), y = Number(fire.y);
    if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y)) continue;
    const tile = grid.querySelector(`.tile[data-x="${x}"][data-y="${y}"]`);
    if (!tile) continue;
    const marker = document.createElement("img");
    marker.className = "gf-shared-campfire";
    marker.src = "/images/world/campfire.webp";
    marker.alt = "";
    marker.decoding = "async";
    marker.title = "Shared campfire — rest here for enhanced recovery";
    marker.setAttribute("aria-label", "Active campfire");
    tile.appendChild(marker);
  }
}

async function refreshSharedCampfires() {
  if (sharedCampfirePollInFlight || !document.getElementById("Grid")) return;
  sharedCampfirePollInFlight = true;
  try {
    const response = await fetch("/rest/world-campfires", { credentials: "include", cache: "no-store" });
    if (!response.ok) return;
    const data = await response.json();
    if (!data.success || !Array.isArray(data.fires)) return;
    sharedCampfires = data.fires;
    renderSharedCampfireMarkers();
  } catch (error) { console.warn("Campfire update failed", error); }
  finally { sharedCampfirePollInFlight = false; }
}

if (!document.getElementById("gf-shared-campfire-style")) {
  const style = document.createElement("style");
  style.id = "gf-shared-campfire-style";
  style.textContent = `.gf-shared-campfire{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:22;pointer-events:none;width:70%;height:70%;object-fit:contain;filter:drop-shadow(0 2px 4px #000);animation:gf-fire-flicker 1.5s ease-in-out infinite alternate}@keyframes gf-fire-flicker{from{filter:drop-shadow(0 1px 3px #a63)}to{filter:drop-shadow(0 2px 7px #f83)}}`;
  document.head.appendChild(style);
}
document.addEventListener("DOMContentLoaded", () => { void refreshSharedCampfires(); });
window.setInterval(() => { void refreshSharedCampfires(); renderSharedCampfireMarkers(); }, 5000);
window.refreshSharedCampfires = refreshSharedCampfires;

window.openHuntResonance = async function () {
  if (isInCombat()) return;
  try {
    const response = await fetch('/hunts/resonance');
    const data = await response.json();
    if (!response.ok || !data.puzzle) throw new Error(data.error || 'Puzzle unavailable.');
    document.getElementById('huntResonanceDialog')?.remove();
    const dialog = document.createElement('dialog');
    dialog.id = 'huntResonanceDialog';
    dialog.style.cssText = 'background:#17232c;color:#e2efff;border:1px solid #7299b0;border-radius:10px;padding:24px;max-width:420px';
    const heading = document.createElement('h2'); heading.textContent = 'Resonance Stones'; dialog.append(heading);
    for (const hint of data.puzzle.hints) { const line = document.createElement('p'); line.textContent = hint; dialog.append(line); }
    const message = document.createElement('p'); message.textContent = data.puzzle.ready ? 'Strike each stone once in the correct order.' : 'Complete the tracking objectives to unlock the stones.'; dialog.append(message);
    const sequence = []; const buttons = [];
    for (const symbol of ['Frost','Stone','Wind','Thunder']) {
      const button = document.createElement('button'); button.textContent = symbol; button.disabled = !data.puzzle.ready;
      button.onclick = () => { sequence.push(symbol); button.disabled = true; message.textContent = sequence.join(' → '); submit.disabled = sequence.length !== 4; };
      buttons.push(button); dialog.append(button);
    }
    const submit = document.createElement('button'); submit.textContent = 'Sound the stones'; submit.disabled = true;
    const reset = document.createElement('button'); reset.textContent = 'Reset'; reset.onclick = () => { sequence.length = 0; buttons.forEach(b => b.disabled = !data.puzzle.ready); submit.disabled = true; message.textContent = 'Choose the order.'; };
    submit.onclick = async () => { submit.disabled = true; try {
      const res = await fetch('/hunts/resonance',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sequence})});
      const result = await res.json(); if (!res.ok) throw new Error(result.error);
      if (!result.progress?.advanced) { reset.click(); message.textContent = 'The stones fall silent. Wait 10 seconds before retrying.'; return; }
      dialog.close(); await loadActiveHuntTracker(); await loadNearbyObjects(); openLoreModal('The Frozen Maw','The earth trembles. Something is coming.');
    } catch(e) { reset.click(); message.textContent = e.message; } };
    const close = document.createElement('button'); close.textContent = 'Close'; close.onclick = () => dialog.close();
    dialog.append(document.createElement('hr'),submit,reset,close); document.body.append(dialog); dialog.addEventListener('close',()=>dialog.remove()); dialog.showModal();
  } catch(e) { showErrorToast(e.message); }
};
