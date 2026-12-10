# BlemmVerse - Profiles

Separate behavior/resource pack pair for player inventory profiles across BV-Core's five custom dimensions.

## Ender Chest replacement

- Placing a vanilla Ender Chest automatically swaps the placed block to `bvp:ender_chest`.
- Interacting with the replacement opens the player's private 27-slot profile storage.
- Storage is isolated by BV-Core profile group. Outside BV-Core dimensions, it uses a separate vanilla-world storage group.
- Breaking the replacement drops a vanilla Ender Chest.
- Previously placed vanilla Ender Chests are not retroactively converted; break and place them again.

## Commands

- `/bvp:config` — admin configuration GUI.
- `/bvp:enderchest` — open your private storage.

Give administrators the tag with `/tag <player> add bv.admin`.

## Install

Import the generated `BlemmVerse-Profiles.mcaddon` so both the behavior and resource packs are installed. Enable both packs in the world. BV-Core remains a separate add-on.
