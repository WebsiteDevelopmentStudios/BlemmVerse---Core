# BV-Core

**BlemmVerse Core** is a Bedrock behavior pack foundation for Realms and Bedrock Dedicated Servers.

## Current design

Current milestone: five custom dimension definitions, safer dimension management commands, and automated `.mcpack` / `.mcaddon` packaging are in place. GitHub Actions validates JSON, the stable Script API dependency, dimension definitions, and JavaScript syntax.

- Five predeclared custom dimensions: `blemmverse:dimension_1` through `blemmverse:dimension_5`.
- Vanilla Overworld, Nether, and End are not managed and do not count toward the five-dimension limit.
- Persistent dimension names, enabled/disabled state, and per-dimension spawn points are stored as world dynamic properties.
- Dimension access and teleportation are managed in-game.
- Admin access is granted with the `bv.admin` player tag.
- Stable Script API dependency; no beta APIs or experimental toggles are requested.

## Important Bedrock platform constraint

A behavior pack cannot register arbitrary new dimension types dynamically or create independent world-save folders. The five custom dimension definitions are shipped in this pack. BV-Core can configure and manage those five slots at runtime. The dimensions must be included when the world is created/imported, and the host must support custom dimensions.

## In-game commands

Commands use the `!bv` chat prefix to avoid conflicting with native slash commands:

- `!bv help`
- `!bv list`
- `!bv info <1-5>`
- `!bv tp <1-5>`
- `!bv spawn`
- `!bv setspawn` (admin)
- `!bv resetspawn <1-5>` (admin)
- `!bv status` (alias for `!bv list`)
- `!bv name <1-5> <name>` (admin)
- `!bv enable <1-5>` / `!bv disable <1-5>` (admin)

Give an administrator the tag with `/tag <player> add bv.admin`.

## Build

GitHub Actions packages the behavior pack as `BV-Core.mcaddon` on pushes to `main` and manual runs. The generated file is attached as a workflow artifact.

## Planned integration

BV-Core is being developed first. BlemmVerse Profile, Lifesteal, and OneBlock will be separate packs/projects and can integrate with Core's dimension identifiers and configuration conventions.
