import type { Mode, Wall } from '@fenco/engine';
import { SEAT_COLORS } from './Board.tsx';

// Small pieces of the real board, drawn with the board's own classes, so a picture explains a rule in the board's own terms.

export const GAP = 0.07;

type Cell = [x: number, y: number];
type Piece = [x: number, y: number, seat: number];

interface MiniProps {
  w: number;
  h: number;
  pawns?: Piece[];
  walls?: (Wall & { bad?: boolean })[];
  dots?: Cell[];
  tints?: Piece[];
  centre?: boolean;
  label?: string;
}

export function Mini({ w, h, pawns = [], walls = [], dots = [], tints = [], centre, label }: MiniProps) {
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  return (
    <svg className="mini" viewBox={`-0.32 -0.32 ${w + 0.64} ${h + 0.64}`} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <rect className="board-frame" x={-0.32} y={-0.32} width={w + 0.64} height={h + 0.64} rx={0.32} />
      <rect className="board-bed" x={-0.04} y={-0.04} width={w + 0.08} height={h + 0.08} rx={0.12} />
      {Array.from({ length: w * h }, (_, i) => (
        <rect key={i} className="cell" x={(i % w) + GAP} y={Math.floor(i / w) + GAP} width={1 - 2 * GAP} height={1 - 2 * GAP} rx={0.1} />
      ))}
      {tints.map(([x, y, seat]) => (
        <rect key={`t${x},${y}`} className={`goal-tint seat-${SEAT_COLORS[seat]}`} x={x + GAP} y={y + GAP} width={1 - 2 * GAP} height={1 - 2 * GAP} rx={0.1} />
      ))}
      {centre && (
        <g className="goal-center">
          <rect x={cx + 0.1} y={cy + 0.1} width={0.8} height={0.8} rx={0.12} />
          <path d={`M${cx + 0.5} ${cy + 0.26} L${cx + 0.74} ${cy + 0.5} L${cx + 0.5} ${cy + 0.74} L${cx + 0.26} ${cy + 0.5} Z`} />
        </g>
      )}
      {dots.map(([x, y]) => <circle key={`d${x},${y}`} className="mini-dot" cx={x + 0.5} cy={y + 0.5} r={0.17} />)}
      {walls.map((wall) => (
        <rect key={`w${wall.x},${wall.y},${wall.o}`} className={`wall${wall.bad ? ' preview illegal' : ''}`} {...wallRect(wall)} rx={0.07} />
      ))}
      {pawns.map(([x, y, seat]) => (
        <g key={`p${seat}`} className={`pawn seat-${SEAT_COLORS[seat]}`} transform={`translate(${x + 0.5} ${y + 0.5})`}>
          <circle className="pawn-shadow" r={0.34} cy={0.05} />
          <circle className="pawn-body" r={0.33} />
          <circle className="pawn-top" r={0.2} cy={-0.04} />
        </g>
      ))}
    </svg>
  );
}

function wallRect(w: Wall) {
  const long = 2 - 2 * GAP;
  const thick = 0.2;
  return w.o === 'h'
    ? { x: w.x + GAP, y: w.y + 1 - thick / 2, width: long, height: thick }
    : { x: w.x + 1 - thick / 2, y: w.y + GAP, width: thick, height: long };
}

/** Where pawns are headed: the facing edge, or the centre square. */
export function GoalPicture({ mode, label }: { mode: Mode; label?: string }) {
  const pawns: Piece[] = [[2, 4, 0], [0, 2, 2]];
  if (mode === 'center') return <Mini w={5} h={5} pawns={pawns} centre label={label} />;
  const tints: Piece[] = [
    ...[0, 1, 2, 3, 4].map((x): Piece => [x, 0, 0]),
    ...[1, 2, 3, 4].map((y): Piece => [4, y, 2]),
  ];
  return <Mini w={5} h={5} pawns={pawns} tints={tints} label={label} />;
}

/** A head count as pawns, in seat order. */
export function PawnRow({ n }: { n: number }) {
  return (
    <span className="pawn-row" aria-hidden="true">
      {SEAT_COLORS.slice(0, n).map((c) => <span key={c} className={`swatch seat-${c}`} />)}
    </span>
  );
}

/** The two things a turn can be, as the board shows them: a lit square, and a wall in a groove. */
export function StepGlyph() {
  return (
    <svg className="glyph" viewBox="0 0 20 20" aria-hidden="true">
      <rect className="glyph-cell" x="1" y="1" width="18" height="18" rx="3" />
      <circle className="mini-dot" cx="10" cy="10" r="3.6" />
    </svg>
  );
}

export function WallGlyph({ o = 'h' }: { o?: 'h' | 'v' }) {
  return (
    <svg className="glyph" viewBox="0 0 20 20" aria-hidden="true" style={o === 'v' ? { transform: 'rotate(90deg)' } : undefined}>
      {[[1, 1], [11, 1], [1, 11], [11, 11]].map(([x, y]) => <rect key={`${x},${y}`} className="glyph-cell" x={x} y={y} width="8" height="8" rx="1.6" />)}
      <rect className="wall" x="0.6" y="8.7" width="18.8" height="2.6" rx="1.2" />
    </svg>
  );
}

/** Walls in hand, beside a seat. */
export function WallPip() {
  return <svg className="wall-pip" viewBox="0 0 14 6" aria-hidden="true"><rect className="wall" x="0.5" y="1" width="13" height="4" rx="1.6" /></svg>;
}

/** The four arrow keys, as keycaps. */
export function ArrowKeys() {
  // Each cap: its corner, and the way its chevron points.
  const caps: [number, number, number, number][] = [[7, 0, 0, -1], [0, 7, -1, 0], [7, 7, 0, 1], [14, 7, 1, 0]];
  return (
    <svg className="keys" viewBox="-0.5 -0.5 21.4 14.4" aria-hidden="true">
      {caps.map(([x, y, dx, dy]) => {
        const cx = x + 3.2;
        const cy = y + 3.2;
        // Tip at the pointing side, arms 1.6 either side across it.
        const tip = `${cx + dx * 0.9} ${cy + dy * 0.9}`;
        const a = `${cx - dx * 0.7 + dy * 1.6} ${cy - dy * 0.7 + dx * 1.6}`;
        const b = `${cx - dx * 0.7 - dy * 1.6} ${cy - dy * 0.7 - dx * 1.6}`;
        return (
          <g key={`${x},${y}`}>
            <rect className="keycap" x={x} y={y} width="6.4" height="6.4" rx="1.4" />
            <path className="keycap-mark" d={`M${a} L${tip} L${b}`} />
          </g>
        );
      })}
    </svg>
  );
}

// Interface icons: one 24px grid, 1.75 stroke, round ends.
export function Icon({ name }: { name: 'rules' | 'log' | 'clock' | 'prev' | 'next' | 'play' | 'pause' | 'sound' | 'mute' | 'close' | 'host' | 'plus' }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      {name === 'rules' && <><circle cx="12" cy="12" r="9" /><path d="M9.6 9.4a2.5 2.5 0 1 1 3.4 2.3c-.7.3-1 .8-1 1.5v.6" /><circle className="fill" cx="12" cy="16.9" r="1.1" /></>}
      {name === 'log' && <><path d="M9.5 7h10M9.5 12h10M9.5 17h10" /><circle className="fill" cx="5" cy="7" r="1.1" /><circle className="fill" cx="5" cy="12" r="1.1" /><circle className="fill" cx="5" cy="17" r="1.1" /></>}
      {name === 'clock' && <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>}
      {name === 'prev' && <path d="M14.5 6.5L9 12l5.5 5.5" />}
      {name === 'next' && <path d="M9.5 6.5L15 12l-5.5 5.5" />}
      {name === 'play' && <path className="fill" d="M8.5 6.2v11.6a.8.8 0 0 0 1.2.7l9.3-5.8a.8.8 0 0 0 0-1.4L9.7 5.5a.8.8 0 0 0-1.2.7z" />}
      {name === 'pause' && <path d="M9 6.5v11M15 6.5v11" />}
      {(name === 'sound' || name === 'mute') && <path d="M4 9.5h3.2L12 5.5v13l-4.8-4H4z" />}
      {name === 'sound' && <><path d="M15.5 9a4 4 0 0 1 0 6" /><path d="M18 6.5a7.6 7.6 0 0 1 0 11" /></>}
      {name === 'mute' && <path d="M16 9.5l5 5M21 9.5l-5 5" />}
      {name === 'close' && <path d="M7 7l10 10M17 7L7 17" />}
      {name === 'plus' && <path d="M12 6v12M6 12h12" />}
      {name === 'host' && <path d="M4.5 17.5h15M5 15l-1-8 4.5 3.5L12 5l3.5 5.5L20 7l-1 8z" />}
    </svg>
  );
}
