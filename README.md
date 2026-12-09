# BV-Core

**BlemmVerse Core** is a Bedrock behavior pack foundation for Realms and Bedrock Dedicated Servers.

## Current design

Current milestone: five custom dimension definitions, safer dimension management commands, and automated `.mcpack` / `.mcaddon` packaging are in place. GitHub Actions validates JSON, the stable Script API dependency, dimension definitions, and JavaScript syntax.

- Five predeclared custom void dimensions: `blemmverse:dimension_1` through `blemmverse:dimension_5`, using the current Bedrock 1.26.50 dimension JSON format.
- Vanilla Overworld, Nether, and End are not managed and do not count toward the five-dimension limit.
- Persistent dimension names, enabled/disabled state, and per-dimension spawn points are stored as world dynamic properties.
- Dimension access and teleportation are managed in-game. BV-Core builds a stone-brick landing pad with glass rails before teleporting players into a void dimension.
- Admin access is granted with the `bv.admin` player tag.
- Stable Script API dependency (`@minecraft/server` 2.1.0); no beta APIs or experimental toggles are requested. Minimum Bedrock version: 1.26.50.

## Important Bedrock platform constraint

A behavior pack cannot register arbitrary new dimension types dynamically or create independent world-save folders. The five custom dimension definitions are shipped in this pack. Current JSON-defined custom dimensions use void generation, so BV-Core creates safe landing platforms instead of claiming to generate Overworld terrain. BV-Core can configure and manage those five slots at runtime. The dimensions must be included when the world is created/imported, and the host must support custom dimensions.

## In-game commands

Commands use the `!bv` chat prefix to avoid conflicting with native slash commands:

- 
- 
- 
- 
-  - return to your saved Overworld location
- 
-  (admin)
-  (admin)
-  (alias for )
-  (admin)
-  /  (admin)

Give an administrator the tag with `/tag <player> add bv.admin`.

## Build

GitHub Actions packages the behavior pack as `BV-Core.mcaddon` on pushes to `main` and manual runs. The generated file is attached as a workflow artifact.

## Planned integration

BV-Core is being developed first. BlemmVerse Profile, Lifesteal, and OneBlock will be separate packs/projects and can integrate with Core's dimension identifiers and configuration conventions.


## Destination presets

Create a dimension with automatic slot assignment using:

`/bv:create <type> <dimension name>`

Set the destination type separately with `/bv:type <slot> <type>`. Supported types: `overworld`, `nether`, `end`, `oneblock`, and `lifesteal`.

- Overworld, Nether, and End route to the corresponding vanilla dimension in the current world.
- OneBlock and Lifesteal are reserved integration presets. Their companion add-ons must expose and register their integration before BV-Core can travel to those modes; selecting a preset alone does not install or create those add-ons.

BV-Core automatically assigns the next free internal slot when a dimension is created. BV-Core registers stable namespaced commands (for example `/bv:create overworld My World`, `/bv:list`, `/bv:tp 1`, `/bv:help`). It no longer depends on the pre-release chat interception event.
