---
version: 1
slug: "src-board-tsx"
primary_target: "src/Board.tsx"
related_targets: ["src/Log.tsx","src/Game.tsx"]
---

# Owner-coloured walls

Mode: Operate. Scope: every placed wall on the live board, the replay board, the little turn boards, and the viewer's held wall preview. Generic walls (rules pictures, wall glyph, wall pip, entry mark) stay brass.
Job: read at a glance who built which wall, without opening the record.
Proof: the room's `log` names the seat of every wall; walls are unique by crossing, so the owner is looked up by (x, y). No log (an old server) keeps brass.
Constraints: illegal preview stays error red; the touch crosshair stays brass (guidance, not a wall); Ebony must separate from the walnut groove.

## Direction contract

- THESIS: A wall is a piece its owner put down, made of that seat's material like the pawn, instead of anonymous brass.
- OWN-WORLD: Ivory, Ebony, Vermilion, Celadon fills with a darker (Ebony: lighter maple) rim of the same hue; brass stays the generic wall and the one primary action.
- STORY: The player sees the board, reads each wall's colour against the seats, knows who is blocking whom, and places their own in their colour.
- FIRST VIEWPORT: Unchanged board composition; only wall fills change.
- FORM: extension of the incumbent board; seed: none (pinned) "整面墙用座位色", "全部".
- FINISH: "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
