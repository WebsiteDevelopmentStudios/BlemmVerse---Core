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
  return world.getDimension(DIMENSION_IDS[slot - 1]);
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
      typeof parsed.z !== "number"
    ) return undefined;
    return parsed;
  } catch {
    return undefined;
  }
}

function sendHelp(player) {
  tell(player, "Commands:");
  player.sendMessage("§b!bv help §7- show this help");
  player.sendMessage("§b!bv list §7- list the five custom dimensions");
  player.sendMessage("§b!bv info <1-5> §7- show dimension details");
  player.sendMessage("§b!bv tp <1-5> §7- travel to a dimension");
  player.sendMessage("§b!bv spawn §7- travel to this dimension's saved spawn");
  player.sendMessage("§b!bv setspawn §7- save this dimension's spawn (admin)");
  player.sendMessage("§b!bv name <1-5> <name> §7- rename a dimension (admin)");
  player.sendMessage("§b!bv enable <1-5> / !bv disable <1-5> §7- toggle access (admin)");
  player.sendMessage("§7Admin permission: player tag §fbv.admin");
}

function parseSlot(value) {
  const slot = Number(value);
  return Number.isInteger(slot) && slot >= 1 && slot <= MAX_DIMENSIONS ? slot : undefined;
}

function handleCommand(player, rawMessage) {
  const args = rawMessage.trim().split(/\s+/);
  const command = (args[1] || "help").toLowerCase();

  if (command === "help") return sendHelp(player);

  if (command === "list") {
    tell(player, "Custom dimensions (maximum 5):");
    for (let slot = 1; slot <= MAX_DIMENSIONS; slot++) {
      const config = getConfig(slot);
      player.sendMessage(`§b${slot}. §f${config.name} §7- ${config.enabled ? "§aEnabled" : "§cDisabled"}`);
    }
    return;
  }

  if (command === "spawn") {
    const slot = DIMENSION_IDS.indexOf(player.dimension.id) + 1;
    if (slot < 1) return tell(player, "You are not inside a BV-Core custom dimension.");
    const spawn = getSpawn(slot);
    if (!spawn) return tell(player, "No spawn has been saved for this dimension yet.");
    try {
      player.teleport({ x: spawn.x, y: spawn.y, z: spawn.z }, { dimension: getDimension(slot) });
      tell(player, `Teleported to ${getConfig(slot).name}'s spawn.`);
    } catch {
      tell(player, "Teleport failed. Check that this dimension is available in this world.");
    }
    return;
  }

  if (command === "setspawn") {
    if (!isAdmin(player)) return tell(player, "You do not have permission. Admin tag: bv.admin");
    const slot = DIMENSION_IDS.indexOf(player.dimension.id) + 1;
    if (slot < 1) return tell(player, "Stand inside a BV-Core dimension to set its spawn.");
    const location = player.location;
    setConfig(slot, "spawn", JSON.stringify({
      x: Math.floor(location.x) + 0.5,
      y: Math.floor(location.y),
      z: Math.floor(location.z) + 0.5
    }));
    return tell(player, `Saved spawn for ${getConfig(slot).name}.`);
  }

  const slot = parseSlot(args[2]);
  if (command === "info") {
    if (!slot) return tell(player, "Usage: !bv info <1-5>");
    const config = getConfig(slot);
    const spawn = getSpawn(slot);
    tell(player, `${config.name} | ${config.enabled ? "Enabled" : "Disabled"} | ${DIMENSION_IDS[slot - 1]}`);
    return tell(player, spawn ? `Spawn: ${Math.floor(spawn.x)}, ${Math.floor(spawn.y)}, ${Math.floor(spawn.z)}` : "Spawn: not set");
  }

  if (command === "tp") {
    if (!slot) return tell(player, "Usage: !bv tp <1-5>");
    const config = getConfig(slot);
    if (!config.enabled) return tell(player, "That dimension is currently disabled.");
    const destination = getDimension(slot);
    if (!destination) return tell(player, "That dimension is not available. Make sure BV-Core is installed in this world.");
    const spawn = getSpawn(slot);
    const target = spawn || { x: 0.5, y: 100, z: 0.5 };
    try {
      player.teleport(target, { dimension: destination });
      tell(player, `Travelled to ${config.name}.`);
    } catch {
      tell(player, "Teleport failed. The destination may not be loaded or available on this host.");
    }
    return;
  }

  if (command === "name") {
    if (!isAdmin(player)) return tell(player, "You do not have permission. Admin tag: bv.admin");
    if (!slot || args.length < 4) return tell(player, "Usage: !bv name <1-5> <name>");
    const name = args.slice(3).join(" ").slice(0, 40);
    setConfig(slot, "name", name);
    return tell(player, `Dimension ${slot} renamed to ${name}.`);
  }

  if (command === "enable" || command === "disable") {
    if (!isAdmin(player)) return tell(player, "You do not have permission. Admin tag: bv.admin");
    if (!slot) return tell(player, `Usage: !bv ${command} <1-5>`);
    const enabled = command === "enable";
    setConfig(slot, "enabled", enabled);
    return tell(player, `Dimension ${slot} is now ${enabled ? "enabled" : "disabled"}.`);
  }

  tell(player, "Unknown command. Use !bv help.");
}

world.beforeEvents.chatSend.subscribe((event) => {
  if (!event.message.trim().toLowerCase().startsWith("!bv")) return;
  event.cancel = true;
  const player = event.sender;
  const message = event.message;
  system.run(() => {
    try {
      handleCommand(player, message);
    } catch (error) {
      tell(player, "Something went wrong while running that command.");
      console.warn(`[BV-Core] ${error}`);
    }
  });
});

world.afterEvents.worldLoad.subscribe(() => {
  for (let slot = 1; slot <= MAX_DIMENSIONS; slot++) {
    if (typeof world.getDynamicProperty(property(slot, "enabled")) !== "boolean") {
      setConfig(slot, "enabled", DEFAULTS.enabled);
    }
    if (typeof world.getDynamicProperty(property(slot, "name")) !== "string") {
      setConfig(slot, "name", DEFAULTS.name(slot));
    }
  }
  console.warn("[BV-Core] Loaded. Five custom dimension slots are configured.");
});

console.warn("[BV-Core] Script initialized.");
