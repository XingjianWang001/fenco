import { useEffect, useMemo, useRef, useState } from 'react';
import { anyLegalWall, legalMoves, wallError, type GameState, type Pos, type Turn, type Wall } from '@fenco/engine';
import { isNamed, type ClientIntent, type RoomView } from '@fenco/shared';
import { Board, SEAT_COLORS } from './Board.tsx';
import type { Strings } from './i18n.ts';
import { wallOwners } from './log.ts';
import { hasVictory } from './Victory.tsx';
import { ArrowKeys, StepGlyph, WallGlyph, WallPip } from './Pictures.tsx';
import { cellToModel, cellToView, nearestSlot, offBoard, pointTarget, wallToModel, wallToView } from './view.ts';

interface GameProps {
  room: RoomView;
  me: string;
  t: Strings;
  deadline: number | null;
  /** Offline, or not yet back in the seat: nothing can be played. */
  suspended: boolean;
  /** A new value: the server refused the last intent. */
  refusal?: number;
  send: (intent: ClientIntent) => void;
  onPicture: () => void;
}

/** A computer's name with its level, unless that is normal: "电脑 1 · 困难". */
export function computerName(name: string, room: RoomView, t: Strings): string {
  const level = room.options.difficulty ?? 'normal';
  if (isNamed(level)) return t[level]; // a named player goes by its own name
  return t.computer(name) + (level === 'normal' ? '' : ' · ' + t[level]);
}

export function seatName(room: RoomView, seat: number, me: string, t: Strings): string {
  const s = room.seats[seat];
  if (!s) return '';
  if (s.isComputer) return computerName(s.name, room, t);
  if (room.local) return t.localPlayer(seat + 1); // numbered by seat, so the number and the colour go together
  return s.id === me ? t.you : s.name;
}

/** `view`: the seat the board is seen from (-1: none). `acting`: the seat this device plays right now, if any.
 *  Online both are your own seat. In Pass and Play the board stays put, seen from the first human seat,
 *  and the device plays whichever human is to move. */
export function viewpoint(room: RoomView, me: string): { view: number; acting: number | null } {
  if (room.local) {
    const game = room.game;
    const human = game !== null && game.winner === null && room.seats[game.turn]?.isComputer === false;
    return { view: room.seats.findIndex((s) => !s.isComputer), acting: human ? game.turn : null };
  }
  const mine = room.seats.findIndex((s) => s.id === me);
  return { view: mine, acting: mine >= 0 ? mine : null };
}

export function Game({ room, me, t, deadline, suspended, refusal, send, onPicture }: GameProps) {
  const game = room.game!;
  const { view, acting } = viewpoint(room, me);
  const turns = view >= 0 ? game.sides[view] : 0;
  const myTurn = acting === game.turn && game.winner === null;
  return (
    <div className="game">
      <Seats room={room} me={me} t={t} deadline={deadline} />
      {/* Keyed by the turn so a half-made move never survives into the next turn. */}
      <Table key={`${room.gameNumber}:${game.turns}`} room={room} game={game} me={me} mySeat={acting} turns={turns} myTurn={myTurn} t={t} suspended={suspended} refusal={refusal} send={send} onPicture={onPicture} />
    </div>
  );
}

function Seats({ room, me, t, deadline }: { room: RoomView; me: string; t: Strings; deadline: number | null }) {
  const game = room.game!;
  return (
    <ol className="seats" aria-label={t.players(room.seats.length)}>
      {room.seats.map((s, seat) => {
        const player = room.players.find((p) => p.id === s.id);
        const out = game.out[seat];
        const toMove = game.turn === seat && game.winner === null;
        return (
          <li key={s.id} className={`seat${toMove ? ' to-move' : ''}${out ? ' out' : ''}${game.winner === seat ? ' winner' : ''}${s.id === me && !room.local ? ' self' : ''}`}>
            <span className={`swatch seat-${SEAT_COLORS[seat]}`} aria-hidden="true" />
            <span className="seat-name">{seatName(room, seat, me, t)}</span>
            {player && !player.connected && <span className="seat-status">{t.offline}</span>}
            {toMove && s.isComputer && <Thinking t={t} />}
            <span className="seat-meta">
              {out ? t.out : <span className="walls" role="img" aria-label={t.wallsLeft(game.wallsLeft[seat])}><WallPip /><span aria-hidden="true">{game.wallsLeft[seat]}</span></span>}
              {player && player.score > 0 && <span>{t.score(player.score)}</span>}
            </span>
            {toMove && deadline !== null && <Countdown deadline={deadline} mine={s.id === me} />}
          </li>
        );
      })}
    </ol>
  );
}

// A computer's whole turn is its think (search plus the pause before it plays), so its seat says so until it moves.
function Thinking({ t }: { t: Strings }) {
  return (
    <span className="seat-status thinking">
      {t.thinking}
      <span className="thinking-dots" aria-hidden="true"><i /><i /><i /></span>
    </span>
  );
}

/** `words` go before the seconds where no seat says whose clock it is. */
export function Countdown({ deadline, mine, words }: { deadline: number; mine: boolean; words?: string }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);
  const s = Math.max(0, Math.ceil((deadline - now) / 1000));
  return <span className={`countdown${mine ? ' mine' : ''}${mine && s <= 10 ? ' urgent' : ''}`} role="timer">{words && <span className="countdown-words">{words}</span>}{s}s</span>;
}

interface TableProps extends Pick<GameProps, 'suspended' | 'refusal'> {
  room: RoomView;
  game: GameState;
  me: string;
  mySeat: number | null;
  turns: number;
  myTurn: boolean;
  t: Strings;
  send: (intent: ClientIntent) => void;
  onPicture: () => void;
}

type Dir = [number, number];

const ARROWS: Record<string, Dir> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** Keys belong to the page unless they come from a text field, an open dialog, or (Enter/Space) a focused button. */
function boardKey(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return false;
  const el = e.target as HTMLElement | null;
  if (el?.closest('input, textarea, select, dialog')) return false;
  if (document.querySelector('dialog[open]')) return false;
  return !((e.key === 'Enter' || e.key === ' ') && el?.closest('button, [role="button"]'));
}

// No mode to pick: a tap on a lit square steps, a tap on a groove between squares places a wall, both at once.
function Table({ room, game, me, mySeat, turns, myTurn, t, suspended, refusal, send, onPicture }: TableProps) {
  const seat = mySeat ?? -1;
  const { size } = game;
  const destinations = useMemo(() => (myTurn ? legalMoves(game, seat) : []), [myTurn, game, seat]);
  const canMove = destinations.length > 0;
  const canWall = useMemo(() => myTurn && anyLegalWall(game, seat), [myTurn, game, seat]);
  const passOnly = myTurn && !canMove && !canWall;
  const owners = useMemo(() => wallOwners(room.log ?? []), [room.log]); // a server from before the record sends none
  const [move, setMove] = useState<Pos | null>(null);
  const [wall, setWall] = useState<Wall | null>(null); // model coordinates; a preview until sent
  const [keyWall, setKeyWall] = useState(false); // the preview is steered by the keyboard
  const [jump, setJump] = useState<Pos[] | null>(null); // two side-jump squares waiting for an arrow
  const [sent, setSent] = useState(false);
  const dragging = useRef<'h' | 'v' | null>(null); // orientation of a wall being pressed and dragged
  const [held, setHeld] = useState<'on' | 'off' | null>(null); // where that wall is: on the board, or dragged off to cancel
  const [heldByTouch, setHeldByTouch] = useState(false); // a finger holds it, so a second finger turns it (else R)

  const live = myTurn && !sent && !suspended;
  const wallLegal = wall !== null && wallError(game, seat, wall) === null;
  const isDestination = (p: Pos) => destinations.some((d) => d.x === p.x && d.y === p.y);

  const play = (turn: Turn) => {
    if (!live) return;
    setSent(true);
    send({ type: 'playTurn', turn });
  };
  const step = (to: Pos) => {
    if (!isDestination(to)) return;
    setMove(to);
    setWall(null);
    play({ type: 'move', to });
  };
  const drop = (w: Wall) => {
    setWall(w);
    if (wallError(game, seat, w) === null) play({ type: 'wall', wall: w });
  };

  // Lit squares keep a larger target, so a tap near their edge still steps.
  const hit = (px: number, py: number): { wall: Wall } | { cell: Pos } | null => {
    const cell = { x: Math.floor(px), y: Math.floor(py) };
    const lit = cell.x >= 0 && cell.y >= 0 && cell.x < size && cell.y < size && isDestination(cellToModel(cell, size, turns));
    const target = pointTarget(px, py, size, lit ? 0.1 : 0.22);
    if (!target) return null;
    return 'wall' in target
      ? { wall: wallToModel(target.wall, size, turns) }
      : { cell: cellToModel(target.cell, size, turns) };
  };
  const onPoint = (px: number, py: number, phase: 'hover' | 'press' | 'drag', touch: boolean) => {
    if (phase === 'drag') {
      const o = dragging.current;
      if (!o) return;
      // Past the frame the wall lifts off; dragged back on, it snaps in again.
      const off = offBoard(px, py, size);
      setHeld(off ? 'off' : 'on');
      setWall(off ? null : wallToModel(nearestSlot(px, py, size, o), size, turns));
      return;
    }
    const h = hit(px, py);
    if (phase === 'press') {
      setJump(null);
      setKeyWall(false);
      setHeld(null);
      dragging.current = null;
      if (h && 'cell' in h) return step(h.cell);
      if (h && 'wall' in h && canWall) {
        dragging.current = wallToView(h.wall, size, turns).o;
        setHeld('on');
        setHeldByTouch(touch);
        setWall(h.wall);
      }
      return;
    }
    if (keyWall) return;
    setWall(h && 'wall' in h && canWall ? h.wall : null);
  };
  // Let go off the board and nothing is placed: the way to cancel a held wall.
  const onRelease = (px: number, py: number) => {
    const o = dragging.current;
    dragging.current = null;
    setHeld(null);
    if (!o) return;
    if (offBoard(px, py, size)) setWall(null);
    else drop(wallToModel(nearestSlot(px, py, size, o), size, turns));
  };
  // A second finger's tap (or R) turns the held wall about its centre crossing; the drag carries on in the new orientation.
  const turnHeld = () => {
    const o = dragging.current;
    if (!o) return;
    const next = o === 'h' ? 'v' : 'h';
    dragging.current = next;
    if (wall) setWall(wallToModel({ ...wallToView(wall, size, turns), o: next }, size, turns));
  };
  // The browser took the press away (a call, a system gesture): drop the held wall rather than leave it hanging.
  const onCancel = () => {
    if (!dragging.current) return;
    dragging.current = null;
    setHeld(null);
    setWall(null);
  };

  // A turn the server refused, or that was lost with the connection, is taken back so it can be played again. (One that
  // did arrive starts a new turn, and with it a new Table.)
  const putBack = () => {
    dragging.current = null;
    setSent(false);
    setMove(null);
    setWall(null);
    setHeld(null);
    setJump(null);
    setKeyWall(false);
  };
  useEffect(() => { if (suspended || refusal !== undefined) putBack(); }, [suspended, refusal]);

  // No step and no wall: nothing to choose, so the turn passes by itself after the prompt has been seen.
  useEffect(() => {
    if (!passOnly || !live) return;
    const id = setTimeout(() => play({ type: 'pass' }), 1500);
    return () => clearTimeout(id);
  }, [passOnly, live]);

  const stepKey = (d: Dir) => {
    const from = cellToView(game.pawns[seat]!, size, turns);
    const rel = (p: Pos) => { const q = cellToView(p, size, turns); return { p, dx: q.x - from.x, dy: q.y - from.y }; };
    if (jump) {
      // Second arrow of a side jump: pick the side it points to.
      const side = jump.map(rel).find((r) => (d[0] && Math.sign(r.dx) === d[0]) || (d[1] && Math.sign(r.dy) === d[1]));
      setJump(null);
      if (side) step(side.p);
      return;
    }
    const all = destinations.map(rel);
    const straight = all.find((r) => (d[0] ? Math.sign(r.dx) === d[0] && r.dy === 0 : Math.sign(r.dy) === d[1] && r.dx === 0));
    if (straight) return step(straight.p);
    const sides = all.filter((r) => r.dx !== 0 && r.dy !== 0 && (d[0] ? Math.sign(r.dx) === d[0] : Math.sign(r.dy) === d[1]));
    if (sides.length === 1) step(sides[0].p);
    else if (sides.length > 1) setJump(sides.map((r) => r.p));
  };
  // H / V bring up a wall in the middle (or turn the current one); arrows then move it until Enter or Esc.
  const keyWallAt = (o: 'h' | 'v', d: Dir = [0, 0]) => {
    const mid = Math.floor((size - 2) / 2);
    const cur = keyWall && wall ? wallToView(wall, size, turns) : { x: mid, y: mid };
    const clamp = (n: number) => Math.min(size - 2, Math.max(0, n));
    setKeyWall(true);
    setJump(null);
    setWall(wallToModel({ x: clamp(cur.x + d[0]), y: clamp(cur.y + d[1]), o }, size, turns));
  };
  const onKey = (e: KeyboardEvent) => {
    if (!live || !boardKey(e)) return;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const d = ARROWS[key];
    const o = keyWall && wall ? wallToView(wall, size, turns).o : 'h';
    let handled = true;
    if ((key === 'h' || key === 'v') && canWall) keyWallAt(key);
    else if (key === 'r' && dragging.current) turnHeld();
    else if (key === 'r' && keyWall) keyWallAt(o === 'h' ? 'v' : 'h');
    else if (key === 'Escape') {
      dragging.current = null; // Ignore the rest of this drag, including pointerup.
      setHeld(null);
      setJump(null);
      setKeyWall(false);
      setWall(null);
    }
    else if (d && keyWall) keyWallAt(o, d);
    else if (d && canMove) stepKey(d);
    else if ((key === 'Enter' || key === ' ') && keyWall && wall) drop(wall);
    else handled = false;
    if (handled) e.preventDefault();
  };
  const keyRef = useRef(onKey);
  keyRef.current = onKey;
  useEffect(() => {
    if (!myTurn) return;
    const listener = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [myTurn]);

  const winner = game.winner;
  let prompt: string;
  if (winner !== null) prompt = winner === mySeat && !room.local ? t.youWin : t.wins(seatName(room, winner, me, t));
  else if (suspended) prompt = t.waitingConnection;
  else if (!myTurn) prompt = (room.seats[game.turn]?.isComputer ? t.thinkingFor : t.waitingFor)(seatName(room, game.turn, me, t));
  else if (passOnly) prompt = t.passing;
  else if (sent) prompt = t.sending;
  else if (jump) prompt = t.pickJumpSide;
  else if (held === 'off') prompt = t.letGoToCancel;
  else if (wall && !wallLegal) prompt = t.illegalWall;
  else if (held === 'on') prompt = heldByTouch ? t.holdTouch : t.holdMouse;
  else if (!canMove) prompt = t.noStep;
  else prompt = room.local ? t.turnOf(seatName(room, seat, me, t)) : t.yourTurn; // one device: say whose hands it is in

  const meInRoom = room.players.find((p) => p.id === me);
  return (
    <>
      <div className="board-wrap">
        <Board
          game={game}
          turns={turns}
          mySeat={mySeat}
          selected={live && canMove}
          destinations={live && !keyWall ? jump ?? destinations : []}
          pendingMove={move}
          pendingWall={wall && (live || sent) ? { wall, legal: wallLegal } : null}
          owners={owners}
          aim={held === 'on' && heldByTouch}
          label={prompt}
          onCell={live && canMove ? step : undefined}
          onPoint={live ? onPoint : undefined}
          onSecondTap={live ? turnHeld : undefined}
          onRelease={live ? onRelease : undefined}
          onCancel={onCancel}
          onLeave={() => { if (!sent && !keyWall) setWall(null); }}
        />
      </div>
      <section className={`controls${myTurn ? ' mine' : ''}`} aria-live="polite">
        <div className="control-row">
          <p className={`prompt${winner !== null ? ' verdict' : ''}`}>{prompt}</p>
          {live && !passOnly && <Legend t={t} canMove={canMove} canWall={canWall} keyWall={keyWall} />}
        </div>
        {winner !== null && meInRoom && (
          <div className="control-row">
            {meInRoom.wantsRematch
              ? <span className="muted">{t.rematchWaiting}</span>
              : <button className="primary" disabled={suspended} onClick={() => send({ type: 'rematch' })}>{t.rematch}</button>}
            {hasVictory(room, me) && <button className="default" onClick={onPicture}>{t.victory}</button>}
          </div>
        )}
      </section>
    </>
  );
}

// What a turn can be, drawn the way the board draws it; the keys beside each only show where there is a keyboard.
function Legend({ t, canMove, canWall, keyWall }: { t: Strings; canMove: boolean; canWall: boolean; keyWall: boolean }) {
  if (keyWall) {
    return (
      <ul className="legend keyed">
        <li><ArrowKeys />{t.keyMove}</li>
        <li><kbd>R</kbd>{t.keyTurn}</li>
        <li><kbd>Enter</kbd>{t.keyDrop}</li>
        <li><kbd>Esc</kbd>{t.keyCancel}</li>
      </ul>
    );
  }
  return (
    <ul className="legend">
      {canMove && <li><StepGlyph />{t.step}<span className="keys-only"><ArrowKeys /></span></li>}
      {canWall && <li><WallGlyph />{t.wall}<span className="keys-only"><kbd>H</kbd><kbd>V</kbd></span></li>}
    </ul>
  );
}
