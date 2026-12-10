# BlemmVerse - Profiles

Separate behavior/resource pack pair for player inventory profiles across BV-Core's five custom dimensions.

## Ender Chest

- Placing a vanilla Ender Chest automatically swaps it to the Profiles block.
- The replacement has a native 27-slot block inventory, so interacting opens Minecraft's chest container screen instead of a scripted form.
- Breaking the replacement drops a vanilla Ender Chest.
- Previously placed vanilla Ender Chests are not retroactively converted; break and place them again.

## Commands

- `/bvp:config` — admin configuration GUI.
- `/bvp:enderchest` — open the profile storage management form.

Give administrators the tag with `/tag <player> add bv.admin`.

Import `BlemmVerse-Profiles.mcaddon` to install both packs. Enable both packs in the world; BV-Core remains separate.
