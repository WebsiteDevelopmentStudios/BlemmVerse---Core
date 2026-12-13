import { world, system, EntityComponentTypes, CustomCommandParamType, CommandPermissionLevel, CustomCommandStatus } from "@minecraft/server";

const NS = "cheapwebs";
const DEFAULT_WEB_AMOUNT = 1;
const STASIS_KEY = "cheapwebs:stasis";
const CRAFT_KEY = "cheapwebs:web_amount";
const FLOAT_TAG = "cheapwebs:floating_text";
const FLOAT_DATA = "cheapwebs:floating_data";

function tell(player, message) {
  try { player.sendMessage(`§8[§bCheap Webs§8] §r${message}`); } catch {}
}
function getInventory(player) {
  return player.getComponent(EntityComponentTypes.Inventory)?.container;
}
function getStasis(player) {
  try {
    const raw = player.getDynamicProperty(STASIS_KEY);
    return typeof raw === "string" ? JSON.parse(raw) : undefined;
  } catch { return undefined; }
}
function setStasis(player, data) {
  try { player.setDynamicProperty(STASIS_KEY, JSON.stringify(data)); } catch {}
}
function clearStasis(player) {
  try { player.setDynamicProperty(STASIS_KEY, undefined); } catch {}
}
function ownerOf(projectile) {
  try { return projectile.getComponent("minecraft:projectile")?.owner; } catch { return undefined; }
}
function isPressurePlate(block) {
  const id = block?.typeId ?? "";
  return id.endsWith("_pressure_plate");
}
function isWater(block) {
  const id = block?.typeId ?? "";
  return id === "minecraft:water" || id === "minecraft:flowing_water";
}
function nearWater(dimension, location) {
  for (let x=-1;x<=1;x++) for (let y=-1;y<=1;y++) for (let z=-1;z<=1;z++) {
    try { if (isWater(dimension.getBlock({x:Math.floor(location.x)+x,y:Math.floor(location.y)+y,z:Math.floor(location.z)+z}))) return true; } catch {}
  }
  return false;
}
function pearlNear(dimension, location) {
  try {
    return dimension.getEntities({type:"minecraft:ender_pearl", location, maxDistance:4})[0];
  } catch { return undefined; }
}
function dimensionId(dimension) {
  return dimension.id;
}
function safeTeleport(player, data) {
  try {
    const dim = world.getDimension(data.dimension);
    player.teleport(data.location, {dimension:dim, checkForBlocks:true});
    return true;
  } catch (error) {
    tell(player, "Your stasis destination is unavailable. The pearl may have disappeared.");
    return false;
  }
}

world.afterEvents.projectileHitBlock.subscribe((event) => {
  const hook = event.projectile;
  if (!hook || hook.typeId !== "minecraft:fishing_hook") return;
  const player = ownerOf(hook);
  if (!player || player.typeId !== "minecraft:player") return;

  const saved = getStasis(player);
  if (saved) {
    // Any later rod cast releases an armed stasis.
    if (player.dimension.id === saved.dimension) {
      if (safeTeleport(player, saved)) {
        clearStasis(player);
        tell(player, "Stasis released!");
      }
    } else {
      tell(player, "Return to the pearl's dimension before releasing stasis.");
    }
    return;
  }

  const block = event.getBlockHit?.block ?? event.block;
  const hitLocation = event.location ?? hook.location;
  if (!isPressurePlate(block)) return;
  if (!nearWater(player.dimension, hitLocation)) {
    tell(player, "No stasis pearl found. The pressure plate must be beside water.");
    return;
  }
  const pearl = pearlNear(player.dimension, hitLocation);
  if (!pearl || !nearWater(player.dimension, pearl.location)) {
    tell(player, "No Ender Pearl in nearby water.");
    return;
  }
  setStasis(player, {dimension:dimensionId(player.dimension), location:{x:pearl.location.x,y:pearl.location.y,z:pearl.location.z}, createdAt:Date.now()});
  tell(player, "Pearl stasis armed. Travel away, then cast your rod again to return.");
});

world.afterEvents.entitySpawn.subscribe((event) => {
  const hook = event.entity;
  if (hook.typeId !== "minecraft:fishing_hook") return;
  const player = ownerOf(hook);
  if (!player || player.typeId !== "minecraft:player") return;
  const saved = getStasis(player);
  if (!saved) return;
  // Give the hit-block activation path time to distinguish the first cast.
  system.runTimeout(() => {
    const current = getStasis(player);
    if (!current || current.createdAt !== saved.createdAt) return;
    if (player.dimension.id !== saved.dimension) {
      tell(player, "Your stasis is waiting in another dimension.");
      return;
    }
    if (safeTeleport(player, saved)) {
      clearStasis(player);
      tell(player, "Stasis released!");
    }
  }, 2);
});

world.afterEvents.playerCraft.subscribe((event) => {
  const player = event.player;
  const crafted = event.itemStack;
  if (!player || crafted?.typeId !== "minecraft:cobweb") return;
  const amount = Math.max(1, Math.min(9, Number(player.getDynamicProperty(CRAFT_KEY) ?? DEFAULT_WEB_AMOUNT)));
  const extra = amount - 1;
  if (extra <= 0) return;
  const inventory = getInventory(player);
  if (!inventory) return;
  const remainder = inventory.addItem({typeId:"minecraft:cobweb", amount:extra});
  if (remainder) {
    try { player.dimension.spawnItem(remainder, player.location); } catch {}
  }
});

function registerCommands(registry) {
  const register = (definition, callback) => {
    try { registry.registerCommand(definition, callback); } catch (e) { console.warn(`[Cheap Webs] Command registration failed: ${e}`); }
  };
  register({
    name:`${NS}:web-craft`,
    description:"Set cobwebs granted per string recipe (1-9).",
    permissionLevel:CommandPermissionLevel.Any,
    mandatoryParameters:[{name:"number",type:CustomCommandParamType.Integer}]
  }, (origin, amount) => {
    const player = origin.sourceEntity;
    if (!player || player.typeId !== "minecraft:player") return {status:CustomCommandStatus.Failure,message:"Players only."};
    if (amount < 1 || amount > 9) return {status:CustomCommandStatus.Failure,message:"Choose a number from 1 to 9."};
    player.setDynamicProperty(CRAFT_KEY, amount);
    return {status:CustomCommandStatus.Success,message:`Cobweb crafting amount set to ${amount}.`};
  });

  register({
    name:`${NS}:floating`,
    description:"Create floating text. Optional second argument is a scoreboard objective.",
    permissionLevel:CommandPermissionLevel.Any,
    mandatoryParameters:[{name:"title",type:CustomCommandParamType.String}],
    optionalParameters:[{name:"scoreboard_name",type:CustomCommandParamType.String}]
  }, (origin, title, objective) => {
    const player = origin.sourceEntity;
    if (!player || player.typeId !== "minecraft:player") return {status:CustomCommandStatus.Failure,message:"Players only."};
    try {
      const stand = player.dimension.spawnEntity("minecraft:armor_stand", {x:player.location.x,y:player.location.y+2,z:player.location.z});
      stand.addTag(FLOAT_TAG);
      stand.nameTag = String(title).replace(/§[0-9a-fk-or]/gi,"").slice(0,120);
      try { stand.addEffect("invisibility", 999999, {showParticles:false}); } catch {}
      try { stand.setDynamicProperty(FLOAT_DATA, JSON.stringify({title:String(title).slice(0,120),objective:objective ? String(objective).slice(0,64) : ""})); } catch {}
      return {status:CustomCommandStatus.Success,message:"Floating text created."};
    } catch {
      return {status:CustomCommandStatus.Failure,message:"Could not create floating text here."};
    }
  });
}

system.beforeEvents.startup.subscribe(({customCommandRegistry}) => registerCommands(customCommandRegistry));

system.runInterval(() => {
  for (const dimension of [world.getDimension("overworld"),world.getDimension("nether"),world.getDimension("the_end")]) {
    let stands = [];
    try { stands = dimension.getEntities({tags:[FLOAT_TAG]}); } catch {}
    for (const stand of stands) {
      try {
        const data = JSON.parse(stand.getDynamicProperty(FLOAT_DATA) ?? "{}");
        let text = data.title ?? stand.nameTag;
        if (data.objective) {
          const objective = world.scoreboard.getObjective(data.objective);
          const score = objective?.getScore(stand);
          if (score !== undefined) text = `${data.title} §7${score}`;
        }
        stand.nameTag = text;
      } catch {}
    }
  }
}, 20);

console.warn("[Cheap Webs] Loaded.");
