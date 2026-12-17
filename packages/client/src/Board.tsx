import { useRef } from 'react';
import { homesOf, targetsOf, type GameState, type Pos, type Wall } from '@fenco/engine';
import { cellToModel, cellToView, wallToView } from './view.ts';

export const SEAT_COLORS = ['ivory', 'ebony', 'vermilion', 'celadon'] as const;

export interface BoardProps {
  game: GameState;
  /** Quarter turns that put the viewer's edge at the bottom. */
  turns: number;
  mySeat: number | null;
  selectedPawn: number | null;
  destinations: Pos[];
  pendingMove: { pawn: number; to: Pos } | null;
  pendingWall: { wall: Wall; legal: boolean } | null;
  label: string;
  onCell?: (model: Pos) => void;
  /** Pointer at a point measured in view cells; `down` is true on press, false while dragging. */
  onPoint?: (px: number, py: number, down: boolean) => void;
  onKeyDown?: (e: React.KeyboardEvent) => void;
}

const activate = (fn: () => void) => (e: React.KeyboardEvent) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  e.stopPropagation();
  fn();
};

const GAP = 0.07; // half the groove width, in cells

function wallRect(w: Wall) {
  // A wall spans two cells along its groove, centred on the crossing (x+1, y+1).
  const long = 2 - 2 * GAP;
  const thick = 0.2;
  return w.o === 'h'
    ? { x: w.x + GAP, y: w.y + 1 - thick / 2, width: long, height: thick }
    : { x: w.x + 1 - thick / 2, y: w.y + GAP, width: thick, height: long };
}

export function Board(props: BoardProps) {
  const { game, turns, mySeat, selectedPawn, destinations, pendingMove, pendingWall, onCell, onPoint } = props;
  const { size } = game;
  const svgRef = useRef<SVGSVGElement>(null);
  const pressed = useRef(false);
  const v = (p: Pos) => cellToView(p, size, turns);

  const toCells = (e: React.PointerEvent): { x: number; y: number } | null => {
    const svg = svgRef.current;
    const m = svg?.getScreenCTM();
    if (!svg || !m) return null;
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { x: pt.x, y: pt.y };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const p = toCells(e);
    if (!p) return;
    if (onPoint) {
      pressed.current = true;
      (e.target as Element).setPointerCapture?.(e.pointerId);
      onPoint(p.x, p.y, true);
    } else if (onCell && p.x >= 0 && p.y >= 0 && p.x < size && p.y < size) {
      onCell(cellToModel({ x: Math.floor(p.x), y: Math.floor(p.y) }, size, turns));
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!pressed.current || !onPoint) return;
    const p = toCells(e);
    if (p) onPoint(p.x, p.y, false);
  };
  const release = () => {
    pressed.current = false;
  };

  const homes = game.sides.map((side, seat) => ({ seat, cells: homesOf(side, size, game.config.pawns) }));
  const myTargets = mySeat === null ? [] : targetsOf(game, mySeat);
  const center = (size - 1) / 2;

  return (
    <svg
      ref={svgRef}
      className={`board${onPoint ? ' placing' : ''}${onCell ? ' choosing' : ''}`}
      viewBox={`${-0.32} ${-0.32} ${size + 0.64} ${size + 0.64}`}
      role={onPoint ? 'application' : 'img'}
      aria-label={props.label}
      tabIndex={onPoint ? 0 : undefined}
      onKeyDown={props.onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={release}
      onPointerCancel={release}
    >
      <rect className="board-frame" x={-0.32} y={-0.32} width={size + 0.64} height={size + 0.64} rx={0.32} />
      <rect className="board-bed" x={-0.04} y={-0.04} width={size + 0.08} height={size + 0.08} rx={0.12} />
      {Array.from({ length: size * size }, (_, i) => {
        const x = i % size;
        const y = Math.floor(i / size);
        return <rect key={i} className="cell" x={x + GAP} y={y + GAP} width={1 - 2 * GAP} height={1 - 2 * GAP} rx={0.1} />;
      })}
      {homes.map(({ seat, cells }) =>
        cells.map((c, i) => {
          const p = v(c);
          return <rect key={`h${seat}-${i}`} className={`home seat-${SEAT_COLORS[seat]}`} x={p.x + 0.16} y={p.y + 0.16} width={0.68} height={0.68} rx={0.08} />;
        }),
      )}
      {game.config.mode === 'center' && (
        <g className="goal-center">
          <rect x={center + 0.1} y={center + 0.1} width={0.8} height={0.8} rx={0.12} />
          <path d={`M${center + 0.5} ${center + 0.26} L${center + 0.74} ${center + 0.5} L${center + 0.5} ${center + 0.74} L${center + 0.26} ${center + 0.5} Z`} />
        </g>
      )}
      {myTargets.map((t, i) => {
        const p = v(t);
        return <rect key={`t${i}`} className="my-target" x={p.x + 0.04} y={p.y + 0.04} width={0.92} height={0.92} rx={0.14} />;
      })}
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
      {game.walls.map((w, i) => {
        const r = wallRect(wallToView(w, size, turns));
        return <rect key={`w${i}`} className={`wall${i === game.walls.length - 1 ? ' latest' : ''}`} {...r} rx={0.07} />;
      })}
      {pendingWall && <rect className={`wall preview${pendingWall.legal ? '' : ' illegal'}`} {...wallRect(wallToView(pendingWall.wall, size, turns))} rx={0.07} />}
      {game.pawns.map((ps, seat) =>
        ps.map((pawn, i) => {
          if (!pawn) return null;
          const moved = pendingMove && seat === mySeat && pendingMove.pawn === i;
          const p = v(moved ? pendingMove.to : pawn);
          const classes = ['pawn', `seat-${SEAT_COLORS[seat]}`, seat === game.turn && game.winner === null ? 'to-move' : '', seat === mySeat && selectedPawn === i ? 'selected' : '', game.winner === seat ? 'winner' : ''];
          return (
            <g
              key={`p${seat}-${i}`}
              className={classes.join(' ')}
              style={{ transform: `translate(${p.x + 0.5}px, ${p.y + 0.5}px)` }}
              {...(onCell && seat === mySeat && game.config.pawns === 2 && {
                tabIndex: 0,
                role: 'button',
                'aria-label': `${p.x + 1}, ${size - p.y}`,
                onKeyDown: activate(() => onCell(pawn)),
              })}
            >
              <circle className="pawn-shadow" r={0.34} cy={0.05} />
              <circle className="pawn-body" r={0.33} />
              <circle className="pawn-top" r={0.2} cy={-0.04} />
            </g>
          );
        }),
      )}
      {pendingMove && mySeat !== null && game.pawns[mySeat][pendingMove.pawn] && (() => {
        const from = v(game.pawns[mySeat][pendingMove.pawn]!);
        return <circle className={`ghost seat-${SEAT_COLORS[mySeat]}`} cx={from.x + 0.5} cy={from.y + 0.5} r={0.3} />;
      })()}
    </svg>
  );
}
