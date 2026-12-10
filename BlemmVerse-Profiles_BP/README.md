# BlemmVerse - Profiles

Separate behavior/resource pack pair for player inventory profiles across BV-Core's five custom dimensions.

## Ender Chest

- Place and interact with the Profiles Ender Chest block.
- First interaction positions your private inventory entity in front of the block.
- Right-click the entity again to open Minecraft's native 27-slot chest container screen.
- The entity inventory is private to its owner through script-side interaction checks.
- Each player and profile group gets a separate entity-backed inventory.

## Commands

- `/bvp:config` — admin configuration GUI.
- `/bvp:enderchest` — prepare your Ender Chest in front of you; right-click the invisible chest entity to open it.

Give administrators the tag with `/tag <player> add bv.admin`.
