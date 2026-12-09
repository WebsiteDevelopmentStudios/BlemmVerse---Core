import {
  world,
  system,
  CustomCommandParamType,
  CustomCommandStatus,
  CommandPermissionLevel
} from "@minecraft/server";

const PREFIX = "§8[§bBV-Core§8] §r";
const MAX_DIMENSIONS = 5;
const CUSTOM_DIMENSION_IDS = Array.from(
  { length: MAX_DIMENSIONS },
  (_, index) => `blemmverse:dimension_${index + 1}`
);
const TYPES = ["overworld", "nether", "end", "oneblock", "lifesteal"];
const TYPE_DIMENSIONS = {
  overworld: "minecraft:overworld",
  nether: "minecraft:nether",
  end: "minecraft:the_end",
  oneblock: "minecraft:overworld",
  lifesteal: "minecraft:overworld"
};
const PROPERTY_PREFIX = "bvcore:";
const DEFAULTS = { enabled: true, name: (slot) => `Dimension ${slot}`, type: "overworld" };

function property(slot, key) { return `${PROPERTY_PREFIX}${slot}:${key}`; }
function tell(player, message) { player.sendMessage(`${PREFIX}${message}`); }
function isAdmin(player) { return player.hasTag("bv.admin"); }
function getConfig(slot) {
  const enabled = world.getDynamicProperty(property(slot, "enabled"));
  const name = world.getDynamicProperty(property(slot, "name"));
  const type = world.getDynamicProperty(property(slot, "type"));
  const created = world.getDynamicProperty(property(slot, "created")) === true ||
    (typeof name === "string" && name.length > 0);
  return {
    created,
    enabled: typeof enabled === "boolean" ? enabled : DEFAULTS.enabled,
    name: typeof name === "string" && name.length ? name : DEFAULTS.name(slot),
    type: TYPES.includes(type) ? type : DEFAULTS.type
  };
}
function setConfig(slot, key, value) { world.setDynamicProperty(property(slot, key), value); }
function parseSlot(value) {
  const slot = Number(value);
  return Number.isInteger(slot) && slot >= 1 && slot <= MAX_DIMENSIONS ? slot : undefined;
}
function findFreeSlot() {
  for (let slot = 1; slot <= MAX_DIMENSIONS; slot++) {
    if (!getConfig(slot).created) return slot;
  }
  return undefined;
}
function getSavedSpawn(slot) {
  const raw = world.getDynamicProperty(property(slot, "spawn"));
  if (typeof raw !== "string") return undefined;
  try {
    const p = JSON.parse(raw);
    return [p.x, p.y, p.z].every(Number.isFinite) ? p : undefined;
  } catch { return undefined; }
}
function setSavedSpawn(slot, location) {
  setConfig(slot, "spawn", JSON.stringify({
    x: Math.floor(location.x) + 0.5,
    y: Math.floor(location.y),
    z: Math.floor(location.z) + 0.5
  }));
}
function targetDimension(slot) {
  const type = getConfig(slot).type;
  return world.getDimension(TYPE_DIMENSIONS[type]);
}
function defaultLocation(type) {
  if (type === "nether") return { x: 0.5, y: 80, z: 0.5 };
  if (type === "end") return { x: 0.5, y: 80, z: 0.5 };
  return world.getDefaultSpawnLocation();
}
function saveOverworldReturn(player) {
  if (player.dimension.id !== "minecraft:overworld") return;
  const p = player.location;
  player.setDynamicProperty("bvcore:return", JSON.stringify({ x: p.x, y: p.y, z: p.z }));
}
function getOverworldReturn(player) {
  const raw = player.getDynamicProperty("bvcore:return");
  if (typeof raw === "string") {
    try {
      const p = JSON.parse(raw);
      if ([p.x, p.y, p.z].every(Number.isFinite)) return p;
    } catch {}
  }
  return world.getDefaultSpawnLocation();
}
function ensureLandingPlatform(dimension, location) {
  const x = Math.floor(location.x), y = Math.floor(location.y), z = Math.floor(location.z);
  const floorY = y - 1;
  if (floorY < -64 || y > 319) throw new Error("Spawn outside custom dimension bounds.");
  dimension.runCommand(`fill ${x-4} ${floorY} ${z-4} ${x+4} ${floorY} ${z+4} minecraft:stone_bricks`);
  dimension.runCommand(`fill ${x-4} ${floorY+1} ${z-4} ${x+4} ${floorY+2} ${z-4} minecraft:glass`);
  dimension.runCommand(`fill ${x-4} ${floorY+1} ${z+4} ${x+4} ${floorY+2} ${z+4} minecraft:glass`);
  dimension.runCommand(`fill ${x-4} ${floorY+1} ${z-4} ${x-4} ${floorY+2} ${z+4} minecraft:glass`);
  dimension.runCommand(`fill ${x+4} ${floorY+1} ${z-4} ${x+4} ${floorY+2} ${z+4} minecraft:glass`);
}

function handle(player, action, args = []) {
  if (action === "help") {
    tell(player, "Commands: /bv:create <type> <dimension name>, /bv:list, /bv:info <slot>, /bv:tp <slot>, /bv:setspawn <slot>, /bv:spawn <slot>, /bv:return");
    tell(player, "Types: overworld, nether, end, oneblock, lifesteal. Slots are assigned automatically. Admin tag: bv.admin");
    return;
  }
  if (action === "list" || action === "status") {
    tell(player, "Dimension slots (maximum 5):");
    for (let slot=1; slot<=MAX_DIMENSIONS; slot++) {
      const c=getConfig(slot);
      if (c.created) tell(player, `${slot}. ${c.name} [${c.type}] - ${c.enabled ? "Enabled" : "Disabled"}`);
    }
    return;
  }
  if (action === "return") {
    if (player.dimension.id === "minecraft:overworld") return tell(player, "You are already in the Overworld.");
    try {
      player.teleport(getOverworldReturn(player), { dimension: world.getDimension("minecraft:overworld") });
      tell(player, "Returned to your saved Overworld location.");
    } catch (e) { tell(player, "Could not return to the Overworld."); console.warn(`[BV-Core] Return error: ${e}`); }
    return;
  }
  const slot=parseSlot(args[0]);
  if (action === "create") {
    if (!isAdmin(player)) return tell(player, "Admin permission required (tag bv.admin).");
    const type = String(args[0] || "").toLowerCase();
    const name = String(args[1] || "").trim();
    if (!TYPES.includes(type) || !name) return tell(player, "Usage: /bv:create <overworld|nether|end|lifesteal|oneblock> <dimension name>");
    if (name.length > 32) return tell(player, "Dimension names must be 32 characters or fewer.");
    const freeSlot = findFreeSlot();
    if (!freeSlot) return tell(player, "All five dimension slots are in use. Delete or clear a slot before creating another.");
    setConfig(freeSlot, "created", true);
    setConfig(freeSlot, "name", name);
    setConfig(freeSlot, "type", type);
    setConfig(freeSlot, "enabled", true);
    return tell(player, 'Created "' + name + '" as slot ' + freeSlot + ' (' + type + '). Slot assigned automatically.');
  }
  if (action === "type") {
    if (!isAdmin(player)) return tell(player, "Admin permission required (tag bv.admin).");
    const type = String(args[1] || "").toLowerCase();
    if (!slot || !TYPES.includes(type)) return tell(player, "Usage: /bv:type <1-5> <overworld|nether|end|oneblock|lifesteal>");
    setConfig(slot, "type", type);
    return tell(player, "Slot " + slot + " destination type set to " + type + ".");
  }
  if (action === "info") {
    if (!slot) return tell(player, "Usage: /bv:info <1-5>");
    const c=getConfig(slot);
    return tell(player, `${c.name} | Type: ${c.type} | ${c.enabled ? "Enabled" : "Disabled"} | Spawn: ${getSavedSpawn(slot) ? "saved" : "default"}`);
  }
  if (action === "tp") {
    if (!slot) return tell(player, "Usage: /bv:tp <1-5>");
    const c=getConfig(slot);
    if (!c.enabled) return tell(player, "That slot is disabled.");
    if ((c.type === "oneblock" || c.type === "lifesteal")) {
      return tell(player, `${c.type} requires its companion add-on integration. That integration is not installed/configured yet.`);
    }
    try {
      const dimension=targetDimension(slot);
      const spawn=getSavedSpawn(slot) || defaultLocation(c.type);
      if (c.type.startsWith("custom")) ensureLandingPlatform(dimension, spawn);
      saveOverworldReturn(player);
      player.teleport(spawn, { dimension });
      tell(player, `Travelled to ${c.name} (${c.type}).`);
    } catch (e) { tell(player, "Teleport failed. Check the destination and world settings."); console.warn(`[BV-Core] TP error: ${e}`); }
    return;
  }
  if (action === "setspawn") {
    if (!isAdmin(player)) return tell(player, "Admin permission required (tag bv.admin).");
    if (!slot) return tell(player, "Usage: /bv:setspawn <1-5>");
    if (player.dimension.id !== TYPE_DIMENSIONS[getConfig(slot).type]) return tell(player, "Stand in the selected destination dimension before setting this slot's spawn.");
    setSavedSpawn(slot, player.location);
    return tell(player, `Saved spawn for slot ${slot}.`);
  }
  if (action === "spawn") {
    if (!slot) return tell(player, "Usage: /bv:spawn <1-5>");
    const c=getConfig(slot), spawn=getSavedSpawn(slot);
    if (!spawn) return tell(player, "No saved spawn for that slot.");
    try { player.teleport(spawn, { dimension: targetDimension(slot) }); tell(player, `Returned to slot ${slot} spawn.`); }
    catch(e) { tell(player, "Could not reach that spawn."); console.warn(`[BV-Core] Spawn error: ${e}`); }
    return;
  }
  tell(player, "Unknown BV-Core command. Use /bv:help.");
}

function register(registry, name, description, parameters, action) {
  registry.registerCommand({
    name: `bv:${name}`,
    description,
    permissionLevel: CommandPermissionLevel.Any,
    cheatsRequired: false,
    ...(parameters.length ? { mandatoryParameters: parameters } : {})
  }, (origin, ...args) => {
    const player=origin.sourceEntity;
    if (!player || player.typeId !== "minecraft:player") {
      return { status: CustomCommandStatus.Failure, message: "Run this command as a player." };
    }
    system.run(() => {
      try { handle(player, action, args); }
      catch(e) { tell(player, "BV-Core command failed."); console.warn(`[BV-Core] ${name}: ${e}`); }
    });
    return { status: CustomCommandStatus.Success, message: "BV-Core command received." };
  });
}

system.beforeEvents.startup.subscribe((event) => {
  const registry=event.customCommandRegistry;
  registry.registerEnum("bv:dimension_type", TYPES);
  register(registry,"help","Show BV-Core help",[],"help");
  register(registry,"list","List all five dimension slots",[],"list");
  register(registry,"info","Show a dimension slot",[{type:CustomCommandParamType.Integer,name:"slot"}],"info");
  register(registry,"tp","Travel to a dimension slot",[{type:CustomCommandParamType.Integer,name:"slot"}],"tp");
  register(registry,"create","Create a dimension with an automatically assigned slot",[
    {type:CustomCommandParamType.Enum,name:"bv:dimension_type"},
    {type:CustomCommandParamType.String,name:"dimension_name"}
  ],"create");
  register(registry,"type","Choose a dimension destination type",[
    {type:CustomCommandParamType.Integer,name:"slot"},
    {type:CustomCommandParamType.Enum,name:"bv:dimension_type"}
  ],"type");
  register(registry,"setspawn","Save this location as a slot spawn",[{type:CustomCommandParamType.Integer,name:"slot"}],"setspawn");
  register(registry,"spawn","Travel to a slot's saved spawn",[{type:CustomCommandParamType.Integer,name:"slot"}],"spawn");
  register(registry,"return","Return to saved Overworld location",[],"return");
  console.warn("[BV-Core] Stable custom commands registered.");
});
