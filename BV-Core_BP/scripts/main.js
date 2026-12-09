import { world, system } from "@minecraft/server";

const PREFIX = "§8[§bBV-Core§8] §r";
const MAX_DIMENSIONS = 5;
const DIMENSION_IDS = Array.from(
  { length: MAX_DIMENSIONS },
  (_, index) => `blemmverse:dimension_${index + 1}`
);
const PROPERTY_PREFIX = "bvcore:";
const DEFAULTS = {
  enabled: true,
  name: (slot) => `Dimension ${slot}`
};

function property(slot, key) {
  return `${PROPERTY_PREFIX}${slot}:${key}`;
}

function tell(player, message) {
  player.sendMessage(`${PREFIX}${message}`);
}

function isAdmin(player) {
  return player.hasTag("bv.admin");
}

function getDimension(slot) {
  if (!Number.isInteger(slot) || slot < 1 || slot > MAX_DIMENSIONS) return undefined;
  try {
    return world.getDimension(DIMENSION_IDS[slot - 1]);
  } catch {
    return undefined;
  }
}

function getConfig(slot) {
  const enabled = world.getDynamicProperty(property(slot, "enabled"));
  const name = world.getDynamicProperty(property(slot, "name"));
  return {
    enabled: typeof enabled === "boolean" ? enabled : DEFAULTS.enabled,
    name: typeof name === "string" && name.length ? name : DEFAULTS.name(slot)
  };
}

function setConfig(slot, key, value) {
  world.setDynamicProperty(property(slot, key), value);
}

function getSpawn(slot) {
  const raw = world.getDynamicProperty(property(slot, "spawn"));
  if (typeof raw !== "string") return undefined;
  try {
    const parsed = JSON.parse(raw);
    if (
      typeof parsed.x !== "number" ||
      typeof parsed.y !== "number" ||
      typeof parsed.z !== "number" ||
      !Number.isFinite(parsed.x) ||
      !Number.isFinite(parsed.y) ||
      !Number.isFinite(parsed.z)
    ) return undefined;
    return parsed;
  } catch {
    return undefined;
  }
}



function saveOverworldReturn(player) {
  if (player.dimension.id !== "minecraft:overworld") return;
  const location = player.location;
  player.setDynamicProperty("bvcore:return", JSON.stringify({
    dimension: "minecraft:overworld",
    x: location.x,
    y: location.y,
    z: location.z
  }));
}

function getOverworldReturn(player) {
  const raw = player.getDynamicProperty("bvcore:return");
  if (typeof raw === "string") {
    try {
      const saved = JSON.parse(raw);
      if (
        saved.dimension === "minecraft:overworld" &&
        Number.isFinite(saved.x) &&
        Number.isFinite(saved.y) &&
        Number.isFinite(saved.z)
      ) return { x: saved.x, y: saved.y, z: saved.z };
    } catch {
      // Fall back to the world's configured spawn.
    }
  }
  return world.getDefaultSpawnLocation();
}

function ensureLandingPlatform(dimension, location) {
  const x = Math.floor(location.x);
  const y = Math.floor(location.y);
  const z = Math.floor(location.z);
  const floorY = y - 1;
  if (floorY < -64 || y > 319) {
    throw new Error("Landing location is outside BV-Core dimension height limits.");
  }

  // JSON custom dimensions currently use void generation, so create a safe
  // stone-brick landing pad and glass rails before sending a player there.
  dimension.runCommand(`fill ${x - 4} ${floorY} ${z - 4} ${x + 4} ${floorY} ${z + 4} minecraft:stone_bricks`);
  dimension.runCommand(`fill ${x - 4} ${floorY + 1} ${z - 4} ${x + 4} ${floorY + 2} ${z - 4} minecraft:glass`);
  dimension.runCommand(`fill ${x - 4} ${floorY + 1} ${z + 4} ${x + 4} ${floorY + 2} ${z + 4} minecraft:glass`);
  dimension.runCommand(`fill ${x - 4} ${floorY + 1} ${z - 4} ${x - 4} ${floorY + 2} ${z + 4} minecraft:glass`);
  dimension.runCommand(`fill ${x + 4} ${floorY + 1} ${z - 4} ${x + 4} ${floorY + 2} ${z + 4} minecraft:glass`);
}

function parseSlot(value) {
  if (!/^\d+$/.test(value || "")) return undefined;
  const slot = Number(value);
  return Number.isInteger(slot) && slot >= 1 && slot <= MAX_DIMENSIONS ? slot : undefined;
}

function sendHelp(player) {
  tell(player, "Commands:");
  player.sendMessage("§b!bv help §7- show this help");
  player.sendMessage("§b!bv list §7- list all five custom dimensions");
  player.sendMessage("§b!bv info <1-5> §7- show dimension details");
  player.sendMessage("§b!bv tp <1-5> §7- travel to a dimension");
  player.sendMessage("§b!bv spawn §7- return to this dimension's saved spawn");
  player.sendMessage("§b!bv return §7- return to your saved Overworld location");
  player.sendMessage("§b!bv setspawn §7- save this dimension's spawn (admin)");
  player.sendMessage("§b!bv resetspawn <1-5> §7- clear a saved spawn (admin)");
  player.sendMessage("§b!bv name <1-5> <name> §7- rename a dimension (admin)");
  player.sendMessage("§b!bv enable <1-5> / !bv disable <1-5> §7- toggle travel access (admin)");
  player.sendMessage("§7Admin permission: player tag §fbv.admin");
}

function listDimensions(player) {
  tell(player, "Custom dimensions (maximum 5):");
  for (let slot = 1; slot <= MAX_DIMENSIONS; slot++) {
    const config = getConfig(slot);
    const available = getDimension(slot);
    const state = config.enabled ? "§aEnabled" : "§cDisabled";
    const loaded = available ? "§aRegistered" : "§cUnavailable";
    player.sendMessage(`§b${slot}. §f${config.name} §7- ${state} §7| ${loaded}`);
  }
}

function handleCommand(player, rawMessage) {
  const args = rawMessage.trim().split(/\s+/);
  const command = (args[1] || "help").toLowerCase();

  if (command === "help") return sendHelp(player);
  if (command === "list" || command === "status") return listDimensions(player);

  if (command === "return") {
    if (player.dimension.id === "minecraft:overworld") return tell(player, "You are already in the Overworld.");
    try {
      const overworld = world.getDimension("minecraft:overworld");
      player.teleport(getOverworldReturn(player), { dimension: overworld });
      return tell(player, "Returned to the Overworld.");
    } catch (error) {
      tell(player, "Could not return you to the Overworld.");
      console.warn("[BV-Core] Overworld return failed: " + error);
      return;
    }
  }


  if (command === "spawn") {
    const slot = DIMENSION_IDS.indexOf(player.dimension.id) + 1;
    if (slot < 1) return tell(player, "You are not inside a BV-Core custom dimension.");
    const spawn = getSpawn(slot);
    if (!spawn) return tell(player, "No spawn has been saved for this dimension yet.");
    try {
      const dimension = getDimension(slot);
      ensureLandingPlatform(dimension, spawn);
      player.teleport({ x: spawn.x, y: spawn.y, z: spawn.z }, { dimension });
      tell(player, `Teleported to ${getConfig(slot).name}'s spawn.`);
    } catch (error) {
      tell(player, "Teleport failed. Check that this dimension is available in this world.");
      console.warn(`[BV-Core] Spawn teleport failed: ${error}`);
    }
    return;
  }

  if (command === "setspawn") {
    if (!isAdmin(player)) return tell(player, "You do not have permission. Admin tag: bv.admin");
    const slot = DIMENSION_IDS.indexOf(player.dimension.id) + 1;
    if (slot < 1) return tell(player, "Stand inside a BV-Core dimension to set its spawn.");
    const location = player.location;
    const spawn = {
      x: Math.floor(location.x) + 0.5,
      y: Math.floor(location.y),
      z: Math.floor(location.z) + 0.5
    };
    try {
      ensureLandingPlatform(player.dimension, spawn);
    } catch (error) {
      return tell(player, "Could not build a safe spawn platform at this location.");
    }
    setConfig(slot, "spawn", JSON.stringify(spawn));
    return tell(player, `Saved spawn for ${getConfig(slot).name}.`);
  }

  const slot = parseSlot(args[2]);

  if (command === "info") {
    if (!slot) return tell(player, "Usage: !bv info <1-5>");
    const config = getConfig(slot);
    const spawn = getSpawn(slot);
    const available = !!getDimension(slot);
    tell(player, `${config.name} | ${config.enabled ? "Enabled" : "Disabled"} | ${available ? "Registered" : "Unavailable"}`);
    tell(player, `ID: ${DIMENSION_IDS[slot - 1]}`);
    return tell(player, spawn ? `Spawn: ${Math.floor(spawn.x)}, ${Math.floor(spawn.y)}, ${Math.floor(spawn.z)}` : "Spawn: not set");
  }

  if (command === "tp") {
    if (!slot) return tell(player, "Usage: !bv tp <1-5>");
    const config = getConfig(slot);
    if (!config.enabled) return tell(player, "That dimension is currently disabled.");
    let destination;
    try {
      destination = getDimension(slot);
    } catch (error) {
      console.warn(`[BV-Core] Dimension lookup failed: ${error}`);
    }
    if (!destination) return tell(player, "That dimension is unavailable. Confirm the pack is enabled in this world.");
    const spawn = getSpawn(slot);
    const target = spawn || { x: 0.5, y: 100, z: 0.5 };
    try {
      saveOverworldReturn(player);
      ensureLandingPlatform(destination, target);
      player.teleport(target, { dimension: destination });
      tell(player, `Travelled to ${config.name}.`);
    } catch (error) {
      tell(player, "Teleport failed. The destination may not be available on this host.");
      console.warn(`[BV-Core] Dimension teleport failed: ${error}`);
    }
    return;
  }

  if (command === "name") {
    if (!isAdmin(player)) return tell(player, "You do not have permission. Admin tag: bv.admin");
    if (!slot || args.length < 4) return tell(player, "Usage: !bv name <1-5> <name>");
    const name = args.slice(3).join(" ").trim().slice(0, 40);
    if (!name) return tell(player, "Dimension name cannot be empty.");
    setConfig(slot, "name", name);
    return tell(player, `Dimension ${slot} renamed to ${name}.`);
  }

  if (command === "enable" || command === "disable") {
    if (!isAdmin(player)) return tell(player, "You do not have permission. Admin tag: bv.admin");
    if (!slot) return tell(player, `Usage: !bv ${command} <1-5>`);
    const enabled = command === "enable";
    setConfig(slot, "enabled", enabled);
    return tell(player, `Dimension ${slot} is now ${enabled ? "enabled" : "disabled"} for travel.`);
  }

  if (command === "resetspawn") {
    if (!isAdmin(player)) return tell(player, "You do not have permission. Admin tag: bv.admin");
    if (!slot) return tell(player, "Usage: !bv resetspawn <1-5>");
    world.setDynamicProperty(property(slot, "spawn"), undefined);
    return tell(player, `Cleared the saved spawn for dimension ${slot}.`);
  }

  tell(player, "Unknown command. Use !bv help.");
}

world.beforeEvents.chatSend.subscribe((event) => {
  const message = event.message.trim();
  if (!/^!bv(?:\s|$)/i.test(message)) return;
  event.cancel = true;
  const player = event.sender;
  system.run(() => {
    try {
      handleCommand(player, message);
    } catch (error) {
      tell(player, "Something went wrong while running that command.");
      console.warn(`[BV-Core] Command error: ${error}`);
    }
  });
});

console.warn("[BV-Core] Script initialized.");
