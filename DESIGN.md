---
name: 封锁棋 Fenco
description: A light walnut-and-brass board-game interface for a game of walls and races.
colors:
  linen: "oklch(0.955 0.018 82)"
  paper: "oklch(0.985 0.01 85)"
  raised: "oklch(0.925 0.024 78)"
  hairline: "oklch(0.84 0.03 72)"
  divider: "oklch(0.89 0.022 75)"
  ink: "oklch(0.29 0.035 52)"
  ink-2: "oklch(0.46 0.035 58)"
  ink-3: "oklch(0.56 0.03 64)"
  walnut: "oklch(0.47 0.075 50)"
  walnut-lo: "oklch(0.38 0.065 48)"
  groove: "oklch(0.42 0.06 52)"
  maple: "oklch(0.79 0.075 72)"
  brass: "oklch(0.74 0.125 78)"
  brass-hi: "oklch(0.85 0.09 85)"
  brass-lo: "oklch(0.58 0.11 68)"
  ivory: "oklch(0.97 0.018 90)"
  ebony: "oklch(0.3 0.025 50)"
  vermilion: "oklch(0.6 0.17 33)"
  celadon: "oklch(0.66 0.08 170)"
  ebony-wall: "oklch(0.2 0.02 50)"
  error: "oklch(0.53 0.19 27)"
  focus: "oklch(0.55 0.13 250)"
typography:
  display: { fontFamily: "'Noto Serif SC', 'Songti SC', 'STSong', 'SimSun', Georgia, serif", fontWeight: 600 }
  body: { fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', Roboto, sans-serif", fontSize: "15px" }
  title: { fontSize: "13px", fontWeight: 600, letterSpacing: "0.06em" }
  input: { fontSize: "16px" }
  caption: { fontSize: "12px" }
rounded: { sm: "6px", md: "10px", lg: "14px", xl: "20px" }
spacing: { sp-1: "4px", sp-2: "8px", sp-3: "12px", sp-4: "16px", sp-5: "20px", sp-6: "24px", sp-8: "32px", sp-10: "40px" }
---

# Design System: 封锁棋 Fenco

The tokens live in `packages/client/src/style.css` (`:root`). This file is the why; when the two disagree, fix one of them.

## Overview

**Creative North Star: "The Walnut Board"（胡桃木棋盘）.** A wooden board on a linen table by a window: warm, light and quiet. The board is the scene. Everything else is paper laid beside it. Brass is the only metal and the only accent, and it is spent on walls, because walls are the game. Once a seat puts a wall down, the wall is theirs and takes their colour.

What this borrows from coup_online's DESIGN.md is the system, not the look: the type roles and the serif-for-names rule, the 4px spacing scale, radii, the three button levels with the press spring, the seat, the header, the sticky action bar on phones, native modal dialogs, the drawer-like Notice, reduced-motion fades, ≥44px targets, 16px inputs, and writing rules down as Named Rules. Colour, material and ornament are its own. It is light only: no dark theme.

## Colors

- **Neutral (the table and its paper):** Linen is the page; Paper holds seats, panels, the controls and inputs; Raised is the segmented track and hovers; Hairline and Divider draw edges. Text is Ink, with Ink-2 and Ink-3 for secondary and tertiary text. All of these are warm (hue 50–85): there is no neutral grey anywhere.
- **Board materials:** Walnut frames the board and marks whose turn it is on a seat; Groove is the channel between cells; Maple is the cells. Walnut-lo is the serif title colour.
- **Brass:** the wall as an idea (the rules pictures, the wall glyph and pip, the entry mark, the touch crosshair, and any placed wall whose owner the record doesn't name), the one primary button (a Brass-hi → Brass → Brass-lo gradient with a 1px light top edge), the winner's ring, the focus border of an input, your own goal outline, and the centre goal.
- **Pawn identities:** Ivory, Ebony, Vermilion and Celadon belong to seats 1–4 in join order. They appear only on that seat's pawn, its goal edge (every square tinted; a corner square shared by two goal edges is split along its diagonal; in centre mode the start square is tinted instead), its swatch and the walls it placed, never on buttons or text. A placed wall is filled with its seat's colour and rimmed in a darker shade of it; Ebony, too close to the groove it sits in, is cut darker than its pawn and rimmed in Ivory instead. Your own wall preview is your colour at 90% with a dashed edge, so it reads as yours and only the dashes say it isn't down; an illegal one empties to a dashed Error outline, so a Vermilion seat's own wall never reads as an error.
- **Semantic:** Error for errors, an illegal wall preview and your last 10 seconds. Focus (a cool blue, the one cold colour) is reserved for keyboard focus rings, so focus never reads as brass.

### Named Rules
**The Brass Is Walls Rule.** Brass means the wall as an idea, or the single thing you should press now. A wall on the board belongs to whoever placed it and wears their colour. Brass never decorates. A screen has at most one brass button. In the lobby that is Start, and on the entry it is Solo.

**The Pawn Colours Stay on the Board Rule.** A pawn colour marks a seat: its pawn, goal edge, swatch and walls. A vermilion button is not a seat.

**The Show, Don't Label Rule.** If the board can draw it, the board draws it. Choices that are things on the board (head count, goal) are pictures of the board, walls in hand are a brass pip with a number, the rules are board pictures with one line each, and a turn's options are the lit square and the wall in a groove. No heading sits on a control that already shows what it is, and nothing gets a subtitle or a label above it. Words stay where a picture can't carry them: names, state ("轮到你", "离线"), errors, and actions with consequences. Every picture still carries its name for screen readers (`aria-label`).

## Typography

The display serif (system Songti / Noto Serif SC when installed) is used for the product title, the masthead, the result line at game over and the rules heading. Everything else is in the system sans. Nicknames are never serif. Body text is 15px, input text 16px (iOS zooms anything smaller), titles and labels 13px/600 tracked 0.06em, and 12px only for seat meta lines.

shortcut: no self-hosted serif subset yet (coup ships one); the title falls back to the platform's Song face. Add a subset when the strings settle.

## Layout

A single centred column, max 640px: header → seats → board → controls. **The board is seen from your chair**: it is rotated so your edge is at the bottom, whatever seat you hold (`src/view.ts`). The board is square and as wide as the column, but never taller than the viewport minus the seats and controls (`100dvh − 300px`). The controls are a sticky bottom sheet (20px top radius, floating shadow) that honours the safe area. It holds one row: a short prompt ("轮到你") on the left, and on the right the legend: the step pictogram and the wall pictogram, each with one word, and their keycaps (arrow cluster, H, V) only where there is a hover pointer. There is no mode switch and no Confirm: a tap on a lit square steps, and a tap (or a press released) on a groove between squares drops the wall.

Entry: the masthead (serif, 48–76px), the entry mark (200px), then a 360px form column. No subtitle. Lobby: a left-aligned 520px column. The room code leads at 40px bold in a brass-lo hairline frame with no label over it. Beside it the host alone sees a small segmented switch in words, 私密 / 公开 (a picture can't say it), named 快速加入 for screen readers; where the line is too narrow it wraps under the code. Invite actions sit under them, then the roster as four chairs (empty ones dashed, the host's first empty one is "+ 电脑"), then the goal pictures and the start button. Start keeps both of its labels in one cell, so its width never changes.

Inside the Bilibili app the platform's safe area replaces `env(safe-area-inset-*)` on all four sides (`--safe-*`, set from the SDK; coup ADR 0019).

## Elevation & Depth

Flat by default. Depth on the board comes from material: walnut frame, darker groove, lighter cells, and pawns with a soft drop and a top sheen. Shadows mark only what floats: the controls sheet, a Notice, an open dialog.

## Components

- **Buttons:** 10px radius, 10px 18px padding, ≥44px tall. Primary is brass. Default is Paper with a hairline. Ghost is transparent with Ink-2 text. Text has no box. Pressing sinks 1px and scales to 0.97 in 70ms, then springs back over 280ms. Hover looks sit inside `@media (hover: hover)`: on a touch screen a tapped button would keep them until the next tap.
- **Segmented switch:** a Raised track with a Paper thumb, used for players and goal. Its options are pictures (pawn swatches for the head count, a 5×5 board picture for the goal); unselected pictures sit at 50%. No visible heading; the group and each option are named for screen readers.
- **Board pictures** (`src/Pictures.tsx`): `Mini` draws a few cells with the board's own classes (frame, groove, maple, goal tints, dots, walls, an illegal wall in error red, pawns). Used for the goal switch, the waiting line in the lobby and the rules. Pictograms: the step glyph (a cell with a dot), the wall glyph (four cells with a brass wall), the wall pip, the arrow-key cluster, and `kbd` keycaps.
- **Icons:** one 24px grid, 1.75 stroke, round ends, currentColor: moves (a dotted list, shown only during a game), clock (a turn the computer played after time ran out), prev / next (chevrons), play (filled) and pause, rules (question mark), sound and mute, close (remove a player), plus (add a computer), host (crown). Icon buttons are 44px square with no box until hover.
- **Behind a dialog** the page stays where it was and doesn't scroll until the last one closes.
- **Copying by hand:** when the clipboard is refused, the text (the invite link under its actions, the record in the replay) appears selected in a box.
- **Seat:** a Paper card, 14px radius, showing the swatch, the name, a brass wall pip with the walls left (and any wins), and the countdown. A computer to move shows 思考中 in Ink-2 at the right of that line, with three small dots that brighten in turn (held still under reduced motion), and the prompt reads "电脑 1 · 困难 思考中…". The seat to move gets a Walnut border and ring; the winner's is Brass-lo. A seat that is out fades to 50%.
- **Your clock over the table:** the countdown lives on the seat. The rules and the replay cover the seats, so while your own clock runs their heading row carries it too, as a walnut chip (轮到你 32s) at the right, turning Error in the last 10 seconds like the one on the seat. It drops in when your turn comes and moves nothing else; someone else's clock never shows there. A narrow English replay keeps only the seconds. The rules' heading stays put while they scroll, so the clock stays in view.
- **Board:** cells with a 0.07-cell groove. Home squares carry their seat's tint. Your goal squares get a dashed brass outline. Each placed wall wears its owner's colour, looked up in the record by its crossing. Legal destinations are small walnut dots that pop in. A pending move leaves a dashed ghost at the old square.
- **Dialogs:** native `<dialog>`, Paper, 20px radius, 24px padding, over a warm blurred scrim. Rules are five rows, each one or two board pictures (64px tall) beside one line, then a small footnote for board sizes and timers; they go full screen at 768px and below. Escape, a scrim click or, during a game, the phone's Back closes them; Back with none open asks before leaving, like 离开.
- **Replay（棋谱）:** the header's moves icon opens it during a game: full screen at 768px and below, a 640px dialog above. From the top: the serif heading with 复制文字 (a ghost button that copies the record as numbered lines, with the coordinate note, so it can be pasted anywhere; if the clipboard is refused, the text appears selected in a box to copy by hand) and close; the real board, drawn from your chair, showing the table before the chosen turn, where pawns slide as you step and the move that led here leaves a dashed ghost; the swatch and name of who just moved (a clock if the computer played it after time ran out, a tag for a pass or a seat leaving) with the turn count `2/6`; a scrubber (walnut fill on a Raised track, walnut thumb with a Paper ring); prev, play/pause (the screen's one brass button, a 56px circle) and next; then a strip of little boards, one per turn, where tapping one jumps to it and the current one has a walnut ring. On a phone everything you press sits together at the bottom under the thumb. Play steps every 0.9 s (the computer's pace) and stops at the end; playing from the end starts over. At the end it follows the live game. Keys: ← → step, Home / End, Space plays. It opens on the latest turn with focus on itself.
- **Little turn boards:** each is the table that turn left, seen from your chair, with no coordinates, names or numbers: every wall in its owner's colour, that turn's at full strength with its rim over the older ones (the colour mixed 70% into maple, no rim), the mover's pawn at full strength over the others (40%), and a dashed Ink ghost where a step began or where a seat that left stood. At this size grooves fall to 30% groove in maple, walls are drawn 0.42 of a square thick and pawns get a darker rim, or the board turns to graph paper and the brass disappears. A timed-out turn carries the clock on a Paper badge; only a pass (跳过) and a seat leaving (出局) get a word, on a Paper chip. Each board's words are its accessible name.
- **Victory picture（战绩图）:** a quiet default button beside 再来一局 opens a 480px dialog with a preview and its actions (share, or save where there is no share, is the brass one). The picture (`src/Victory.tsx`, 1080px wide, on Linen) is mostly the board: the result in the serif above, then the real board from the winner's chair with their path as small Walnut-lo dots under the walls, the seats as cards two to a row (the winner's rimmed in Brass-lo), and the product name in the serif opposite the turn count and date. Names shrink to fit, never truncate. It carries the tokens as hex, since a picture can't read the stylesheet; a test keeps them in step.
- **Notice:** an Ink (or Error) bar at the top that drops in. Used for errors, "reconnecting", "updating" and why you are no longer in a room. It leaves after 4 s in view, except reconnecting and updating, which stay until that is over. In a room, reconnecting shows at once and every control that needs the server is disabled with it (the lit squares and the legend go, and the prompt reads 等待重连); on the entry it waits 2 s. A room code that leads nowhere is said in 14px Error under the code field, not in a Notice.

## Motion

Pawns slide to their new square over 260ms (ease-out). The latest wall fades in, destinations pop, and the masthead, mark and form rise 12px in sequence on load. The entry's one moment: once the mark has risen, its brass wall slots in between the two pawns (scaling out from its centre, 620ms). With reduced motion, every movement becomes a 120ms fade and transitions stop.

## Sound

Procedural Web Audio only (`src/sound.ts`): a wood knock for a move, a low thunk for a wall, a short brass arpeggio for a win, a soft ping when your turn comes. There is a toggle in the header (the speaker icon), and no music.
