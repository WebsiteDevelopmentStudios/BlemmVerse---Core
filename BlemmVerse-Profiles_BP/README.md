# BlemmVerse - Profiles

Separate behavior/resource pack pair for player inventory profiles across BV-Core's five custom dimensions.

## Ender Chest

- Placing a vanilla Ender Chest automatically swaps it to the Profiles block.
- Interacting opens the profile storage interface.
- The attempted native inventory component was removed because it is not supported on this custom block definition.
- Breaking the replacement drops a vanilla Ender Chest.

## Commands

- `/bvp:config` — admin configuration GUI.
- `/bvp:enderchest` — open your profile storage.

Give administrators the tag with `/tag <player> add bv.admin`.
