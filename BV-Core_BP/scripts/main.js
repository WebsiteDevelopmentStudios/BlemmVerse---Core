import {
  world,
  system,
  CustomCommandParamType,
  CustomCommandStatus,
  CommandPermissionLevel
} from "@minecraft/server";

const PREFIX = "§8[§bBV-Core§8] §r";
const MAX_DIMENSIONS = 5;
const CUSTOM_DIMENSION_IDS = Array.from({ length: MAX_DIMENSIONS }, (_, i) => `blemmverse:dimension_${i + 1}`);
const TYPES = ["overworld", "nether", "end", "oneblock", "lifesteal"];
const PROPERTY_PREFIX = "bvcore:";
const BUILD_MIN_Y = -64;
const BUILD_MAX_Y = 319;
const BUILDING = new Set();
const GENERATED = new Set(); // Surface-ready chunks.
const UNDERGROUND = new Set();
const CHUNK_QUEUE = []; // Surface queue always has priority.
const UNDERGROUND_QUEUE = [];
const QUEUED = new Set();
const UNDERGROUND_QUEUED = new Set();
let chunkWorkerRunning = false;

function property(slot, key) { return `${PROPERTY_PREFIX}${slot}:${key}`; }
function tell(player, message) { try { player.sendMessage(`${PREFIX}${message}`); } catch {} }
function isAdmin(player) { return player.hasTag("bv.admin"); }
function getConfig(slot) {
  const name = world.getDynamicProperty(property(slot, "name"));
  const type = world.getDynamicProperty(property(slot, "type"));
  return {
    created: world.getDynamicProperty(property(slot, "created")) === true || (typeof name === "string" && name.length > 0),
    enabled: world.getDynamicProperty(property(slot, "enabled")) !== false,
    name: typeof name === "string" && name.length ? name : `Dimension ${slot}`,
    type: TYPES.includes(type) ? type : "overworld"
  };
}
function setConfig(slot, key, value) { world.setDynamicProperty(property(slot, key), value); }
function parseSlot(value) {
  const slot = Number(value);
  return Number.isInteger(slot) && slot >= 1 && slot <= MAX_DIMENSIONS ? slot : undefined;
}
function findFreeSlot() {
  for (let slot = 1; slot <= MAX_DIMENSIONS; slot++) if (!getConfig(slot).created) return slot;
  return undefined;
}
function getDimension(slot) { return world.getDimension(CUSTOM_DIMENSION_IDS[slot - 1]); }
function getSavedSpawn(slot) {
  const raw = world.getDynamicProperty(property(slot, "spawn"));
  if (typeof raw !== "string") return undefined;
  try {
    const p = JSON.parse(raw);
    return [p.x, p.y, p.z].every(Number.isFinite) ? p : undefined;
  } catch { return undefined; }
}
function saveSpawn(slot, p) {
  setConfig(slot, "spawn", JSON.stringify({ x: Math.floor(p.x) + 0.5, y: Math.floor(p.y), z: Math.floor(p.z) + 0.5 }));
}
function hash2(x, z, seed = 0) {
  let n = Math.imul(x, 374761393) + Math.imul(z, 668265263) + Math.imul(seed, 1442695041);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}
function smoothNoise(x, z, scale, seed = 0) {
  const gx = Math.floor(x / scale), gz = Math.floor(z / scale);
  const fx = (x / scale) - gx, fz = (z / scale) - gz;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const a = hash2(gx, gz, seed), b = hash2(gx + 1, gz, seed);
  const c = hash2(gx, gz + 1, seed), d = hash2(gx + 1, gz + 1, seed);
  const top = a + (b - a) * sx, bottom = c + (d - c) * sx;
  return top + (bottom - top) * sz;
}
function biomeAt(x, z) {
  const climate = smoothNoise(x, z, 190, 11);
  const moisture = smoothNoise(x, z, 145, 23);
  const weird = smoothNoise(x, z, 90, 37);
  if (climate < 0.19) return "snow";
  if (climate > 0.79 && moisture < 0.42) return "desert";
  if (moisture > 0.76 && climate > 0.38 && climate < 0.72) return "jungle";
  if (moisture < 0.28 && climate > 0.48) return "savanna";
  if (weird > 0.79) return "mountains";
  if (moisture > 0.54) return "forest";
  if (moisture > 0.43) return "birch";
  return "plains";
}
function terrainHeight(x, z, type) {
  const broad = (smoothNoise(x, z, 115, 3) - 0.5) * 34;
  const hills = (smoothNoise(x, z, 34, 5) - 0.5) * 13;
  const detail = (smoothNoise(x, z, 12, 7) - 0.5) * 4;
  const biome = biomeAt(x, z);
  if (type === "nether") return Math.max(38, Math.min(112, Math.floor(68 + broad * 0.5 + hills)));
  if (type === "end") return Math.max(42, Math.min(100, Math.floor(66 + broad * 0.35 + hills * 0.6)));
  let height = 68 + broad + hills + detail;
  if (biome === "mountains") height += 35 + smoothNoise(x, z, 22, 91) * 30;
  if (biome === "desert") height -= 3;
  if (biome === "snow") height += 5;
  if (smoothNoise(x, z, 250, 101) < 0.16) height = Math.min(height, 61); // broad ocean basins
  return Math.max(42, Math.min(180, Math.floor(height)));
}
function surfaceBlocks(biome) {
  if (biome === "desert") return { top: "minecraft:sand", soil: "minecraft:sandstone" };
  if (biome === "snow") return { top: "minecraft:snow", soil: "minecraft:grass_block" };
  if (biome === "savanna") return { top: "minecraft:grass_block", soil: "minecraft:dirt" };
  if (biome === "mountains") return { top: "minecraft:stone", soil: "minecraft:stone" };
  return { top: "minecraft:grass_block", soil: "minecraft:dirt" };
}
function placeTree(dimension, x, y, z, biome, seed) {
  const roll = hash2(x, z, seed);
  if (biome === "desert" || biome === "mountains") return;
  const chance = biome === "plains" ? 0.012 : biome === "savanna" ? 0.045 : biome === "forest" ? 0.24 : biome === "birch" ? 0.20 : biome === "jungle" ? 0.30 : 0.16;
  if (roll > chance) return;

  // Choose several tree forms per biome so a forest is not a repeated stamp.
  let species;
  if (biome === "birch") species = roll < chance * 0.45 ? "birch" : "tall_birch";
  else if (biome === "snow") species = roll < chance * 0.55 ? "spruce" : "pine";
  else if (biome === "jungle") species = roll < chance * 0.45 ? "jungle" : "large_jungle";
  else if (biome === "savanna") species = "acacia";
  else species = roll < chance * 0.28 ? "dark_oak" : roll < chance * 0.58 ? "birch" : "oak";

  const specs = {
    oak: ["minecraft:oak_sapling", "minecraft:oak_log", "minecraft:oak_leaves", 4, 6, 2],
    birch: ["minecraft:birch_sapling", "minecraft:birch_log", "minecraft:birch_leaves", 5, 7, 2],
    tall_birch: ["minecraft:birch_sapling", "minecraft:birch_log", "minecraft:birch_leaves", 7, 9, 2],
    spruce: ["minecraft:spruce_sapling", "minecraft:spruce_log", "minecraft:spruce_leaves", 6, 9, 2],
    pine: ["minecraft:spruce_sapling", "minecraft:spruce_log", "minecraft:spruce_leaves", 8, 11, 3],
    jungle: ["minecraft:jungle_sapling", "minecraft:jungle_log", "minecraft:jungle_leaves", 7, 10, 3],
    large_jungle: ["minecraft:jungle_sapling", "minecraft:jungle_log", "minecraft:jungle_leaves", 10, 14, 4],
    acacia: ["minecraft:acacia_sapling", "minecraft:acacia_log", "minecraft:acacia_leaves", 5, 7, 3],
    dark_oak: ["minecraft:dark_oak_sapling", "minecraft:dark_oak_log", "minecraft:dark_oak_leaves", 6, 8, 3]
  };
  const [sapling, trunk, leaves, minHeight, maxHeight, radius] = specs[species];
  const height = minHeight + Math.floor(hash2(x + 31, z - 17, seed + 41) * (maxHeight - minHeight + 1));
  const ground = dimension.getBlock({ x, y: y - 1, z });
  const base = dimension.getBlock({ x, y, z });
  if (!ground || !base || base.typeId !== "minecraft:air") return;

  // Place the sapling, then grow it immediately into its deterministic tree shape.
  base.setType(sapling);
  base.setType(trunk);
  const leanX = species === "acacia" ? (roll < 0.5 ? 1 : -1) : 0;
  const leanZ = species === "acacia" ? (roll < 0.5 ? -1 : 1) : 0;
  for (let dy = 1; dy < height; dy++) {
    const bx = x + (species === "acacia" && dy > height * 0.65 ? leanX : 0);
    const bz = z + (species === "acacia" && dy > height * 0.65 ? leanZ : 0);
    const block = dimension.getBlock({ x: bx, y: y + dy, z: bz });
    if (block) block.setType(trunk);
  }

  const crownY = y + height - (species === "spruce" || species === "pine" ? 3 : 2);
  for (let dy = 0; dy <= (species === "spruce" || species === "pine" ? height - 3 : 3); dy++) {
    const layerRadius = species === "spruce" || species === "pine"
      ? Math.max(1, Math.floor(radius * (1 - dy / Math.max(4, height))))
      : dy === 0 ? radius : dy === 1 ? radius : Math.max(1, radius - 1);
    for (let dx = -layerRadius; dx <= layerRadius; dx++) {
      for (let dz = -layerRadius; dz <= layerRadius; dz++) {
        if (Math.abs(dx) + Math.abs(dz) > layerRadius * 2 - (dy % 2)) continue;
        const leaf = dimension.getBlock({ x: x + dx, y: crownY + dy, z: z + dz });
        if (leaf && (leaf.typeId === "minecraft:air" || leaf.typeId.includes("short_grass") || leaf.typeId.includes("flower"))) leaf.setType(leaves);
      }
    }
  }
}
function oreAt(x, y, z) {
  const roll = hash2(x * 17 + y * 3, z * 19 - y * 5, 313);
  const deep = y <= 0;
  if (y < -48 && roll > 0.994) return deep ? "minecraft:deepslate_diamond_ore" : "minecraft:diamond_ore";
  if (y < 16 && roll > 0.991) return deep ? "minecraft:deepslate_diamond_ore" : "minecraft:diamond_ore";
  if (y < 32 && roll > 0.988) return deep ? "minecraft:deepslate_gold_ore" : "minecraft:gold_ore";
  if (y < 64 && roll > 0.982) return deep ? "minecraft:deepslate_iron_ore" : "minecraft:iron_ore";
  if (y < 96 && roll > 0.980) return "minecraft:coal_ore";
  if (y < 40 && roll > 0.974) return deep ? "minecraft:deepslate_redstone_ore" : "minecraft:redstone_ore";
  if (y < 32 && roll > 0.972) return deep ? "minecraft:deepslate_lapis_ore" : "minecraft:lapis_ore";
  if (y < 24 && roll > 0.968) return deep ? "minecraft:deepslate_copper_ore" : "minecraft:copper_ore";
  return undefined;
}
function chunkKey(slot, cx, cz) { return `${slot}:${cx}:${cz}`; }
function queueChunk(slot, cx, cz) {
  const key = chunkKey(slot, cx, cz);
  if (GENERATED.has(key) || QUEUED.has(key)) return;
  if (world.getDynamicProperty(property(slot, `surface:${cx}:${cz}`)) === true) {
    GENERATED.add(key);
    return;
  }
  QUEUED.add(key);
  CHUNK_QUEUE.push({ slot, cx, cz, key });
}
function queueUnderground(slot, cx, cz) {
  const key = chunkKey(slot, cx, cz);
  if (!GENERATED.has(key) || UNDERGROUND.has(key) || UNDERGROUND_QUEUED.has(key)) return;
  if (world.getDynamicProperty(property(slot, `underground:${cx}:${cz}`)) === true) {
    UNDERGROUND.add(key);
    return;
  }
  UNDERGROUND_QUEUED.add(key);
  UNDERGROUND_QUEUE.push({ slot, cx, cz, key });
}
function queueNearbyChunks(player, slot, radius = 2) {
  const p = player.location;
  const pcx = Math.floor(p.x / 16), pcz = Math.floor(p.z / 16);
  for (let ring = 0; ring <= radius; ring++) {
    for (let dx = -ring; dx <= ring; dx++) {
      for (let dz = -ring; dz <= ring; dz++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
        queueChunk(slot, pcx + dx, pcz + dz);
      }
    }
  }
}
function queuePlayerUnderground(player, slot) {
  const cx = Math.floor(player.location.x / 16);
  const cz = Math.floor(player.location.z / 16);
  queueUnderground(slot, cx, cz);
}
function* generateSurfaceChunk(slot, cx, cz) {
  const config = getConfig(slot);
  const dimension = getDimension(slot);
  const minX = cx * 16, minZ = cz * 16;
  let probe;
  try { probe = dimension.getBlock({ x: minX + 8, y: 80, z: minZ + 8 }); } catch {}
  if (!probe) return false;
  const trees = [];
  for (let x = minX; x < minX + 16; x++) {
    for (let z = minZ; z < minZ + 16; z++) {
      const biome = biomeAt(x, z);
      const h = terrainHeight(x, z, config.type);
      const surface = surfaceBlocks(biome);
      const ocean = (config.type === "overworld" || config.type === "lifesteal") && h < 62;
      const topY = ocean ? 62 : h;

      // First make the entire column solid. No thin floating surface sheets.
      for (let y = BUILD_MIN_Y; y < h - 3; y++) {
        const block = dimension.getBlock({ x, y, z });
        if (!block) return false;
        block.setType(y === BUILD_MIN_Y ? "minecraft:bedrock" : y <= 0 ? "minecraft:deepslate" : "minecraft:stone");
      }
      // Yield once per column, not once per block, to keep generation moving.
      yield;
      // Add soil and biome surface after the foundation exists.
      for (let y = Math.max(BUILD_MIN_Y + 1, h - 3); y <= topY; y++) {
        const block = dimension.getBlock({ x, y, z });
        if (!block) return false;
        if (y > h) block.setType(ocean ? "minecraft:water" : "minecraft:air");
        else if (y === h) block.setType(surface.top);
        else block.setType(surface.soil);
      }
      for (let y = topY + 1; y <= topY + 3; y++) {
        const block = dimension.getBlock({ x, y, z });
        if (block) block.setType("minecraft:air");
      }
      if (!ocean && (config.type === "overworld" || config.type === "lifesteal")) {
        const roll = hash2(x, z, 991);
        if (biome === "snow" && h < 110) {
          const snow = dimension.getBlock({ x, y: h + 1, z });
          if (snow) snow.setType("minecraft:snow_layer");
        }
        if (hash2(x, z, 992) < 0.22) trees.push({ x, y: h + 1, z, biome, seed: 991 });
        if (biome === "plains" && roll < 0.035) {
          const flower = dimension.getBlock({ x, y: h + 1, z });
          if (flower) flower.setType(roll < 0.012 ? "minecraft:poppy" : "minecraft:dandelion");
        } else if (biome !== "desert" && roll < 0.09) {
          const grass = dimension.getBlock({ x, y: h + 1, z });
          if (grass) grass.setType("minecraft:short_grass");
        }
      }
      yield;
    }
  }
  for (const tree of trees) {
    placeTree(dimension, tree.x, tree.y, tree.z, tree.biome, tree.seed);
    yield;
  }
  return true;
}
function* generateUndergroundChunk(slot, cx, cz) {
  const config = getConfig(slot);
  const dimension = getDimension(slot);
  const minX = cx * 16, minZ = cz * 16;
  for (let x = minX; x < minX + 16; x++) {
    for (let z = minZ; z < minZ + 16; z++) {
      const h = terrainHeight(x, z, config.type);
      for (let y = BUILD_MIN_Y + 5; y < h - 4; y++) {
        const block = dimension.getBlock({ x, y, z });
        if (!block) return false;
        // Carve caves only inside an already-solid foundation; preserve a deep floor.
        const caveNoise = smoothNoise(x + y * 2, z - y, 17, 707);
        const caveDetail = smoothNoise(x - y, z + y * 3, 9, 709);
        const cave = y > BUILD_MIN_Y + 8 && y < h - 8 && caveNoise > 0.82 && caveDetail > 0.68;
        if (cave) block.setType("minecraft:air");
        else if (config.type === "overworld" || config.type === "lifesteal") {
          const ore = oreAt(x, y, z);
          if (ore) block.setType(ore);
        }
        yield;
      }
    }
  }
  return true;
}
function startChunkWorker() {
  if (chunkWorkerRunning) return;
  chunkWorkerRunning = true;
  system.runJob((function* () {
    try {
      while (CHUNK_QUEUE.length || UNDERGROUND_QUEUE.length) {
        // Finish all queued visible surfaces before spending time underground.
        const surfaceTask = CHUNK_QUEUE.length ? CHUNK_QUEUE.shift() : undefined;
        if (surfaceTask) {
          try {
            const done = yield* generateSurfaceChunk(surfaceTask.slot, surfaceTask.cx, surfaceTask.cz);
            if (done) {
              GENERATED.add(surfaceTask.key);
              setConfig(surfaceTask.slot, `surface:${surfaceTask.cx}:${surfaceTask.cz}`, true);
            } else {
              // Not loaded: retry after the player approaches again.
            }
          } catch (e) {
            console.warn(`[BV-Core] Surface generation failed (${surfaceTask.key}): ${e}`);
          } finally {
            QUEUED.delete(surfaceTask.key);
          }
          yield;
          continue;
        }
        const undergroundTask = UNDERGROUND_QUEUE.shift();
        if (!undergroundTask) continue;
        try {
          const done = yield* generateUndergroundChunk(undergroundTask.slot, undergroundTask.cx, undergroundTask.cz);
          if (done) {
            UNDERGROUND.add(undergroundTask.key);
            setConfig(undergroundTask.slot, `underground:${undergroundTask.cx}:${undergroundTask.cz}`, true);
          }
        } catch (e) {
          console.warn(`[BV-Core] Underground generation failed (${undergroundTask.key}): ${e}`);
        } finally {
          UNDERGROUND_QUEUED.delete(undergroundTask.key);
        }
        yield;
      }
    } finally {
      chunkWorkerRunning = false;
      if (CHUNK_QUEUE.length || UNDERGROUND_QUEUE.length) startChunkWorker();
    }
  })());
}
function findSurfaceY(dimension, x, z, type) {
  const guess = terrainHeight(x, z, type);
  for (let y = Math.min(BUILD_MAX_Y, guess + 12); y >= BUILD_MIN_Y; y--) {
    const b = dimension.getBlock({ x: Math.floor(x), y, z: Math.floor(z) });
    if (b && b.typeId !== "minecraft:air" && b.typeId !== "minecraft:water" && b.typeId !== "minecraft:lava") return y + 1;
  }
  return guess + 1;
}
function buildAndEnter(player, slot) {
  const config = getConfig(slot);
  if (!config.created) return tell(player, "That slot has not been created yet.");
  if (!config.enabled) return tell(player, "That slot is disabled.");
  if (BUILDING.has(slot)) return tell(player, "This dimension is already being generated. Please wait.");
  const dimension = getDimension(slot);
  const saved = getSavedSpawn(slot);
  const spawnX = saved ? saved.x : 8.5;
  const spawnZ = saved ? saved.z : 8.5;
  const initialChunkX = Math.floor(spawnX / 16);
  const initialChunkZ = Math.floor(spawnZ / 16);
  const key = chunkKey(slot, initialChunkX, initialChunkZ);
  BUILDING.add(slot);
  tell(player, `Loading ${config.name}: entering safely, then generating the spawn chunk first...`);
  // Enter high above the spawn so the destination chunk becomes loaded before block placement.
  try {
    player.teleport({ x: spawnX, y: 180, z: spawnZ }, { dimension });
  } catch (e) {
    BUILDING.delete(slot);
    tell(player, "Could not enter this custom dimension. Check the content log.");
    console.warn(`[BV-Core] Initial teleport failed: ${e}`);
    return;
  }
  system.runJob((function* () {
    try {
      // Wait for the player's destination chunk to become available to the Script API.
      let centerBlock;
      for (let retry = 0; retry < 100; retry++) {
        try { centerBlock = dimension.getBlock({ x: Math.floor(spawnX), y: 100, z: Math.floor(spawnZ) }); } catch {}
        if (centerBlock) break;
        yield;
      }
      if (!centerBlock) throw new Error("Spawn chunk did not load after teleport.");
      queueChunk(slot, initialChunkX, initialChunkZ);
      startChunkWorker();
      // Wait only for the visible surface; underground generation is deferred.
      for (let retry = 0; retry < 1200 && !GENERATED.has(key); retry++) yield;
      if (!GENERATED.has(key)) throw new Error("Spawn chunk generation timed out.");
      const surfaceY = findSurfaceY(dimension, spawnX, spawnZ, config.type);
      const landing = { x: spawnX, y: surfaceY, z: spawnZ };
      player.teleport(landing, { dimension });
      if (!saved) saveSpawn(slot, landing);
      tell(player, `Spawn surface generated! ${config.name} is ready. Nearby surfaces load first; underground generates as you explore.`);
      queueNearbyChunks(player, slot, 3);
      queuePlayerUnderground(player, slot);
      startChunkWorker();
    } catch (e) {
      tell(player, "Chunk generation failed. You were kept above the void; try /bv:tp again.");
      console.warn(`[BV-Core] Spawn generation error for slot ${slot}: ${e}`);
    } finally {
      BUILDING.delete(slot);
    }
  })());
}
system.runInterval(() => {
  for (const player of world.getPlayers()) {
    const match = CUSTOM_DIMENSION_IDS.indexOf(player.dimension.id);
    if (match < 0) continue;
    const slot = match + 1;
    const config = getConfig(slot);
    if (!config.created || !config.enabled) continue;
    // Visible surface is prioritized in a small radius; underground follows only the player's visited chunk.
    queueNearbyChunks(player, slot, 2);
    queuePlayerUnderground(player, slot);
  }
  startChunkWorker();
}, 20);

function handle(player, action, args = []) {
  if (action === "help") {
    tell(player, "Commands: /bv:create <type> <name>, /bv:list, /bv:info <slot>, /bv:tp <slot>, /bv:setspawn <slot>, /bv:spawn <slot>, /bv:return");
    tell(player, "Types: overworld, nether, end, lifesteal, oneblock. Admin tag: bv.admin. Five custom slots maximum.");
    return;
  }
  if (action === "list") {
    tell(player, "BV-Core dimension slots:");
    for (let slot = 1; slot <= MAX_DIMENSIONS; slot++) {
      const c = getConfig(slot);
      tell(player, c.created ? `${slot}. ${c.name} [${c.type}] ${c.enabled ? "Enabled" : "Disabled"}` : `${slot}. Empty`);
    }
    return;
  }
  if (action === "create") {
    if (!isAdmin(player)) return tell(player, "Admin permission required (tag bv.admin).");
    const type = String(args[0] || "").toLowerCase();
    const name = String(args[1] || "").trim();
    if (!TYPES.includes(type) || !name) return tell(player, "Usage: /bv:create <overworld|nether|end|lifesteal|oneblock> <dimension name>");
    if (name.length > 32) return tell(player, "Names must be 32 characters or fewer.");
    const slot = findFreeSlot();
    if (!slot) return tell(player, "All five dimension slots are occupied.");
    setConfig(slot, "created", true);
    setConfig(slot, "name", name);
    setConfig(slot, "type", type);
    setConfig(slot, "enabled", true);
    tell(player, `Created "${name}" in slot ${slot}. Run /bv:tp ${slot} to generate and enter it.`);
    return;
  }
  const slot = parseSlot(args[0]);
  if (action === "return") {
    try {
      player.teleport(world.getDefaultSpawnLocation(), { dimension: world.getDimension("minecraft:overworld") });
      tell(player, "Returned to the Overworld.");
    } catch (e) { tell(player, "Could not return to the Overworld."); }
    return;
  }
  if (action === "info") {
    if (!slot) return tell(player, "Usage: /bv:info <1-5>");
    const c = getConfig(slot);
    return tell(player, `${c.name} | ${c.type} | ${c.enabled ? "Enabled" : "Disabled"} | Spawn: ${getSavedSpawn(slot) ? "saved" : "auto"}`);
  }
  if (action === "tp" || action === "spawn") {
    if (!slot) return tell(player, `Usage: /bv:${action} <1-5>`);
    return buildAndEnter(player, slot);
  }
  if (action === "setspawn") {
    if (!isAdmin(player)) return tell(player, "Admin permission required (tag bv.admin).");
    if (!slot) return tell(player, "Usage: /bv:setspawn <1-5>");
    if (player.dimension.id !== CUSTOM_DIMENSION_IDS[slot - 1]) return tell(player, "Stand inside that BV-Core dimension before setting its spawn.");
    saveSpawn(slot, player.location);
    return tell(player, `Saved slot ${slot} spawn.`);
  }
  tell(player, "Unknown command. Use /bv:help.");
}
function register(registry, name, description, parameters, action) {
  registry.registerCommand({
    name: `bv:${name}`,
    description,
    permissionLevel: CommandPermissionLevel.Any,
    cheatsRequired: false,
    ...(parameters.length ? { mandatoryParameters: parameters } : {})
  }, (origin, ...args) => {
    const player = origin.sourceEntity;
    if (!player || player.typeId !== "minecraft:player") return { status: CustomCommandStatus.Failure, message: "Run this command as a player." };
    system.run(() => {
      try { handle(player, action, args); }
      catch (e) { tell(player, "BV-Core command failed."); console.warn(`[BV-Core] ${name}: ${e}`); }
    });
    return { status: CustomCommandStatus.Success, message: "BV-Core command received." };
  });
}
system.beforeEvents.startup.subscribe((event) => {
  const registry = event.customCommandRegistry;
  registry.registerEnum("bv:dimension_type", TYPES);
  register(registry, "help", "Show BV-Core help", [], "help");
  register(registry, "list", "List all five dimension slots", [], "list");
  register(registry, "info", "Show a dimension slot", [{ type: CustomCommandParamType.Integer, name: "slot" }], "info");
  register(registry, "tp", "Generate and travel to a dimension slot", [{ type: CustomCommandParamType.Integer, name: "slot" }], "tp");
  register(registry, "create", "Create a dimension slot", [
    { type: CustomCommandParamType.Enum, name: "bv:dimension_type" },
    { type: CustomCommandParamType.String, name: "dimension_name" }
  ], "create");
  register(registry, "setspawn", "Save this slot's spawn", [{ type: CustomCommandParamType.Integer, name: "slot" }], "setspawn");
  register(registry, "spawn", "Generate and travel to a slot spawn", [{ type: CustomCommandParamType.Integer, name: "slot" }], "spawn");
  register(registry, "return", "Return to the Overworld", [], "return");
  console.warn("[BV-Core] Terrain generator and commands registered.");
});
