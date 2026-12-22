import { useEffect, useMemo, useRef, useState } from 'react';
import type { Pos, Wall } from '@fenco/engine';
import type { RoomView } from '@fenco/shared';
import { Board, SEAT_COLORS, seatClass } from './Board.tsx';
import { copyText, selectAll } from './clipboard.ts';
import { seatName, viewpoint } from './Game.tsx';
import type { Strings } from './i18n.ts';
import { entryLine, recordText, replay, stateAt, wallKey, wallOwners, type Frame } from './log.ts';
import { GAP, Icon } from './Pictures.tsx';
import { TurnClock } from './turnAlert.tsx';
import { cellToView, wallToView } from './view.ts';

/** One turn a second while playing, the pace the computer plays at. */
const STEP_MS = 900;

/** The replay: the game so far on the full board, seen from your chair, stepped through or played back,
 *  with every turn as a little board underneath to jump to, and the whole record to copy as text.
 *  Index n shows the board before turn n+1: 0 is the start, the last is the game as it stands. */
export function Replay({ room, me, t, clock, onClose }: { room: RoomView; me: string; t: Strings; clock: number | null; onClose: () => void }) {
  const game = room.game!;
  const log = room.log ?? []; // a server from before the record sends none
  const { view } = viewpoint(room, me);
  const mySeat = room.local ? -1 : view; // a shared device has no goal of its own to outline
  const turns = view >= 0 ? game.sides[view] : 0;
  const frames = useMemo(() => replay(log, game), [log, game.sides, game.size]);
  const owners = useMemo(() => wallOwners(log), [log]);
  const n = frames.length;
  const name = (seat: number) => seatName(room, seat, me, t);

  const [index, setIndex] = useState(n);
  const [playing, setPlaying] = useState(false);
  // At the end it follows the live game; anywhere else it stays put. A new game starts the record again.
  const lastN = useRef(n);
  useEffect(() => {
    const was = lastN.current;
    lastN.current = n;
    setIndex((i) => (i === was || i > n ? n : i));
  }, [n]);
  useEffect(() => {
    if (!playing) return;
    if (index >= n) return setPlaying(false);
    const id = setTimeout(() => setIndex((i) => Math.min(n, i + 1)), STEP_MS);
    return () => clearTimeout(id);
  }, [playing, index, n]);

  const go = (i: number) => {
    setPlaying(false);
    setIndex(Math.max(0, Math.min(n, i)));
  };
  const toggle = () => {
    if (!playing && index >= n) setIndex(0); // played to the end: play again from the start
    setPlaying(!playing);
  };

  const shown = useMemo(() => stateAt(game, frames, index), [game, frames, index]);
  const last = index > 0 ? frames[index - 1] : null; // the turn that led to this board
  const trail = last && (last.entry.type === 'move' || last.entry.type === 'forfeit') && last.from ? { seat: last.entry.seat, from: last.from } : null;
  const said = last ? entryLine(last.entry, index, name(last.entry.seat), game.size, turns, t) : t.logStart;

  const strip = useRef<HTMLOListElement>(null);
  useEffect(() => {
    strip.current?.querySelector('[aria-current="step"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); // returns a promise in newer browsers: not a cleanup
  }, [index]);

  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState<string | null>(null); // the clipboard refused: the text to copy by hand
  const copy = async (e: React.MouseEvent) => {
    const text = recordText(log, game, turns, name, t);
    setManual(null); // a second try puts the box back with its text selected again
    if (!(await copyText(text, e.currentTarget))) return setManual(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // ← → step, Home / End jump, Space plays; a focused slider, text box or button keeps its own keys.
  const onKey = (e: React.KeyboardEvent) => {
    const el = e.target as HTMLElement;
    if (el.closest('input, textarea') || ((e.key === ' ' || e.key === 'Enter') && el.closest('button'))) return;
    const act: Record<string, () => void> = { ArrowLeft: () => go(index - 1), ArrowRight: () => go(index + 1), Home: () => go(0), End: () => go(n), ' ': toggle };
    if (!act[e.key]) return;
    e.preventDefault();
    act[e.key]();
  };

  return (
    // The dialog's own focusing picks this (a DOM autofocus; React's autoFocus would lose to showModal), so the arrow keys and Space work at once.
    <div className="replay-body" onKeyDown={onKey} tabIndex={-1} ref={(el) => el?.setAttribute('autofocus', '')}>
      <div className="replay-head">
        <h2>{t.log}</h2>
        <TurnClock clock={clock} t={t} />
        <button className="ghost" onClick={copy} disabled={!n}>{copied ? t.copied : t.copyRecord}</button>
        <button className="icon-button" aria-label={t.back} title={t.back} onClick={onClose}><Icon name="close" /></button>
      </div>
      {manual !== null && (
        <textarea className="replay-text" readOnly value={manual} rows={6} autoFocus ref={selectAll} onFocus={(e) => e.currentTarget.select()} />
      )}
      <div className="replay-board">
        <Board
          game={shown}
          turns={turns}
          mySeat={mySeat >= 0 ? mySeat : null}
          selected={false}
          destinations={[]}
          pendingMove={null}
          pendingWall={null}
          owners={owners}
          trail={trail}
          label={said}
        />
      </div>
      <div className="replay-now" aria-live="polite">
        {last ? (
          <>
            <span className={`swatch seat-${SEAT_COLORS[last.entry.seat]}`} aria-hidden="true" />
            <span className="replay-who">{name(last.entry.seat)}</span>
            {'timedOut' in last.entry && last.entry.timedOut && <span className="replay-late" title={t.logTimedOut}><Icon name="clock" /></span>}
            {last.entry.type === 'pass' && <span className="tag">{t.logPassed}</span>}
            {last.entry.type === 'forfeit' && <span className="tag">{t.out}</span>}
          </>
        ) : <span className="replay-who">{t.logStart}</span>}
        <span className="sr-only">{said}</span>
        <span className="replay-count" aria-hidden="true">{index}<span>/{n}</span></span>
      </div>
      <input
        className="replay-scrub"
        type="range"
        min={0}
        max={n}
        value={index}
        style={{ '--p': `${n ? (index / n) * 100 : 100}%` } as React.CSSProperties}
        disabled={!n}
        aria-label={t.log}
        aria-valuetext={t.stepOf(index, n)}
        onChange={(e) => go(Number(e.target.value))}
      />
      <div className="replay-transport">
        <button className="icon-button" aria-label={t.prevStep} title={t.prevStep} disabled={index === 0} onClick={() => go(index - 1)}><Icon name="prev" /></button>
        <button className="primary play" aria-label={playing ? t.pause : t.play} title={playing ? t.pause : t.play} disabled={!n} onClick={toggle}>
          <Icon name={playing ? 'pause' : 'play'} />
        </button>
        <button className="icon-button" aria-label={t.nextStep} title={t.nextStep} disabled={index === n} onClick={() => go(index + 1)}><Icon name="next" /></button>
      </div>
      {n > 0 && (
        <ol className="filmstrip" ref={strip}>
          {frames.map((f, i) => (
            <li key={i}>
              <button className="thumb" aria-current={index === i + 1 ? 'step' : undefined} onClick={() => go(i + 1)}>
                <TurnBoard frame={f} size={game.size} turns={turns} owners={owners} label={entryLine(f.entry, i + 1, name(f.entry.seat), game.size, turns, t)} />
                {'timedOut' in f.entry && f.entry.timedOut && <span className="log-late" aria-hidden="true"><Icon name="clock" /></span>}
                {f.entry.type === 'pass' && <span className="log-word" aria-hidden="true">{t.logPassed}</span>}
                {f.entry.type === 'forfeit' && <span className="log-word" aria-hidden="true">{t.out}</span>}
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

// At thumbnail size the board's own wall (a fifth of a square) all but vanishes, so these are drawn fatter.
const THICK = 0.42;
function wallRect(w: Wall) {
  const long = 2 - 2 * GAP;
  return w.o === 'h'
    ? { x: w.x + GAP, y: w.y + 1 - THICK / 2, width: long, height: THICK }
    : { x: w.x + 1 - THICK / 2, y: w.y + GAP, width: THICK, height: long };
}

// Every square of a board as one path, so a strip of a hundred boards stays light.
const cellPaths = new Map<number, string>();
function cellsPath(size: number): string {
  let d = cellPaths.get(size);
  if (!d) {
    const s = 1 - 2 * GAP;
    d = '';
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) d += `M${x + GAP} ${y + GAP}h${s}v${s}h${-s}z`;
    cellPaths.set(size, d);
  }
  return d;
}

/** One turn: the board it left. Every wall in its owner's colour, this turn's at full strength over the older
 *  ones, the mover at full strength over the others, and where a step (or a seat that left) started as a dashed ghost. */
function TurnBoard({ frame, size, turns, owners, label }: { frame: Frame; size: number; turns: number; owners: ReadonlyMap<string, number>; label: string }) {
  const { entry, pawns, walls, from } = frame;
  const view = (p: Pos) => cellToView(p, size, turns);
  const ghost = (entry.type === 'move' || entry.type === 'forfeit') && from ? view(from) : null;
  return (
    <svg className="log-board" viewBox={`-0.12 -0.12 ${size + 0.24} ${size + 0.24}`} role="img" aria-label={label}>
      <rect className="board-bed" x={-0.12} y={-0.12} width={size + 0.24} height={size + 0.24} rx={0.3} />
      <path className="cell" d={cellsPath(size)} />
      {walls.map((w, i) => {
        const fresh = entry.type === 'wall' && i === walls.length - 1;
        return <rect key={i} className={`wall${seatClass(owners.get(wallKey(w)))}${fresh ? ' fresh' : ' old'}`} {...wallRect(wallToView(w, size, turns))} rx={0.1} />;
      })}
      {ghost && <circle className="log-ghost" cx={ghost.x + 0.5} cy={ghost.y + 0.5} r={0.3} />}
      {pawns.map((p, seat) => {
        if (!p) return null;
        const v = view(p);
        return (
          <g key={seat} className={`pawn seat-${SEAT_COLORS[seat]}${seat === entry.seat ? ' mover' : ' still'}`} transform={`translate(${v.x + 0.5} ${v.y + 0.5})`}>
            <circle className="pawn-body" r={0.4} />
          </g>
        );
      })}
    </svg>
  );
}
