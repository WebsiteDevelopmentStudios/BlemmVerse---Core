import {
  world,
  system,
  CommandPermissionLevel,
  CustomCommandStatus
} from "@minecraft/server";
import { ModalFormData } from "@minecraft/server-ui";

const PREFIX = "§8[§dBlemmVerse Profiles§8] §r";
const SETTINGS_KEY = "bvp:settings";
const ENTITY_KEY = "bvp:ender_entity";
const SLOT_COUNT = 5;

function say(player, message) {
  try { player.sendMessage(PREFIX + message); } catch {}
}
function isAdmin(player) {
  try { return player.hasTag("bv.admin"); } catch { return false; }
}
function defaultSettings() {
  return {
    enabled: true,
    main: true,
    armor: true,
    offhand: true,
    xp: true,
    enderChest: true,
    groups: [0, 1, 2, 3, 4]
  };
}
function getSettings() {
  const raw = world.getDynamicProperty(SETTINGS_KEY);
  if (typeof raw !== "string") return defaultSettings();
  try {
    const saved = JSON.parse(raw);
    const base = defaultSettings();
    return {
      ...base,
      ...saved,
      groups: Array.from({ length: SLOT_COUNT }, (_, i) => {
        const n = Number(saved.groups && saved.groups[i]);
        return Number.isInteger(n) && n >= 0 && n <= 4 ? n : i;
      })
    };
  } catch {
    return defaultSettings();
  }
}
function saveSettings(settings) {
  world.setDynamicProperty(SETTINGS_KEY, JSON.stringify(settings));
}

async function openConfig(player) {
  if (!isAdmin(player)) {
    say(player, "Admin permission required. Add the bv.admin tag.");
    return;
  }
  const current = getSettings();
  const groupOptions = ["Independent", "Shared group 1", "Shared group 2", "Shared group 3", "Shared group 4"];
  const form = new ModalFormData()
    .title("BlemmVerse - Profiles")
    .toggle("Enable inventory profiles", { defaultValue: current.enabled })
    .toggle("Main inventory", { defaultValue: current.main })
    .toggle("Armor", { defaultValue: current.armor })
    .toggle("Offhand", { defaultValue: current.offhand })
    .toggle("XP level and progress", { defaultValue: current.xp })
    .toggle("Private Ender Chest storage", { defaultValue: current.enderChest });
  for (let i = 0; i < SLOT_COUNT; i++) {
    form.dropdown("BV-Core dimension " + (i + 1) + " inventory group", groupOptions, {
      defaultValue: current.groups[i]
    });
  }
  try {
    const result = await form.show(player);
    if (result.canceled || !result.formValues) return;
    const values = result.formValues;
    saveSettings({
      enabled: !!values[0],
      main: !!values[1],
      armor: !!values[2],
      offhand: !!values[3],
      xp: !!values[4],
      enderChest: !!values[5],
      groups: values.slice(6, 11).map((value, i) => Number.isInteger(value) ? value : i)
    });
    say(player, "Settings saved. Vanilla Overworld, Nether, and End are excluded.");
  } catch (error) {
    say(player, "Could not open the configuration GUI. Check the Content Log.");
    console.warn("[BVP] Config GUI error: " + error);
  }
}

function getStorage(player) {
  const id = player.getDynamicProperty(ENTITY_KEY);
  if (typeof id !== "string" || !id) return undefined;
  try {
    const entity = world.getEntity(id);
    if (entity && entity.isValid && entity.typeId === "bvp:ender_storage") return entity;
  } catch {}
  return undefined;
}

function createStorage(player) {
  const existing = getStorage(player);
  if (existing) return existing;
  const head = player.getHeadLocation();
  const entity = player.dimension.spawnEntity("bvp:ender_storage", {
    x: head.x + 0.2,
    y: head.y - 0.5,
    z: head.z + 0.2
  });
  // Use an explicit owner tag instead of minecraft:tameable. Taming is not
  // required for storage ownership and depended on an invalid placeholder item.
  entity.addTag("bvp_private_storage");
  entity.addTag("bvp_owner_" + player.id);
  player.setDynamicProperty(ENTITY_KEY, entity.id);
  return entity;
}

function prepareEnderChest(player) {
  if (!getSettings().enderChest) {
    say(player, "Private Ender Chest storage is disabled by an administrator.");
    return;
  }
  try {
    const entity = createStorage(player);
    const inventory = entity.getComponent("minecraft:inventory")?.container;
    if (!inventory || inventory.size !== 27) throw new Error("Private 27-slot inventory is unavailable.");
    say(player, "Your private storage entity is ready. Its inventory is owner-restricted; the custom block interaction is the next step.");
  } catch (error) {
    say(player, "Could not prepare your private storage.");
    console.warn("[BVP] Storage setup error: " + error);
  }
}

function register(registry, name, description, handler) {
  registry.registerCommand({
    name: "bvp:" + name,
    description,
    permissionLevel: CommandPermissionLevel.Any,
    cheatsRequired: false
  }, (origin) => {
    const player = origin.sourceEntity;
    if (!player || player.typeId !== "minecraft:player") {
      return { status: CustomCommandStatus.Failure, message: "Run this command as a player." };
    }
    system.run(() => handler(player));
    return { status: CustomCommandStatus.Success, message: "BlemmVerse Profiles command received." };
  });
}

system.beforeEvents.startup.subscribe(({ customCommandRegistry }) => {
  register(customCommandRegistry, "config", "Open BlemmVerse Profiles configuration", openConfig);
  register(customCommandRegistry, "enderchest", "Prepare private Ender Chest storage", prepareEnderChest);
});

world.afterEvents.playerInteractWithEntity.subscribe(({ player, target }) => {
  if (target.typeId !== "bvp:ender_storage") return;
  if (!target.hasTag("bvp_owner_" + player.id)) {
    say(player, "This private storage belongs to another player.");
  } else {
    say(player, "This is your storage entity. The inventory-opening interface is not implemented yet.");
  }
});

console.warn("[BVP] Separate Profiles pack loaded. Use /bvp:config and /bvp:enderchest.");
