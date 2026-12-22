import { useRef } from 'react';
import { homeOf, targetsOf, type GameState, type Pos, type Wall } from '@fenco/engine';
import { wallKey } from './log.ts';
import { cellToModel, cellToView, wallToView } from './view.ts';

export const SEAT_COLORS = ['ivory', 'ebony', 'vermilion', 'celadon'] as const;

/** ` seat-<colour>` for a seat, or nothing when there is none (a wall nobody owns stays brass). */
export const seatClass = (seat: number | undefined) => (seat === undefined ? '' : ` seat-${SEAT_COLORS[seat]}`);

export interface BoardProps {
  game: GameState;
  /** Quarter turns that put the viewer's edge at the bottom. */
  turns: number;
  mySeat: number | null;
  /** The viewer's pawn is the one about to move. */
  selected: boolean;
  destinations: Pos[];
  pendingMove: Pos | null;
  pendingWall: { wall: Wall; legal: boolean } | null;
  /** Who placed each wall, by `wallKey`; a wall with no owner is drawn in brass. */
  owners?: ReadonlyMap<string, number>;
  /** The pending wall is under a finger: draw a crosshair through it out to the frame, so it shows past the fingertip. */
  aim?: boolean;
  label: string;
  /** Where a seat's pawn stood before the turn being shown (replay), drawn as a ghost. */
  trail?: { seat: number; from: Pos } | null;
  /** The squares a pawn has walked, drawn as one line under the walls (the victory picture). */
  path?: readonly Pos[];
  onCell?: (model: Pos) => void;
  /** Pointer at a point measured in view cells: a mouse hovering, a press, or a drag while pressed. */
  onPoint?: (px: number, py: number, phase: 'hover' | 'press' | 'drag', touch: boolean) => void;
  /** Another finger tapped the board while the press that started on it is still down. */
  onSecondTap?: () => void;
  /** The press that started on the board ends here. */
  onRelease?: (px: number, py: number) => void;
  /** A hovering mouse left the board. */
  onLeave?: () => void;
  /** The browser cancelled the press that started on the board; no release will follow. */
  onCancel?: () => void;
}

const activate = (fn: () => void) => (e: React.KeyboardEvent) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  e.stopPropagation();
  fn();
};

const GAP = 0.07; // half the groove width, in cells

type GoalShape = { key: string; seat: number; rect?: { x: number; y: number }; points?: string };

/** Each seat's goal squares in view coordinates, tinted in its colour. A corner square shared by two goal
 *  edges is split along the diagonal through the board corner, each half touching its own edge. */
function goalShapes(game: GameState, size: number, view: (p: Pos) => Pos): GoalShape[] {
  const owners = new Map<string, number[]>();
  game.sides.forEach((_, seat) => {
    if (game.out[seat]) return;
    for (const c of targetsOf(game, seat).map(view)) {
      const k = `${c.x},${c.y}`;
      owners.set(k, [...(owners.get(k) ?? []), seat]);
    }
  });
  const lo = GAP;
  const hi = 1 - GAP;
  const shapes: GoalShape[] = [];
  for (const [k, seats] of owners) {
    const [x, y] = k.split(',').map(Number);
    if (seats.length === 1) {
      shapes.push({ key: k, seat: seats[0], rect: { x, y } });
      continue;
    }
    // Outer corner O sits on the board corner; inner corner I is opposite it.
    const ox = x === size - 1 ? hi : lo;
    const oy = y === size - 1 ? hi : lo;
    const ix = lo + hi - ox;
    const iy = lo + hi - oy;
    for (const seat of seats.slice(0, 2)) {
      const edgeCell = targetsOf(game, seat).map(view).find((c) => c.x !== x || c.y !== y)!;
      // The seat's edge runs horizontally when its other goal squares share this row.
      const horizontal = edgeCell.y === y;
      const p = horizontal ? { x: ix, y: oy } : { x: ox, y: iy };
      const pts = [[ox, oy], [p.x, p.y], [ix, iy]].map(([a, b]) => `${x + a},${y + b}`).join(' ');
      shapes.push({ key: `${k}-${seat}`, seat, points: pts });
    }
  }
  return shapes;
}

function wallRect(w: Wall) {
  // A wall spans two cells along its groove, centred on the crossing (x+1, y+1).
  const long = 2 - 2 * GAP;
  const thick = 0.2;
  return w.o === 'h'
    ? { x: w.x + GAP, y: w.y + 1 - thick / 2, width: long, height: thick }
    : { x: w.x + 1 - thick / 2, y: w.y + GAP, width: thick, height: long };
}

export function Board(props: BoardProps) {
  const { game, turns, mySeat, selected, destinations, pendingMove, pendingWall, aim, onCell, onPoint, onSecondTap, onRelease, onLeave, onCancel } = props;
  const { size } = game;
  const svgRef = useRef<SVGSVGElement>(null);
  const pressed = useRef<number | null>(null); // the pointer whose press started on the board; others only tap
  const v = (p: Pos) => cellToView(p, size, turns);

  const toCells = (e: React.PointerEvent): { x: number; y: number } | null => {
    const svg = svgRef.current;
    const m = svg?.getScreenCTM();
    if (!svg || !m) return null;
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { x: pt.x, y: pt.y };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (pressed.current !== null) {
      // A second finger while the first is still down: a tap that turns what the first one holds.
      if (e.pointerId !== pressed.current) onSecondTap?.();
      return;
    }
    const p = toCells(e);
    if (!p) return;
    if (onPoint) {
      pressed.current = e.pointerId;
      (e.target as Element).setPointerCapture?.(e.pointerId);
      onPoint(p.x, p.y, 'press', e.pointerType !== 'mouse');
    } else if (onCell && p.x >= 0 && p.y >= 0 && p.x < size && p.y < size) {
      onCell(cellToModel({ x: Math.floor(p.x), y: Math.floor(p.y) }, size, turns));
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!onPoint) return;
    const dragging = pressed.current !== null;
    if (dragging ? e.pointerId !== pressed.current : e.pointerType !== 'mouse') return;
    const p = toCells(e);
    if (p) onPoint(p.x, p.y, dragging ? 'drag' : 'hover', e.pointerType !== 'mouse');
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (e.pointerId !== pressed.current) return;
    pressed.current = null;
    const p = toCells(e);
    if (p) onRelease?.(p.x, p.y);
  };
  const cancel = (e: React.PointerEvent) => {
    if (e.pointerId !== pressed.current) return;
    pressed.current = null;
    onCancel?.();
  };

  // Goal edges carry their seat's colour; in centre mode the shared centre is the goal, so the start squares do instead.
  const goals = game.config.mode === 'opposite' ? goalShapes(game, size, v) : [];
  const homes = game.config.mode === 'center' ? game.sides.map((side) => v(homeOf(side, size))) : [];
  // The viewer's goal: one outline around the far edge (or the centre square).
  const goal = mySeat === null ? [] : targetsOf(game, mySeat).map(v);
  const goalBox = goal.length ? {
    x: Math.min(...goal.map((p) => p.x)), y: Math.min(...goal.map((p) => p.y)),
    w: Math.max(...goal.map((p) => p.x)) - Math.min(...goal.map((p) => p.x)) + 1,
    h: Math.max(...goal.map((p) => p.y)) - Math.min(...goal.map((p) => p.y)) + 1,
  } : null;
  const center = (size - 1) / 2;
  // A crosshair out over the frame on all four sides: a thin line along the wall's groove, and across it a band as wide
  // as the wall is long. Seen past the fingertip, the line gives the orientation and the band the wall's two squares.
  const held = aim && pendingWall ? wallToView(pendingWall.wall, size, turns) : null;
  const OVER = 0.32; // the frame's width
  const aimShapes = held && (held.o === 'h'
    ? { line: { x1: -OVER, y1: held.y + 1, x2: size + OVER, y2: held.y + 1 },
        band: { x: held.x + GAP, y: -OVER, width: 2 - 2 * GAP, height: size + 2 * OVER } }
    : { line: { x1: held.x + 1, y1: -OVER, x2: held.x + 1, y2: size + OVER },
        band: { x: -OVER, y: held.y + GAP, width: size + 2 * OVER, height: 2 - 2 * GAP } });

  return (
    <svg
      ref={svgRef}
      className={`board${onCell ? ' choosing' : ''}`}
      viewBox={`${-0.32} ${-0.32} ${size + 0.64} ${size + 0.64}`}
      role="img"
      aria-label={props.label}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={cancel}
      onPointerLeave={() => { if (pressed.current === null) onLeave?.(); }}
    >
      <rect className="board-frame" x={-0.32} y={-0.32} width={size + 0.64} height={size + 0.64} rx={0.32} />
      <rect className="board-bed" x={-0.04} y={-0.04} width={size + 0.08} height={size + 0.08} rx={0.12} />
      {Array.from({ length: size * size }, (_, i) => {
        const x = i % size;
        const y = Math.floor(i / size);
        return <rect key={i} className="cell" x={x + GAP} y={y + GAP} width={1 - 2 * GAP} height={1 - 2 * GAP} rx={0.1} />;
      })}
      {goals.map((g) => g.rect
        ? <rect key={g.key} className={`goal-tint seat-${SEAT_COLORS[g.seat]}`} x={g.rect.x + GAP} y={g.rect.y + GAP} width={1 - 2 * GAP} height={1 - 2 * GAP} rx={0.1} />
        : <polygon key={g.key} className={`goal-tint seat-${SEAT_COLORS[g.seat]}`} points={g.points} />)}
      {homes.map((p, seat) => (
        <rect key={`h${seat}`} className={`home seat-${SEAT_COLORS[seat]}`} x={p.x + 0.16} y={p.y + 0.16} width={0.68} height={0.68} rx={0.08} />
      ))}
      {game.config.mode === 'center' && (
        <g className="goal-center">
          <rect x={center + 0.1} y={center + 0.1} width={0.8} height={0.8} rx={0.12} />
          <path d={`M${center + 0.5} ${center + 0.26} L${center + 0.74} ${center + 0.5} L${center + 0.5} ${center + 0.74} L${center + 0.26} ${center + 0.5} Z`} />
        </g>
      )}
      {goalBox && <rect className="my-target" x={goalBox.x + 0.04} y={goalBox.y + 0.04} width={goalBox.w - 0.08} height={goalBox.h - 0.08} rx={0.14} />}
      {destinations.map((d) => {
        const p = v(d);
        return (
          <circle
            key={`d${d.x}-${d.y}`}
            className="destination"
            cx={p.x + 0.5}
            cy={p.y + 0.5}
            r={0.17}
            tabIndex={0}
            role="button"
            aria-label={`${p.x + 1}, ${size - p.y}`}
            onKeyDown={activate(() => onCell?.(d))}
          />
        );
      })}
      {aimShapes && (
        <g className={`aim${pendingWall!.legal ? '' : ' illegal'}`}>
          <rect className="aim-band" {...aimShapes.band} />
          <line className="aim-line" {...aimShapes.line} />
        </g>
      )}
      {props.path && <polyline className="path" points={props.path.map(v).map((p) => `${p.x + 0.5},${p.y + 0.5}`).join(' ')} />}
      {game.walls.map((w, i) => {
        const r = wallRect(wallToView(w, size, turns));
        return <rect key={`w${i}`} className={`wall${seatClass(props.owners?.get(wallKey(w)))}${i === game.walls.length - 1 ? ' latest' : ''}`} {...r} rx={0.07} />;
      })}
      {pendingWall && <rect className={`wall preview${seatClass(mySeat ?? undefined)}${pendingWall.legal ? '' : ' illegal'}`} {...wallRect(wallToView(pendingWall.wall, size, turns))} rx={0.07} />}
      {game.pawns.map((pawn, seat) => {
        if (!pawn) return null;
        const moved = pendingMove && seat === mySeat;
        const p = v(moved ? pendingMove : pawn);
        const classes = ['pawn', `seat-${SEAT_COLORS[seat]}`, seat === game.turn && game.winner === null ? 'to-move' : '', seat === mySeat && selected ? 'selected' : '', game.winner === seat ? 'winner' : ''];
        return (
          <g key={`p${seat}`} className={classes.join(' ')} style={{ transform: `translate(${p.x + 0.5}px, ${p.y + 0.5}px)` }}>
            <circle className="pawn-shadow" r={0.34} cy={0.05} />
            <circle className="pawn-body" r={0.33} />
            <circle className="pawn-top" r={0.2} cy={-0.04} />
          </g>
        );
      })}
      {props.trail && (() => {
        const from = v(props.trail.from);
        return <circle className={`ghost seat-${SEAT_COLORS[props.trail.seat]}`} cx={from.x + 0.5} cy={from.y + 0.5} r={0.3} />;
      })()}
      {pendingMove && mySeat !== null && game.pawns[mySeat] && (() => {
        const from = v(game.pawns[mySeat]!);
        return <circle className={`ghost seat-${SEAT_COLORS[mySeat]}`} cx={from.x + 0.5} cy={from.y + 0.5} r={0.3} />;
      })()}
    </svg>
  );
}
