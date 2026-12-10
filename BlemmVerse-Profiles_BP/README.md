# BlemmVerse - Profiles

Separate behavior pack for player inventory profiles across BV-Core's five custom dimensions.

## Current prototype

- Separate pack; BV-Core files are not modified.
- `/bvp:config` is restricted to players with the `bv.admin` tag.
- Configuration includes master enable, main inventory, armor, offhand, XP, private Ender Chest storage, and a sharing-group assignment for each of the five BV-Core slots.
- A player-owned storage entity is defined with a 27-slot inventory, `private`, and `restrict_to_owner` enabled. It is non-pushable, non-colliding, damage-protected, and scaled down.
- Vanilla Overworld, Nether, and End are excluded from BV-Core slot grouping.

## Commands

- `/bvp:config` — admin configuration GUI.
- `/bvp:enderchest` — create or retrieve the player's private storage entity.

Give administrators the tag with `/tag <player> add bv.admin`.

## Engine/API requirement

This prototype requires Bedrock 1.26.60+ because the entity inventory privacy fields are only available in that schema generation. It uses stable `@minecraft/server` 2.1.0 and `@minecraft/server-ui` 2.0.0; no beta APIs are declared.

## Not complete yet

This is the first implementation milestone, not a finished release. Automatic profile inventory swapping, the custom `bvp:enderchest` block, and end-to-end multiplayer/Realms validation remain to be implemented. The entity inventory privacy settings provide the owner-restricted foundation, but the complete player-facing chest interaction still needs in-world verification.
