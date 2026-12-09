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
const BUILD_RADIUS = 64;
const BUILD_MIN_Y = -64;
const BUILDING = new Set();

function property(slot, key) { return `${PROPERTY_PREFIX}${slot}:${key}`; }
function tell(player, message) { player.sendMessage(`${PREFIX}${message}`); }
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
  const rolling = Math.sin(x * 0.105) * 4 + Math.cos(z * 0.09) * 3 + Math.sin((x + z) * 0.045) * 5;
  if (type === "nether") return Math.max(42, Math.min(95, Math.floor(68 + rolling)));
  if (type === "end") return Math.max(48, Math.min(88, Math.floor(66 + rolling * 0.65)));
  return Math.max(55, Math.min(100, Math.floor(68 + rolling)));
}
function blockFor(type) {
  if (type === "nether") return { base: "minecraft:netherrack", top: "minecraft:netherrack", under: "minecraft:netherrack" };
  if (type === "end") return { base: "minecraft:end_stone", top: "minecraft:end_stone", under: "minecraft:end_stone" };
  return { base: "minecraft:stone", top: "minecraft:grass_block", under: "minecraft:dirt" };
}
function* buildTerrain(dimension, type, centerX, centerZ) {
  const blocks = blockFor(type);
  const radius = BUILD_RADIUS;
  for (let x = centerX - radius; x <= centerX + radius; x++) {
    for (let z = centerZ - radius; z <= centerZ + radius; z++) {
      const h = terrainHeight(x - centerX, z - centerZ, type);
      // A compact solid terrain shell with a bedrock floor, avoiding an enormous fill operation.
      const floor = dimension.getBlock({ x, y: BUILD_MIN_Y, z });
      if (floor) floor.setType("minecraft:bedrock");
      for (let y = h - 4; y < h; y++) {
        const block = dimension.getBlock({ x, y, z });
        if (!block) continue;
        if (y === h - 1) block.setType(blocks.top);
        else if (y >= h - 3 && type === "overworld") block.setType(blocks.under);
        else block.setType(blocks.base);
      }
      yield;
    }
  }
}
function buildAndEnter(player, slot) {
  const config = getConfig(slot);
  if (!config.created) return tell(player, "That slot has not been created yet.");
  if (!config.enabled) return tell(player, "That slot is disabled.");
  if (BUILDING.has(slot)) return tell(player, "This dimension is already being generated. Please wait.");
  const dimension = getDimension(slot);
  const saved = getSavedSpawn(slot);
  const centerX = saved ? Math.floor(saved.x) : 0;
  const centerZ = saved ? Math.floor(saved.z) : 0;
  const centerY = saved ? Math.floor(saved.y) : terrainHeight(0, 0, config.type) + 1;
  BUILDING.add(slot);
  tell(player, `Generating ${config.name} around its spawn (129 × 129 blocks). This can take a little while...`);
  system.runJob((function* () {
    try {
      // Build the world before teleporting so the player never drops through the void.
      yield* buildTerrain(dimension, config.type, centerX, centerZ);
      const landing = { x: centerX + 0.5, y: centerY, z: centerZ + 0.5 };
      if (config.type === "oneblock") {
        for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) {
          const b = dimension.getBlock({ x: centerX + x, y: centerY - 1, z: centerZ + z });
          if (b) b.setType("minecraft:stone");
        }
      }
      player.teleport(landing, { dimension });
      if (!saved) saveSpawn(slot, landing);
      tell(player, `World generated! Welcome to ${config.name} (${config.type}).`);
    } catch (e) {
      tell(player, "World generation failed. Check the content log for details.");
      console.warn(`[BV-Core] Generation error for slot ${slot}: ${e}`);
    } finally {
      BUILDING.delete(slot);
    }
  })());
}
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
