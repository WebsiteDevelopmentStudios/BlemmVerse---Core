# Cheap Webs

Standalone Bedrock behavior pack stored alongside BV-Core.

## Features
- Shapeless recipe: 2 string crafts 1 cobweb.
- Per-player cobweb output setting: `/cheapwebs:web-craft <1-9>`. The recipe's base output is one; the script grants the configured additional amount after crafting.
- Secret Ender Pearl stasis: cast a fishing rod onto a pressure plate beside water with an Ender Pearl nearby, then cast again later in the pearl's dimension to teleport to its recorded position.
- Floating text: `/cheapwebs:floating <title> [scoreboard-name]`.

## Notes
- Commands use Bedrock's namespaced custom-command format.
- Floating text is represented by an invisible armor stand with a name tag.
- Stasis records the pearl's position and dimension as player dynamic data.
- The fishing-hook collision and pearl behavior should be tested on the target Dedicated Server build. Vanilla Ender Pearl collision behavior may vary by server version.
