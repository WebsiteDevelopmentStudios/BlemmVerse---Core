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
const GENERATED = new Set();
const CHUNK_QUEUE = [];
const QUEUED = new Set();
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
function terrainHeight(x, z, type) {
  // Use absolute world coordinates so neighboring chunks share identical terrain edges.
  const broad = Math.sin(x * 0.018) * 13 + Math.cos(z * 0.021) * 11;
  const detail = Math.sin((x + z) * 0.065) * 3 + Math.cos((x - z) * 0.052) * 2;
  const rolling = broad + detail;
  if (type === "nether") return Math.max(42, Math.min(95, Math.floor(68 + rolling * 0.55)));
  if (type === "end") return Math.max(48, Math.min(88, Math.floor(66 + rolling * 0.35)));
  return Math.max(55, Math.min(100, Math.floor(68 + rolling * 0.55)));
}
function blocksFor(type) {
  if (type === "nether") return { stone: "minecraft:netherrack", surface: "minecraft:netherrack", soil: "minecraft:netherrack" };
  if (type === "end") return { stone: "minecraft:end_stone", surface: "minecraft:end_stone", soil: "minecraft:end_stone" };
  return { stone: "minecraft:stone", surface: "minecraft:grass_block", soil: "minecraft:dirt" };
}
function chunkKey(slot, cx, cz) { return `${slot}:${cx}:${cz}`; }
function queueChunk(slot, cx, cz) {
  const key = chunkKey(slot, cx, cz);
  if (GENERATED.has(key) || QUEUED.has(key)) return;
  if (world.getDynamicProperty(property(slot, `chunk:${cx}:${cz}`)) === true) {
    GENERATED.add(key);
    return;
  }
  QUEUED.add(key);
  CHUNK_QUEUE.push({ slot, cx, cz, key });
}
function queueNearbyChunks(player, slot, radius = 1) {
  const p = player.location;
  const pcx = Math.floor(p.x / 16), pcz = Math.floor(p.z / 16);
  // Center chunk first, then nearby chunks outward.
  for (let ring = 0; ring <= radius; ring++) {
    for (let dx = -ring; dx <= ring; dx++) {
      for (let dz = -ring; dz <= ring; dz++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
        queueChunk(slot, pcx + dx, pcz + dz);
      }
    }
  }
}
function* generateChunk(slot, cx, cz) {
  const config = getConfig(slot);
  const dimension = getDimension(slot);
  const material = blocksFor(config.type);
  const minX = cx * 16, minZ = cz * 16;
  // Probe the chunk before doing any work. Unloaded chunks are retried when the player approaches.
  let probe;
  try { probe = dimension.getBlock({ x: minX + 8, y: 80, z: minZ + 8 }); } catch {}
  if (!probe) return false;
  for (let x = minX; x < minX + 16; x++) {
    for (let z = minZ; z < minZ + 16; z++) {
      const h = terrainHeight(x, z, config.type);
      // Only place the five terrain layers needed for a solid surface; avoid a 300-block-deep wall.
      for (let y = h - 5; y < h; y++) {
        let block;
        try { block = dimension.getBlock({ x, y, z }); } catch {}
        if (!block) return false;
        if (y === h - 1) block.setType(material.surface);
        else if (y >= h - 3) block.setType(material.soil);
        else block.setType(material.stone);
      }
      yield;
    }
  }
  return true;
}
function startChunkWorker() {
  if (chunkWorkerRunning) return;
  chunkWorkerRunning = true;
  system.runJob((function* () {
    try {
      while (CHUNK_QUEUE.length) {
        const item = CHUNK_QUEUE.shift();
        if (!item) continue;
        try {
          const completed = yield* generateChunk(item.slot, item.cx, item.cz);
          if (completed) {
            GENERATED.add(item.key);
            setConfig(item.slot, `chunk:${item.cx}:${item.cz}`, true);
          }
        } catch (e) {
          console.warn(`[BV-Core] Chunk generation failed (${item.key}): ${e}`);
        } finally {
          QUEUED.delete(item.key);
        }
        yield;
      }
    } finally {
      chunkWorkerRunning = false;
      if (CHUNK_QUEUE.length) startChunkWorker();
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
      // Wait for this chunk to finish before moving the player down onto its surface.
      for (let retry = 0; retry < 1200 && !GENERATED.has(key); retry++) yield;
      if (!GENERATED.has(key)) throw new Error("Spawn chunk generation timed out.");
      const surfaceY = findSurfaceY(dimension, spawnX, spawnZ, config.type);
      const landing = { x: spawnX, y: surfaceY, z: spawnZ };
      player.teleport(landing, { dimension });
      if (!saved) saveSpawn(slot, landing);
      tell(player, `Spawn chunk generated! ${config.name} is ready. Nearby chunks will build as you explore.`);
      queueNearbyChunks(player, slot, 2);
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
    if (!getConfig(slot).created || !getConfig(slot).enabled) continue;
    // Queue a small ring around the player; unloaded chunks are skipped and retried on the next scan.
    queueNearbyChunks(player, slot, 2);
  }
  startChunkWorker();
}, 40);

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
