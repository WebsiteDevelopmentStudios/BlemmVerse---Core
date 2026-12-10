import {
  world,
  system,
  CustomCommandParamType,
  CustomCommandStatus,
  CommandPermissionLevel,
  BlockVolume
} from "@minecraft/server";

const PREFIX = "§8[§bBV-Core§8] §r";
const BV_LOG_LIMIT = 40;
const BV_LOGS = [];
function bvLog(message) {
 const line = String(message);
 BV_LOGS.push(line);
 if (BV_LOGS.length > BV_LOG_LIMIT) BV_LOGS.shift();
 console.warn(line);
}
const MAX_DIMENSIONS = 5;
const CUSTOM_DIMENSION_IDS = Array.from({ length: MAX_DIMENSIONS }, (_, i) => `blemmverse:dimension_${i + 1}`);
const TYPES = ["overworld", "void", "oneblock", "lifesteal"];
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
const PLAYER_CHUNKS = new Map();
let chunkWorkerRunning = false;
let ACTIVE_SEED = 0;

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
  seed = (seed + ACTIVE_SEED) | 0;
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
  // Large climate cells make biomes feel like regions rather than noisy patches.
  const temperature = smoothNoise(x, z, 430, 11);
  const moisture = smoothNoise(x, z, 360, 23);
  const erosion = smoothNoise(x, z, 175, 37);
  const weird = smoothNoise(x, z, 250, 41);
  const coast = smoothNoise(x, z, 250, 101);
  if (coast < 0.11) return "ocean";
  if (temperature < 0.13) return moisture > 0.58 ? "ice_spikes" : "snowy_plains";
  if (temperature < 0.23) return moisture > 0.62 ? "snowy_taiga" : "grove";
  if (weird > 0.84 && temperature < 0.58) return moisture > 0.5 ? "frozen_peaks" : "jagged_peaks";
  if (weird > 0.77) return moisture > 0.55 ? "windswept_forest" : "windswept_hills";
  if (temperature > 0.84 && moisture < 0.35) return erosion > 0.66 ? "eroded_badlands" : "desert";
  if (temperature > 0.75 && moisture < 0.49) return moisture < 0.22 ? "badlands" : "savanna";
  if (temperature > 0.69 && moisture > 0.78) return erosion > 0.62 ? "bamboo_jungle" : "jungle";
  if (temperature > 0.60 && moisture > 0.70) return "mangrove_swamp";
  if (moisture > 0.84 && temperature > 0.42 && temperature < 0.68) return "swamp";
  if (temperature > 0.53 && moisture > 0.62) return weird > 0.58 ? "dark_forest" : "flower_forest";
  if (temperature > 0.42 && moisture > 0.55) return weird > 0.68 ? "old_growth_birch_forest" : "birch_forest";
  if (temperature > 0.35 && moisture > 0.42) return weird > 0.72 ? "old_growth_pine_taiga" : "taiga";
  if (temperature > 0.72 && moisture < 0.58) return "savanna_plateau";
  if (temperature > 0.62 && moisture < 0.48) return "wooded_badlands";
  if (weird > 0.70 && temperature > 0.48) return "cherry_grove";
  if (moisture > 0.47) return "forest";
  if (weird > 0.60) return "sunflower_plains";
  return "plains";
}

function rawTerrainHeight(x, z, type) {
  const broad = (smoothNoise(x, z, 190, 3) - 0.5) * 30;
  const hills = (smoothNoise(x, z, 68, 5) - 0.5) * 15;
  const detail = (smoothNoise(x, z, 22, 7) - 0.5) * 3;
  const biome = biomeAt(x, z);
  if (type === "nether") return Math.max(38, Math.min(112, Math.floor(68 + broad * 0.45 + hills * 0.65)));
  if (type === "end") return Math.max(42, Math.min(100, Math.floor(66 + broad * 0.35 + hills * 0.55)));

  let height = 68 + broad + hills + detail;
  // Mountain uplift comes from a continuous noise field, not abrupt biome borders.
  // This prevents the sheer walls produced when a mountain biome starts suddenly.
  const mountainMass = smoothNoise(x, z, 310, 91);
  const mountainPeak = smoothNoise(x, z, 105, 93);
  const mountainStrength = Math.max(0, (mountainMass - 0.57) / 0.43);
  height += mountainStrength * (18 + mountainPeak * 30);

  if (biome.includes("badlands")) height += 5 + smoothNoise(x, z, 95, 92) * 12;
  if (biome.includes("desert")) height -= 3;
  if (biome.includes("snow") || biome === "ice_spikes" || biome === "grove") height += 3;
  if (biome === "swamp" || biome === "mangrove_swamp") height -= 6;
  if (biome === "meadow" || biome === "cherry_grove") height += 4;
  if (biome === "ocean" || smoothNoise(x, z, 290, 101) < 0.13) height = Math.min(height, 61);
  return Math.max(42, Math.min(145, Math.floor(height)));
}

function terrainHeight(x, z, type) {
  // rawTerrainHeight uses continuous noise, so adjacent columns already join smoothly.
  // Avoid nine noise evaluations per column; this is a major generation-time reduction.
  return rawTerrainHeight(x, z, type);
}
function surfaceBlocks(biome) {
  if (biome === "desert" || biome.includes("badlands")) return { top: "minecraft:red_sand", soil: "minecraft:red_sandstone" };
  if (biome.includes("snow") || biome === "ice_spikes" || biome === "grove" || biome.includes("frozen")) return { top: "minecraft:grass_block", soil: "minecraft:dirt" };
  if (biome.includes("peak") || biome.includes("windswept")) return { top: "minecraft:stone", soil: "minecraft:stone" };
  if (biome === "swamp" || biome === "mangrove_swamp") return { top: "minecraft:mud", soil: "minecraft:dirt" };
  if (biome === "beach" || biome === "snowy_beach") return { top: biome === "snowy_beach" ? "minecraft:snow" : "minecraft:sand", soil: "minecraft:sand" };
  if (biome === "stony_shore") return { top: "minecraft:gravel", soil: "minecraft:stone" };
  if (biome === "savanna" || biome === "savanna_plateau") return { top: "minecraft:grass_block", soil: "minecraft:dirt" };
  // Use the vanilla grass block so Bedrock applies the dimension biome tint.
  return { top: "minecraft:grass_block", soil: "minecraft:dirt" };
}

const TREEGEN_IDS = {
  oak: "blemmverse:treegen_oak",
  birch: "blemmverse:treegen_birch",
  spruce: "blemmverse:treegen_spruce",
  jungle: "blemmverse:treegen_jungle",
  acacia: "blemmverse:treegen_acacia",
  dark_oak: "blemmverse:treegen_dark_oak",
  mangrove: "blemmverse:treegen_mangrove",
  cherry: "blemmverse:treegen_cherry",
  pale_oak: "blemmverse:treegen_pale_oak"
};
function placeTree(dimension, x, y, z, biome, seed) {
  if (biome === "desert" || biome.includes("badlands") || biome.includes("peak") || biome === "stony_shore") return;
  const family = biome.includes("birch") ? "birch"
    : biome.includes("taiga") || biome === "grove" || biome.includes("snow") ? "spruce"
    : biome.includes("jungle") ? "jungle"
    : biome.includes("savanna") ? "acacia"
    : biome === "dark_forest" ? "dark_oak"
    : biome === "mangrove_swamp" || biome === "swamp" ? "mangrove"
    : biome === "cherry_grove" ? "cherry"
    : biome === "pale_garden" ? "pale_oak" : "oak";
  const density = biome === "plains" || biome === "sunflower_plains" || biome === "meadow" ? 0.10
    : biome === "forest" || biome === "flower_forest" || biome.includes("birch") ? 0.48
    : biome.includes("jungle") || biome === "dark_forest" ? 0.62
    : biome.includes("taiga") || biome === "grove" ? 0.42
    : biome === "mangrove_swamp" || biome === "swamp" ? 0.30
    : biome === "cherry_grove" ? 0.28 : 0.14;
  if (hash2(Math.floor(x / 12), Math.floor(z / 12), seed + 500) > density) return;
  const ground = dimension.getBlock({x,y:y-1,z});
  const base = dimension.getBlock({x,y,z});
  if (!ground || !base) return;
  const groundId = ground.typeId;
  const validSoil = groundId === "blemmverse:biome_grass" ||
    groundId.startsWith("blemmverse:grass_") ||
    ["minecraft:grass_block","minecraft:dirt","minecraft:coarse_dirt","minecraft:podzol",
     "minecraft:rooted_dirt","minecraft:mud","minecraft:moss_block"].includes(groundId);
  if (!validSoil) return;
  // Tree features require an air block above the soil. Remove only replaceable
  // surface plants/snow so candidates are not silently discarded.
  const replaceable = ["minecraft:short_grass","minecraft:tall_grass","minecraft:fern",
    "minecraft:large_fern","minecraft:deadbush","minecraft:dandelion","minecraft:poppy",
    "minecraft:blue_orchid","minecraft:allium","minecraft:azure_bluet","minecraft:oxeye_daisy",
    "minecraft:cornflower","minecraft:lily_of_the_valley","minecraft:sunflower",
    "minecraft:rose_bush","minecraft:peony","minecraft:snow_layer"].includes(base.typeId);
  if (base.typeId !== "minecraft:air" && !replaceable) return;
  if (replaceable) base.setType("minecraft:air");
  // Generate directly instead of depending on a helper entity spawning during
  // chunk generation. The summonable treegen entities remain available for testing.
  system.run(() => growTreeFromGenerator({
    typeId: TREEGEN_IDS[family],
    dimension,
    location: { x: x + 0.5, y, z: z + 0.5 },
    remove() {}
  }));
}

const TREE_FEATURES = {
  oak: "minecraft:oak_tree_feature",
  birch: "minecraft:birch_tree_feature",
  spruce: "minecraft:spruce_tree_feature",
  jungle: "minecraft:jungle_tree_feature",
  acacia: "minecraft:acacia_tree_feature",
  dark_oak: "minecraft:dark_oak_tree_feature",
  mangrove: "minecraft:mangrove_tree_feature",
  cherry: "minecraft:cherry_tree_feature",
  pale_oak: "minecraft:pale_oak_tree_feature"
};

function growTreeFromGenerator(entity) {
  const prefix = "blemmverse:treegen_";
  const species = entity.typeId.startsWith(prefix) ? entity.typeId.slice(prefix.length) : "";
  const feature = TREE_FEATURES[species];
  const dimension = entity.dimension;
  const p = entity.location;
  const location = { x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) };

  try {
    if (!feature) return;
    const ground = dimension.getBlock({ x: location.x, y: location.y - 1, z: location.z });
    if (!ground) return;
    const originalGroundType = ground.typeId;
    const isCustomGrass = originalGroundType === "blemmverse:biome_grass" ||
      originalGroundType.startsWith("blemmverse:grass_");
    const validSoil = isCustomGrass || [
      "minecraft:grass_block", "minecraft:dirt", "minecraft:coarse_dirt",
      "minecraft:podzol", "minecraft:rooted_dirt", "minecraft:mud",
      "minecraft:moss_block"
    ].includes(originalGroundType);
    if (!validSoil) {
      bvLog(`[BV-Core] Tree ${species} skipped: unsupported soil ${originalGroundType} at ${location.x},${location.y-1},${location.z}`);
      return;
    }

    // Vanilla tree features validate against vanilla soil. Temporarily swap BV
    // grass to vanilla grass for placement, then restore it if no tree replaces it.
    const wasCustomGrass = isCustomGrass;
    if (wasCustomGrass) ground.setType("minecraft:grass_block");
    let placed = false;
    try {
      placed = dimension.placeFeature(feature, location, false);
    } finally {
      if (wasCustomGrass) {
        const afterGround = dimension.getBlock({ x: location.x, y: location.y - 1, z: location.z });
        if (afterGround && afterGround.typeId === "minecraft:grass_block") {
          afterGround.setType(originalGroundType);
        }
      }
    }
    if (placed) bvLog(`[BV-Core] Tree placed: ${species} using ${feature} at ${location.x},${location.y},${location.z}`);
    else bvLog(`[BV-Core] Vanilla tree feature did not place: ${feature} at ${location.x},${location.y},${location.z}`);
  } catch (error) {
    bvLog(`[BV-Core] Vanilla tree feature failed (${feature || species}): ${error}`);
  } finally {
    try { entity.remove(); } catch {}
  }
}

world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  if (!entity || !entity.typeId.startsWith("blemmverse:treegen_")) return;
  bvLog(`[BV-Core] Tree generator entity detected: ${entity.typeId}`);
  system.run(() => growTreeFromGenerator(entity));
});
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
function queueNearbyChunks(player, slot, radius = 1) {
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
function* generateNetherChunk(slot, cx, cz) {
  ACTIVE_SEED = Number(world.getDynamicProperty(property(slot, "seed"))) || 0;
  const dimension = getDimension(slot);
  const minX = cx * 16, minZ = cz * 16;
  const probe = dimension.getBlock({x:minX+8,y:80,z:minZ+8});
  if (!probe) return false;
  // Nether has its own lava sea, netherrack terrain, soul-sand valleys and basalt formations.
  dimension.fillBlocks({x:minX,y:BUILD_MIN_Y,z:minZ},{x:minX+15,y:31,z:minZ+15},"minecraft:netherrack");
  dimension.fillBlocks({x:minX,y:BUILD_MIN_Y,z:minZ},{x:minX+15,y:BUILD_MIN_Y,z:minZ+15},"minecraft:bedrock");
  dimension.fillBlocks({x:minX,y:32,z:minZ},{x:minX+15,y:32,z:minZ+15},"minecraft:lava");
  for(let x=minX;x<minX+16;x++){
    for(let z=minZ;z<minZ+16;z++){
      const hills=smoothNoise(x,z,78,2101);
      const detail=smoothNoise(x,z,25,2102);
      const valley=smoothNoise(x,z,150,2103);
      const ceiling=112+Math.floor(smoothNoise(x,z,90,2104)*14);
      const floor=40+Math.floor(hills*27+detail*8);
      const valleyFloor=valley>0.64;
      for(let y=33;y<=floor;y++){
        const b=dimension.getBlock({x,y,z});
        if(b) b.setType(valleyFloor && y<floor-2 ? "minecraft:soul_sand" : "minecraft:netherrack");
      }
      if(hills>0.72 && detail>0.66){
        for(let y=floor+1;y<floor+5;y++){
          const b=dimension.getBlock({x,y,z}); if(b)b.setType("minecraft:basalt");
        }
      }
      for(let y=ceiling;y<=126;y++){
        const b=dimension.getBlock({x,y,z}); if(b)b.setType("minecraft:netherrack");
      }
      if(valleyFloor && floor>48 && hash2(x,z,2105)>0.94){
        const b=dimension.getBlock({x,y:floor+1,z}); if(b)b.setType("minecraft:glowstone");
      } else if(hash2(x,z,2106)>0.985){
        const b=dimension.getBlock({x,y:floor+1,z}); if(b)b.setType("minecraft:crimson_roots");
      }
      yield;
    }
  }
  return true;
}

function* generateEndChunk(slot, cx, cz) {
  ACTIVE_SEED = Number(world.getDynamicProperty(property(slot, "seed"))) || 0;
  const dimension = getDimension(slot);
  const minX = cx * 16, minZ = cz * 16;
  const probe = dimension.getBlock({x:minX+8,y:80,z:minZ+8});
  if (!probe) return false;
  // The End is mostly void, with isolated end-stone islands and occasional chorus growth.
  for(let x=minX;x<minX+16;x++){
    for(let z=minZ;z<minZ+16;z++){
      const island=smoothNoise(x,z,115,3101);
      const islandDetail=smoothNoise(x,z,38,3102);
      const centerBias=smoothNoise(x,z,360,3103);
      if(island*0.72+islandDetail*0.28 > 0.51 && centerBias > 0.27){
        const thickness=7+Math.floor(islandDetail*9);
        const top=62+Math.floor(island*12);
        for(let y=BUILD_MIN_Y;y<top-thickness;y++){
          const b=dimension.getBlock({x,y,z}); if(b)b.setType("minecraft:end_stone");
        }
        for(let y=top-thickness;y<=top;y++){
          const b=dimension.getBlock({x,y,z}); if(b)b.setType("minecraft:end_stone");
        }
        if(hash2(x,z,3104)>0.994){
          const base=dimension.getBlock({x,y:top+1,z});
          if(base && base.typeId==="minecraft:air"){
            const height=3+Math.floor(hash2(x,z,3105)*5);
            for(let dy=0;dy<height;dy++){
              const stem=dimension.getBlock({x,y:top+1+dy,z}); if(stem)stem.setType("minecraft:chorus_plant");
            }
            const flower=dimension.getBlock({x,y:top+height,z}); if(flower)flower.setType("minecraft:chorus_flower");
          }
        }
      }
      yield;
    }
  }
  return true;
}

function* generateVoidChunk(slot, cx, cz) {
  const dimension = getDimension(slot);
  const spawn = getSavedSpawn(slot) || { x: 8.5, y: 64, z: 8.5 };
  const centerX = Math.floor(spawn.x);
  const centerZ = Math.floor(spawn.z);
  // A compact 9x9 stone landing pad is generated only in the chunk containing
  // the configured spawn. All surrounding chunks remain completely empty.
  if (Math.floor(centerX / 16) !== cx || Math.floor(centerZ / 16) !== cz) return true;
  const y = 63;
  for (let x = centerX - 4; x <= centerX + 4; x++) {
    for (let z = centerZ - 4; z <= centerZ + 4; z++) {
      const block = dimension.getBlock({ x, y, z });
      if (block) block.setType("minecraft:stone");
    }
    yield;
  }
  return true;
}

function* generateSurfaceChunk(slot, cx, cz) {
  ACTIVE_SEED = Number(world.getDynamicProperty(property(slot, "seed"))) || 0;
  const dimensionType = getConfig(slot).type;
  if (dimensionType === "void") return yield* generateVoidChunk(slot, cx, cz);
  if (dimensionType === "nether") return yield* generateNetherChunk(slot, cx, cz);
  if (dimensionType === "end") return yield* generateEndChunk(slot, cx, cz);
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
      const overworld = config.type === "overworld" || config.type === "lifesteal";
      const ocean = overworld && h < 62;
      // Deterministic inland ponds and rare lava pools, spaced on broad noise fields.
      const pond = false; // Avoid disconnected per-column water sources that flow across terrain.
      const lavaPool = overworld && !ocean && !pond && h < 105 && smoothNoise(x, z, 47, 921) > 0.91 && hash2(Math.floor(x/4),Math.floor(z/4),922) > 0.965;
      const waterPool = pond;
      const topY = ocean ? 62 : waterPool ? h + 1 : h;

      // Keep the lower dimension void until a player opens a mining face.
      // The bedrock safety floor is cheap to place once for this chunk.
      if (x === minX && z === minZ) {
        dimension.fillBlocks(
          new BlockVolume(
            { x: minX, y: BUILD_MIN_Y, z: minZ },
            { x: minX + 15, y: BUILD_MIN_Y, z: minZ + 15 }
          ),
          "minecraft:bedrock"
        );
      }
      // Fill only the variable upper terrain per column.
      for (let y = 40; y < h - 3; y++) {
        const block = dimension.getBlock({ x, y, z });
        if (!block) return false;
        block.setType("minecraft:stone");
      }
      yield;
      for (let y = Math.max(40, h - 3); y <= topY; y++) {
        const block = dimension.getBlock({ x, y, z });
        if (!block) return false;
        if (waterPool && y >= h - 1) block.setType("minecraft:water");
        else if (y > h) block.setType(ocean || waterPool ? "minecraft:water" : "minecraft:air");
        else if (y === h) block.setType(lavaPool ? "minecraft:magma" : surface.top);
        else if (y >= h - 3) block.setType(surface.soil);
        else if (y === h - 4) {
          block.setType(hash2(x, z, 4403) > 0.48 ? "minecraft:stone" : surface.soil);
        } else if (y === h - 5) {
          block.setType(hash2(x, z, 4404) > 0.24 ? "minecraft:stone" : "minecraft:coarse_dirt");
        } else block.setType("minecraft:stone");
      }
      if (lavaPool) {
        const lava = dimension.getBlock({x,y:h+1,z});
        if (lava) lava.setType("minecraft:lava");
      }
      for (let y = topY + 1; y <= topY + 3; y++) {
        const block = dimension.getBlock({ x, y, z });
        if (block) block.setType("minecraft:air");
      }

      // Underwater materials form broad, contiguous seabed patches, not a per-block mix.
      if (ocean) {
        const seabed = dimension.getBlock({x,y:h,z});
        const patchNoise = smoothNoise(x, z, 28, 1201);
        const fineNoise = smoothNoise(x, z, 9, 1203);
        const seabedType = patchNoise < 0.31 ? "minecraft:gravel"
          : patchNoise > 0.69 ? "minecraft:dirt" : "minecraft:sand";
        if (seabed) {
          seabed.setType(seabedType);
          // Two-block transition edges keep patches organic rather than checkerboarded.
          if (fineNoise > 0.78 && patchNoise > 0.27 && patchNoise < 0.35) seabed.setType("minecraft:gravel");
          if (fineNoise < 0.22 && patchNoise > 0.65 && patchNoise < 0.73) seabed.setType("minecraft:sand");
        }

        // Seaweed grows in clustered ocean-floor meadows, with sparse kelp forests deeper down.
        const seaweedPatch = smoothNoise(x, z, 34, 1205);
        const seaweedDetail = hash2(Math.floor(x / 2), Math.floor(z / 2), 1206);
        if (h < 60 && seaweedPatch > 0.54 && seaweedDetail > 0.30) {
          const plant = dimension.getBlock({x,y:h+1,z});
          if (plant && plant.typeId === "minecraft:water") plant.setType("minecraft:seagrass");
        } else if (h < 57 && seaweedPatch > 0.72 && seaweedDetail > 0.64) {
          const kelpHeight = 2 + Math.floor(hash2(x,z,1202)*5);
          for(let dy=1;dy<=kelpHeight && h+dy<62;dy++){
            const kelp=dimension.getBlock({x,y:h+dy,z});
            if(kelp && kelp.typeId === "minecraft:water") kelp.setType("minecraft:kelp");
          }
        }
      }

      if (overworld && !ocean && !waterPool && !lavaPool && biome !== "ocean") {
        const roll = hash2(x, z, 991);
        if (biome.includes("snow") && h < 110) {
          const snow = dimension.getBlock({ x, y: h + 1, z });
          if (snow) snow.setType("minecraft:snow_layer");
        }
        // One deterministic tree candidate per 8x8 grid cell; candidate trunks are at least 5 blocks apart.
        const cellX = Math.floor(x / 8), cellZ = Math.floor(z / 8);
        const candidateX = cellX * 8 + 2 + Math.floor(hash2(cellX, cellZ, 992) * 4);
        const candidateZ = cellZ * 8 + 2 + Math.floor(hash2(cellX, cellZ, 993) * 4);
        if (x === candidateX && z === candidateZ) trees.push({ x, y: h + 1, z, biome, seed: 991 });
        if ((biome === "plains" || biome === "sunflower_plains" || biome === "flower_forest") && roll < 0.045) {
          const flower = dimension.getBlock({ x, y: h + 1, z });
          if (flower) flower.setType(roll < 0.015 ? "minecraft:poppy" : "minecraft:dandelion");
        } else if (roll < 0.07 && !biome.includes("desert") && !biome.includes("badlands")) {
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

// Underground is intentionally left empty until a player opens a mining face.
// When a block is broken, a compact 10x10x10 frontier is generated around that
// opening. Only air is filled, so player builds and already-generated terrain survive.
const FRONTIER_QUEUE = [];
const FRONTIER_PENDING = new Set();
const MINED_AIR = new Set();
const MINED_AIR_ORDER = [];
let frontierWorkerRunning = false;

function frontierKey(dimensionId, x, y, z) {
  return `${dimensionId}:${x}:${y}:${z}`;
}

function queueMiningFrontier(player, brokenBlock) {
  const dimensionId = player.dimension.id;
  const slot = CUSTOM_DIMENSION_IDS.indexOf(dimensionId) + 1;
  if (slot < 1 || getConfig(slot).type === "nether" || getConfig(slot).type === "end") return;
  const p = brokenBlock.location;
  const cx = Math.floor(p.x), cy = Math.floor(p.y), cz = Math.floor(p.z);
  const key = frontierKey(dimensionId, cx, cy, cz);

  // Remember every player-mined air block so later frontier passes never
  // refill an existing tunnel or shaft.
  if (!MINED_AIR.has(key)) {
    MINED_AIR.add(key);
    MINED_AIR_ORDER.push(key);
    if (MINED_AIR_ORDER.length > 30000) {
      const expired = MINED_AIR_ORDER.shift();
      MINED_AIR.delete(expired);
    }
  }

  if (FRONTIER_PENDING.has(key)) return;
  FRONTIER_PENDING.add(key);
  const playerLocation = { x: player.location.x, y: player.location.y, z: player.location.z };
  FRONTIER_QUEUE.push({ slot, x: cx, y: cy, z: cz, key, playerLocation });
  startFrontierWorker();
}

function* generateMiningFrontier(task) {
  const dimension = getDimension(task.slot);
  ACTIVE_SEED = Number(world.getDynamicProperty(property(task.slot, "seed"))) || 0;
  // Ten by ten columns, with a ten-block vertical window around the fresh air face.
  // The broken block itself is left empty; all work happens around it.
  const minX = task.x - 5, maxX = task.x + 4;
  const minZ = task.z - 5, maxZ = task.z + 4;
  const minY = Math.max(BUILD_MIN_Y + 1, task.y - 5);
  const maxY = Math.min(BUILD_MAX_Y - 1, task.y + 4);

  for (let x = minX; x <= maxX; x++) {
    for (let z = minZ; z <= maxZ; z++) {
      const surfaceY = terrainHeight(x, z, getConfig(task.slot).type);
      for (let y = minY; y <= Math.min(maxY, surfaceY - 4); y++) {
        if (x === task.x && y === task.y && z === task.z) continue;

        // Never refill a block a player has mined, even if a later frontier
        // overlaps the same tunnel.
        const minedKey = frontierKey(dimension.id, x, y, z);
        if (MINED_AIR.has(minedKey)) continue;

        // Keep the player's current vertical escape/mining shaft open all the
        // way toward the surface, plus the two blocks occupied by their body.
        const playerX = Math.floor(task.playerLocation.x);
        const playerY = Math.floor(task.playerLocation.y);
        const playerZ = Math.floor(task.playerLocation.z);
        if (x === playerX && z === playerZ && y >= playerY && y <= surfaceY) continue;
        if (Math.abs(x - playerX) <= 1 && Math.abs(z - playerZ) <= 1 &&
            (y === playerY || y === playerY + 1)) continue;

        let block;
        try { block = dimension.getBlock({ x, y, z }); } catch { return false; }
        if (!block || block.typeId !== "minecraft:air") continue;

        // Deterministic cave pockets stay open; all other exposed void becomes
        // the correct depth material, with ore rolls only in solid candidates.
        const caveNoise = smoothNoise(x + y * 2, z - y, 17, 707);
        const caveDetail = smoothNoise(x - y, z + y * 3, 9, 709);
        if (y > BUILD_MIN_Y + 8 && y < surfaceY - 8 && caveNoise > 0.82 && caveDetail > 0.68) continue;

        // Blend stone into deepslate across a broad depth band, then
        // introduce an uneven bedrock layer near the bottom of the world.
        let type = "minecraft:stone";
        if (y <= -16 || (y <= 0 && hash2(x, z, 4401 + y) < (0.25 + (Math.abs(y) / 16) * 0.75))) {
          type = "minecraft:deepslate";
        }
        if (y === -62 && hash2(x, z, 4402) > 0.78) type = "minecraft:bedrock";
        if (y === -61 && hash2(x, z, 4403) > 0.94) type = "minecraft:bedrock";
        const ore = oreAt(x, y, z);
        if (ore && type !== "minecraft:bedrock") type = ore;
        block.setType(type);
      }
      // Yield once per column: keep the server responsive while filling 100 columns.
      yield;
    }
  }
  return true;
}

function startFrontierWorker() {
  if (frontierWorkerRunning || !FRONTIER_QUEUE.length) return;
  frontierWorkerRunning = true;
  system.runJob((function* () {
    try {
      while (FRONTIER_QUEUE.length) {
        const task = FRONTIER_QUEUE.shift();
        try {
          const done = yield* generateMiningFrontier(task);
          if (!done) bvLog(`[BV-Core] Mining frontier could not access loaded blocks at ${task.x},${task.y},${task.z}; it will retry on the next break.`);
        } catch (error) {
          bvLog(`[BV-Core] Mining frontier generation failed: ${error}`);
        } finally {
          FRONTIER_PENDING.delete(task.key);
        }
        yield;
      }
    } finally {
      frontierWorkerRunning = false;
      if (FRONTIER_QUEUE.length) startFrontierWorker();
    }
  })());
}

world.afterEvents.playerBreakBlock.subscribe((event) => {
  try {
    const player = event.player;
    if (!player || !CUSTOM_DIMENSION_IDS.includes(player.dimension.id)) return;
    queueMiningFrontier(player, event.block);
  } catch (error) {
    bvLog(`[BV-Core] Could not queue mining frontier: ${error}`);
  }
});

function* generateUndergroundChunk(slot, cx, cz) {
  // Deferred by design: underground terrain is generated only as mining exposes it.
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
              bvLog(`[BV-Core] Surface chunk not loaded yet; it will be retried: ${surfaceTask.key}`);
            }
          } catch (e) {
            bvLog(`[BV-Core] Surface generation failed (${surfaceTask.key}): ${e}`);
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
          bvLog(`[BV-Core] Underground generation failed (${undergroundTask.key}): ${e}`);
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
  if (!isAdmin(player)) return tell(player, "A player with the bv.admin tag must start world generation.");
  if (BUILDING.has(slot)) return tell(player, "This dimension is already being generated. Please wait.");

  const dimension = getDimension(slot);
  const saved = getSavedSpawn(slot);
  const spawnX = saved ? saved.x : 8.5;
  const spawnZ = saved ? saved.z : 8.5;
  const centerCX = Math.floor(spawnX / 16);
  const centerCZ = Math.floor(spawnZ / 16);
  const radius = 3; // 7x7 chunks = 112x112 blocks, approximately 100x100.
  const tasks = [];
  for (let ring = 0; ring <= radius; ring++) {
    for (let dx = -ring; dx <= ring; dx++) {
      for (let dz = -ring; dz <= ring; dz++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
        tasks.push({ cx: centerCX + dx, cz: centerCZ + dz });
      }
    }
  }

  BUILDING.add(slot);
  const seed = Number(world.getDynamicProperty(property(slot, "seed"))) || 0;
  setConfig(slot, "seedLocked", true);
  ACTIVE_SEED = seed;
  tell(player, `Preparing ${config.name} (seed ${seed}). Moving the bv.admin player into the dimension before loading chunks...`);

  system.runJob((function* () {
    let completed = 0;
    const total = tasks.length;
    try {
      // First transition the admin into the destination dimension exactly once.
      // Do not query or edit destination blocks until the player's dimension changes.
      player.teleport({ x: spawnX, y: 180, z: spawnZ }, { dimension });
      let entered = false;
      for (let wait = 0; wait < 200; wait++) {
        try {
          if (player.dimension.id === CUSTOM_DIMENSION_IDS[slot - 1]) { entered = true; break; }
        } catch {}
        yield;
      }
      if (!entered) throw new Error("The bv.admin player did not finish entering the destination dimension.");

      for (const task of tasks) {
        const key = chunkKey(slot, task.cx, task.cz);
        if (GENERATED.has(key) || world.getDynamicProperty(property(slot, `surface:${task.cx}:${task.cz}`)) === true) {
          GENERATED.add(key);
          completed++;
          continue;
        }

        // Bedrock only exposes blocks in loaded chunks. Move the tagged admin into
        // each target chunk so the server loads it before attempting any block edits.
        const targetX = task.cx * 16 + 8.5;
        const targetZ = task.cz * 16 + 8.5;
        player.teleport({ x: targetX, y: 180, z: targetZ }, { dimension });

        let probe;
        for (let wait = 0; wait < 200; wait++) {
          try {
            // Require the player to finish the teleport and use a block at the
            // player's actual Y coordinate as the loaded-chunk probe.
            if (player.dimension.id === CUSTOM_DIMENSION_IDS[slot - 1] &&
                Math.floor(player.location.x / 16) === task.cx &&
                Math.floor(player.location.z / 16) === task.cz) {
              probe = dimension.getBlock({ x: Math.floor(player.location.x), y: Math.floor(player.location.y), z: Math.floor(player.location.z) });
            }
          } catch {}
          if (probe) break;
          yield;
        }
        if (!probe) throw new Error(`Admin player could not load chunk ${task.cx},${task.cz}.`);

        ACTIVE_SEED = seed;
        const done = yield* generateSurfaceChunk(slot, task.cx, task.cz);
        if (!done) throw new Error(`Chunk ${task.cx},${task.cz} became unavailable while generating.`);
        GENERATED.add(key);
        setConfig(slot, `surface:${task.cx}:${task.cz}`, true);
        completed++;

        // Progress updates are tied to successfully completed chunks, not queued work.
        try {
          player.onScreenDisplay.setActionBar(`§eGenerating ${config.name} §f- §a${Math.floor(completed / total * 100)}% §7(${completed}/${total})`);
        } catch {}
        yield;
      }

      // Bring the admin back to the center only after every initial chunk exists.
      player.teleport({ x: spawnX, y: 180, z: spawnZ }, { dimension });
      let centerReady = false;
      for (let wait = 0; wait < 200; wait++) {
        try {
          if (player.dimension.id === CUSTOM_DIMENSION_IDS[slot - 1] &&
              Math.floor(player.location.x / 16) === centerCX &&
              Math.floor(player.location.z / 16) === centerCZ) {
            const probe = dimension.getBlock({ x: Math.floor(player.location.x), y: Math.floor(player.location.y), z: Math.floor(player.location.z) });
            if (probe) { centerReady = true; break; }
          }
        } catch {}
        yield;
      }
      if (!centerReady) throw new Error("The spawn chunk was not loaded after generation.");

      ACTIVE_SEED = seed;
      const surfaceY = findSurfaceY(dimension, spawnX, spawnZ, config.type);
      const landing = { x: spawnX, y: surfaceY, z: spawnZ };
      player.teleport(landing, { dimension });
      if (!saved) saveSpawn(slot, landing);
      try { player.onScreenDisplay.setActionBar("§aStarting area ready!"); } catch {}
      tell(player, `Starting area ready! ${config.name} is open. New chunks generate as you explore.`);
      PLAYER_CHUNKS.set(player.id, `${slot}:${Math.floor(landing.x / 16)}:${Math.floor(landing.z / 16)}`);
      queueNearbyChunks(player, slot, 1);
      startChunkWorker();
    } catch (e) {
      tell(player, `World preparation failed: ${e}. The admin player was used as the chunk loader; check the Content Log for the generation error.`);
      bvLog(`[BV-Core] Admin-assisted world generation failed for slot ${slot}: ${e}`);
    } finally {
      BUILDING.delete(slot);
    }
  })());
}
system.runInterval(() => {
  for (const player of world.getPlayers()) {
    const match = CUSTOM_DIMENSION_IDS.indexOf(player.dimension.id);
    if (match < 0) {
      PLAYER_CHUNKS.delete(player.id);
      continue;
    }
    const slot = match + 1;
    const config = getConfig(slot);
    if (!config.created || !config.enabled || BUILDING.has(slot)) continue;
    const cx = Math.floor(player.location.x / 16);
    const cz = Math.floor(player.location.z / 16);
    const positionKey = `${slot}:${cx}:${cz}`;
    if (PLAYER_CHUNKS.get(player.id) !== positionKey) {
      PLAYER_CHUNKS.set(player.id, positionKey);
      // Only enqueue the next 3x3 ring when the player crosses into a new chunk.
      queueNearbyChunks(player, slot, 1);
    }
  }
  startChunkWorker();
}, 20);

function handle(player, action, args = []) {
  if (action === "help") {
    tell(player, "Commands: /bv:create <type> <name>, /bv:list, /bv:info <slot>, /bv:tp <slot>, /bv:setspawn <slot>, /bv:spawn <slot>, /bv:logs, /bv:return");
    tell(player, "Types: overworld, void, lifesteal, oneblock. Admin tag: bv.admin. Five custom slots maximum.");
    return;
  }
  if (action === "logs") {
    if (!BV_LOGS.length) return tell(player, "No BV-Core diagnostic logs have been captured yet.");
    tell(player, "Recent BV-Core diagnostics:");
    for (const line of BV_LOGS) tell(player, line.slice(0, 240));
    tell(player, "End of BV-Core logs. This does not include Minecraft engine Content Log messages.");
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
    if (!TYPES.includes(type) || !name) return tell(player, "Usage: /bv:create <overworld|void|lifesteal|oneblock> <dimension name>");
    if (type === "lifesteal" && world.getDynamicProperty("bv_lifesteal:installed") !== true) {
      return tell(player, "BlemmVerse - Lifesteal is not installed or enabled. Install its separate add-on first.");
    }
    if (type === "oneblock" && world.getDynamicProperty("bv_oneblock:installed") !== true) {
      return tell(player, "BlemmVerse - OneBlock is not installed or enabled. Install its separate add-on first.");
    }
    if (name.length > 32) return tell(player, "Names must be 32 characters or fewer.");
    const slot = findFreeSlot();
    if (!slot) return tell(player, "All five dimension slots are occupied.");
    setConfig(slot, "created", true);
    setConfig(slot, "name", name);
    setConfig(slot, "type", type);
    setConfig(slot, "enabled", true);
    setConfig(slot, "seed", Math.floor(Math.random() * 2147483646) + 1);
    tell(player, `Created "${name}" in slot ${slot}. Set a seed with /bv:seed ${slot} <seed> (optional), then run /bv:tp ${slot}.`);
    return;
  }
  const slot = parseSlot(args[0]);
  if (action === "return") {
    try {
      const overworld = world.getDimension("minecraft:overworld");
      const raw = player.getDynamicProperty("bvp:return_location");
      let destination;
      if (typeof raw === "string") {
        try {
          const saved = JSON.parse(raw);
          if (saved.dimension === "minecraft:overworld" && [saved.x, saved.y, saved.z].every(Number.isFinite)) destination = { x: saved.x, y: saved.y, z: saved.z };
        } catch {}
      }
      if (!destination) {
        const spawn = world.getDefaultSpawnLocation();
        const surfaceY = findSurfaceY(overworld, Math.floor(spawn.x), Math.floor(spawn.z), "overworld");
        destination = { x: spawn.x + 0.5, y: surfaceY + 1, z: spawn.z + 0.5 };
      }
      player.teleport(destination, { dimension: overworld });
      tell(player, "Returned to your last saved vanilla Overworld location.");
    } catch (e) {
      tell(player, "Could not return to the vanilla Overworld.");
      bvLog(`[BV-Core] Return command failed: ${e}`);
    }
    return;
  }
  if (action === "info") {
    if (!slot) return tell(player, "Usage: /bv:info <1-5>");
    const c = getConfig(slot);
    const seed = Number(world.getDynamicProperty(property(slot, "seed"))) || 0;
    return tell(player, `${c.name} | ${c.type} | ${c.enabled ? "Enabled" : "Disabled"} | Seed: ${seed} | Spawn: ${getSavedSpawn(slot) ? "saved" : "auto"}`);
  }
  if (action === "seed") {
    if (!isAdmin(player)) return tell(player, "Admin permission required (tag bv.admin).");
    const seedSlot = parseSlot(args[0]);
    const seed = Number(args[1]);
    if (!seedSlot || !Number.isSafeInteger(seed)) return tell(player, "Usage: /bv:seed <slot> <integer seed>");
    if (!getConfig(seedSlot).created) return tell(player, "Create that dimension slot first.");
    if (world.getDynamicProperty(property(seedSlot, "seedLocked")) === true || world.getDynamicProperty(property(seedSlot, "spawn")) !== undefined) {
      return tell(player, "This dimension has already started generating. Its seed is locked.");
    }
    setConfig(seedSlot, "seed", seed);
    return tell(player, `Saved seed ${seed} for slot ${seedSlot}. It will be used when the world generates.`);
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
      catch (e) { tell(player, "BV-Core command failed."); bvLog(`[BV-Core] ${name}: ${e}`); }
    });
    return { status: CustomCommandStatus.Success, message: "BV-Core command received." };
  });
}
system.beforeEvents.startup.subscribe((event) => {
  const registry = event.customCommandRegistry;
  registry.registerEnum("bv:dimension_type", TYPES);
  register(registry, "help", "Show BV-Core help", [], "help");
  register(registry, "list", "List all five dimension slots", [], "list");
  register(registry, "logs", "Print recent BV-Core diagnostics in chat", [], "logs");
  register(registry, "info", "Show a dimension slot", [{ type: CustomCommandParamType.Integer, name: "slot" }], "info");
  register(registry, "tp", "Generate and travel to a dimension slot", [{ type: CustomCommandParamType.Integer, name: "slot" }], "tp");
  register(registry, "seed", "Set the seed for an ungenerated dimension", [
    { type: CustomCommandParamType.Integer, name: "slot" },
    { type: CustomCommandParamType.String, name: "seed" }
  ], "seed");
  register(registry, "create", "Create a dimension slot", [
    { type: CustomCommandParamType.Enum, name: "bv:dimension_type" },
    { type: CustomCommandParamType.String, name: "dimension_name" }
  ], "create");
  register(registry, "setspawn", "Save this slot's spawn", [{ type: CustomCommandParamType.Integer, name: "slot" }], "setspawn");
  register(registry, "spawn", "Generate and travel to a slot spawn", [{ type: CustomCommandParamType.Integer, name: "slot" }], "spawn");
  register(registry, "return", "Return to the Overworld", [], "return");
  bvLog("[BV-Core] Terrain generator and commands registered.");
});
