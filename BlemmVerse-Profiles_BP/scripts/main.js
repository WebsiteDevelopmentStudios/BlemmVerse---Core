import {
  world, system, CommandPermissionLevel, CustomCommandStatus, EquipmentSlot, ItemStack
} from "@minecraft/server";
import { ModalFormData } from "@minecraft/server-ui";

const PREFIX = "§8[§dBlemmVerse Profiles§8] §r";
const SETTINGS_KEY = "bvp:settings";
const SLOT_COUNT = 5;
const DIMENSIONS = Array.from({length:SLOT_COUNT},(_,i)=>"blemmverse:dimension_"+(i+1));
const active = new Map();
const lastSave = new Map();

function say(p,m){try{p.sendMessage(PREFIX+m)}catch{}}
function admin(p){try{return p.hasTag("bv.admin")}catch{return false}}
function defaults(){return {enabled:true,main:true,armor:true,offhand:true,xp:false,enderChest:false,groups:[0,0,0,0,0]}}
function settings(){
  const raw=world.getDynamicProperty(SETTINGS_KEY);
  if(typeof raw!=="string")return defaults();
  try{const v=JSON.parse(raw),d=defaults();return {...d,...v,groups:Array.from({length:5},(_,i)=>Number.isInteger(v.groups?.[i])&&v.groups[i]>=0&&v.groups[i]<=4?v.groups[i]:i)}}catch{return defaults()}
}
function prop(p,key){return "bvp:"+p.id+":"+key}
function profileKey(group){return "profile_"+group}
function isBV(id){return DIMENSIONS.indexOf(id)>=0}
function groupFor(id,s){const slot=DIMENSIONS.indexOf(id);if(slot<0)return -1;const selected=s.groups[slot];return selected===0?10+slot:selected}
function encodeItem(item){
  if(!item)return null;
  return {typeId:item.typeId,amount:item.amount,nameTag:item.nameTag??null,lore:item.getLore?.()??[],keepOnDeath:!!item.keepOnDeath,lockMode:item.lockMode??"none"};
}
function decodeItem(data){
  if(!data||typeof data.typeId!=="string")return undefined;
  try{const item=new ItemStack(data.typeId,Math.max(1,Math.min(64,Number(data.amount)||1)));if(data.nameTag)item.nameTag=data.nameTag;if(Array.isArray(data.lore)&&data.lore.length)item.setLore(data.lore);item.keepOnDeath=!!data.keepOnDeath;if(data.lockMode)item.lockMode=data.lockMode;return item}catch{return undefined}
}
function getContainer(p){return p.getComponent("minecraft:inventory")?.container}
function getEquip(p){return p.getComponent("minecraft:equippable")}
function capture(p,s){
  const result={v:1,main:[],armor:{},offhand:null};
  if(s.main){const c=getContainer(p);if(c)for(let i=0;i<c.size;i++)result.main.push(encodeItem(c.getItem(i)))}
  if(s.armor||s.offhand){const e=getEquip(p);if(e){
    if(s.armor)for(const [key,slot] of [["head",EquipmentSlot.Head],["chest",EquipmentSlot.Chest],["legs",EquipmentSlot.Legs],["feet",EquipmentSlot.Feet]])result.armor[key]=encodeItem(e.getEquipment(slot));
    if(s.offhand)result.offhand=encodeItem(e.getEquipment(EquipmentSlot.Offhand));
  }}
  return result;
}
function clearAndRestore(p,data,s){
  const c=getContainer(p),e=getEquip(p);
  if(s.main&&c){for(let i=0;i<c.size;i++)c.setItem(i);for(let i=0;i<Math.min(c.size,data.main?.length??0);i++){const it=decodeItem(data.main[i]);if(it)c.setItem(i,it)}}
  if(e&&s.armor){for(const [key,slot] of [["head",EquipmentSlot.Head],["chest",EquipmentSlot.Chest],["legs",EquipmentSlot.Legs],["feet",EquipmentSlot.Feet]])e.setEquipment(slot,decodeItem(data.armor?.[key]))}
  if(e&&s.offhand)e.setEquipment(EquipmentSlot.Offhand,decodeItem(data.offhand));
}
function save(p,key,s){try{const data=capture(p,s);p.setDynamicProperty(prop(p,key),JSON.stringify(data));return true}catch(err){console.warn("[BVP] Save failed: "+err);return false}}
function load(p,key,s){
  try{const raw=p.getDynamicProperty(prop(p,key));const data=typeof raw==="string"?JSON.parse(raw):{v:1,main:[],armor:{},offhand:null};clearAndRestore(p,data,s);return true}catch(err){console.warn("[BVP] Load failed: "+err);return false}
}
function saveActive(p){
  const state=active.get(p.id);if(!state||state.group<0)return;
  save(p,profileKey(state.group),state.settings);
}
function switchProfile(p){
  const s=settings(),id=p.dimension.id,group=(s.enabled&&isBV(id))?groupFor(id,s):-1;
  const prev=active.get(p.id);
  if(!prev){
    if(group>=0){load(p,profileKey(group),s)}
    else if(p.getDynamicProperty(prop(p,"vanilla_initialized"))!==true){save(p,"vanilla_backup",s);p.setDynamicProperty(prop(p,"vanilla_initialized"),true)}
    active.set(p.id,{group,settings:s});return
  }
  if(prev.group===group){prev.settings=s;return}
  if(prev.group>=0)save(p,profileKey(prev.group),prev.settings);
  else if(group>=0)save(p,"vanilla_backup",prev.settings);
  if(group>=0)load(p,profileKey(group),s);
  else if(prev.group>=0)load(p,"vanilla_backup",s);
  active.set(p.id,{group,settings:s});
  say(p,group>=0?"Loaded BV inventory profile.":prev.group>=0?"Restored your vanilla inventory.":"Inventory profile tracking ready.");
}
function register(registry,name,description,handler){
  registry.registerCommand({name:"bvp:"+name,description,permissionLevel:CommandPermissionLevel.Any,cheatsRequired:false},origin=>{
    const p=origin.sourceEntity;if(!p||p.typeId!=="minecraft:player")return {status:CustomCommandStatus.Failure,message:"Run as a player."};
    system.run(()=>handler(p));return {status:CustomCommandStatus.Success,message:"BVP command received."}
  });
}
async function openConfig(p){
  if(!admin(p))return say(p,"Admin permission required (tag bv.admin).");
  const s=settings(),opts=["Independent","Shared group 1","Shared group 2","Shared group 3","Shared group 4"];
  const f=new ModalFormData().title("BlemmVerse - Profiles")
    .toggle("Enable inventory profiles",{defaultValue:s.enabled})
    .toggle("Main inventory",{defaultValue:s.main})
    .toggle("Armor",{defaultValue:s.armor})
    .toggle("Offhand",{defaultValue:s.offhand})
    .toggle("XP profiles (not available in stable API)",{defaultValue:false})
    .toggle("Ender Chest storage (not implemented)",{defaultValue:false});
  for(let i=0;i<5;i++)f.dropdown("BV-Core dimension "+(i+1)+" group",opts,{defaultValue:s.groups[i]});
  try{const r=await f.show(p);if(r.canceled||!r.formValues)return;const v=r.formValues;
    const next={enabled:!!v[0],main:!!v[1],armor:!!v[2],offhand:!!v[3],xp:false,enderChest:false,groups:v.slice(6,11).map((n,i)=>Number.isInteger(n)?n:i)};
    world.setDynamicProperty(SETTINGS_KEY,JSON.stringify(next));
    saveActive(p);active.delete(p.id);switchProfile(p);
    say(p,"Settings saved. Inventory profiles apply on dimension changes. XP and Ender Chest are disabled because stable APIs do not provide safe support for them yet.");
  }catch(e){say(p,"Could not open configuration.");console.warn("[BVP] GUI: "+e)}
}
world.afterEvents.playerSpawn.subscribe(({player,initialSpawn})=>{if(initialSpawn)system.run(()=>{try{active.delete(player.id);switchProfile(player)}catch(e){console.warn("[BVP] Spawn sync: "+e)}})});
world.afterEvents.playerDimensionChange.subscribe(({player})=>{system.run(()=>{try{switchProfile(player)}catch(e){console.warn("[BVP] Dimension switch: "+e)}})});
world.afterEvents.playerLeave.subscribe(({playerId})=>{const p=world.getPlayers().find(x=>x.id===playerId);if(p)saveActive(p);active.delete(playerId);lastSave.delete(playerId)});
system.runInterval(()=>{for(const p of world.getPlayers()){try{if(!active.has(p.id))switchProfile(p);const st=active.get(p.id);if(st&&st.group<0){try{p.setDynamicProperty("bvp:return_location",JSON.stringify({dimension:p.dimension.id,x:p.location.x,y:p.location.y,z:p.location.z}))}catch{}}
    if(st&&st.group>=0){const now=system.currentTick;if(now-(lastSave.get(p.id)??0)>=100){saveActive(p);lastSave.set(p.id,now)}}}catch(e){console.warn("[BVP] Periodic profile sync: "+e)}}},20);
system.beforeEvents.startup.subscribe(({customCommandRegistry:r})=>register(r,"config","Open BlemmVerse Profiles settings",openConfig));
console.warn("[BVP] Inventory profile switching initialized. Item serialization preserves basic item identity, count, name, lore and lock flags; advanced item metadata may not survive a profile switch.");
