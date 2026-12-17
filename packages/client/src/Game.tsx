import { useEffect, useMemo, useState } from 'react';
import { hasAnyMove, legalMoves, targetsOf, wallError, type GameState, type Pos, type Turn, type Wall } from '@fenco/engine';
import type { ClientIntent, RoomView } from '@fenco/shared';
import { Board, SEAT_COLORS } from './Board.tsx';
import type { Strings } from './i18n.ts';
import { nearestSlot, wallToModel, wallToView } from './view.ts';

interface GameProps {
  room: RoomView;
  me: string;
  t: Strings;
  deadline: number | null;
  send: (intent: ClientIntent) => void;
}

export function seatName(room: RoomView, seat: number, me: string, t: Strings): string {
  const s = room.seats[seat];
  if (!s) return '';
  if (s.id === me) return t.you;
  return s.isComputer ? t.computer(s.name) : s.name;
}

export function Game({ room, me, t, deadline, send }: GameProps) {
  const game = room.game!;
  const mySeat = room.seats.findIndex((s) => s.id === me);
  const turns = mySeat >= 0 ? game.sides[mySeat] : 0;
  const myTurn = mySeat === game.turn && game.winner === null;
  return (
    <div className="game">
      <Seats room={room} me={me} t={t} deadline={deadline} />
      {/* Keyed by the turn so a half-made move never survives into the next turn. */}
      <Table key={`${room.gameNumber}:${game.turns}`} room={room} game={game} me={me} mySeat={mySeat >= 0 ? mySeat : null} turns={turns} myTurn={myTurn} t={t} send={send} />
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
          <li key={s.id} className={`seat${toMove ? ' to-move' : ''}${out ? ' out' : ''}${game.winner === seat ? ' winner' : ''}${s.id === me ? ' self' : ''}`}>
            <span className={`swatch seat-${SEAT_COLORS[seat]}`} aria-hidden="true" />
            <span className="seat-name">{seatName(room, seat, me, t)}</span>
            {player && !player.connected && <span className="seat-status">{t.offline}</span>}
            <span className="seat-meta">
              {out ? t.out : t.wallsLeft(game.wallsLeft[seat])}
              {player && player.score > 0 && <> · {t.score(player.score)}</>}
            </span>
            {toMove && deadline !== null && <Countdown deadline={deadline} mine={s.id === me} />}
          </li>
        );
      })}
    </ol>
  );
}

function Countdown({ deadline, mine }: { deadline: number; mine: boolean }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);
  const s = Math.max(0, Math.ceil((deadline - now) / 1000));
  return <span className={`countdown${mine ? ' mine' : ''}${mine && s <= 10 ? ' urgent' : ''}`} role="timer">{s}s</span>;
}

interface TableProps {
  room: RoomView;
  game: GameState;
  me: string;
  mySeat: number | null;
  turns: number;
  myTurn: boolean;
  t: Strings;
  send: (intent: ClientIntent) => void;
}

function moved(game: GameState, seat: number, move: { pawn: number; to: Pos } | null): GameState {
  if (!move) return game;
  return { ...game, pawns: game.pawns.map((ps, s) => (s === seat ? ps.map((p, i) => (i === move.pawn ? move.to : p)) : ps)) };
}

function Table({ room, game, me, mySeat, turns, myTurn, t, send }: TableProps) {
  const seat = mySeat ?? -1;
  const canMove = myTurn && hasAnyMove(game, seat);
  const [selectedPawn, setSelectedPawn] = useState<number | null>(game.config.pawns === 1 ? 0 : null);
  const [move, setMove] = useState<{ pawn: number; to: Pos } | null>(null);
  const [orient, setOrient] = useState<'h' | 'v'>('h'); // as seen on screen
  const [wall, setWall] = useState<Wall | null>(null); // model coordinates
  const [sent, setSent] = useState(false);

  const wins = !!move && targetsOf(game, seat).some((p) => p.x === move.to.x && p.y === move.to.y);
  const after = useMemo(() => moved(game, seat, move), [game, seat, move]);
  const needsWall = myTurn && (move !== null || !canMove) && !wins && game.wallsLeft[seat] > 0;
  const wallLegal = wall !== null && needsWall && wallError(after, seat, wall) === null;
  const anyWall = useMemo(() => {
    if (!needsWall) return false;
    for (let x = 0; x < game.size - 1; x++) for (let y = 0; y < game.size - 1; y++) for (const o of ['h', 'v'] as const) if (!wallError(after, seat, { x, y, o })) return true;
    return false;
  }, [needsWall, after, seat, game.size]);
  const ready = myTurn && !sent && (move !== null || !canMove) && (!needsWall || wallLegal || !anyWall);

  const destinations = myTurn && !move && selectedPawn !== null ? legalMoves(game, seat, selectedPawn) : [];

  const onCell = (p: Pos) => {
    const mine = game.pawns[seat].findIndex((q) => q && q.x === p.x && q.y === p.y);
    if (mine >= 0 && legalMoves(game, seat, mine).length) return setSelectedPawn(mine);
    if (destinations.some((d) => d.x === p.x && d.y === p.y)) setMove({ pawn: selectedPawn!, to: p });
  };
  const placeAt = (slotInView: Wall) => setWall(wallToModel(slotInView, game.size, turns));
  const onPoint = (px: number, py: number) => placeAt(nearestSlot(px, py, game.size, orient));
  const flip = (o: 'h' | 'v') => {
    setOrient(o);
    if (wall) {
      const inView = wallToView(wall, game.size, turns);
      placeAt({ ...inView, o });
    }
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (!needsWall) return;
    const step: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (e.key === 'r' || e.key === 'R') return flip(orient === 'h' ? 'v' : 'h');
    if (e.key === 'Enter' && ready) return confirm();
    const d = step[e.key];
    if (!d) return;
    e.preventDefault();
    const mid = (game.size - 2) / 2;
    const cur = wall ? wallToView(wall, game.size, turns) : { x: Math.floor(mid), y: Math.floor(mid), o: orient };
    const clamp = (n: number) => Math.min(game.size - 2, Math.max(0, n));
    placeAt({ x: clamp(cur.x + (wall ? d[0] : 0)), y: clamp(cur.y + (wall ? d[1] : 0)), o: orient });
  };
  const confirm = () => {
    const turn: Turn = { move, wall: needsWall && wallLegal ? wall : null };
    setSent(true);
    send({ type: 'playTurn', turn });
  };
  const undo = () => {
    setMove(null);
    setWall(null);
    if (game.config.pawns === 2) setSelectedPawn(null);
  };

  const winner = game.winner;
  let prompt: string;
  if (winner !== null) prompt = winner === mySeat ? t.youWin : t.wins(seatName(room, winner, me, t));
  else if (!myTurn) prompt = t.waitingFor(seatName(room, game.turn, me, t));
  else if (!canMove) prompt = t.yourTurnNoMove;
  else if (!move) prompt = selectedPawn === null ? t.yourTurnPickPawn : t.yourTurnMove;
  else if (needsWall && wall && !wallLegal) prompt = t.illegalWall;
  else prompt = needsWall ? t.yourTurnWall : '';

  const meInRoom = room.players.find((p) => p.id === me);
  return (
    <>
      <div className="board-wrap">
        <Board
          game={game}
          turns={turns}
          mySeat={mySeat}
          selectedPawn={myTurn ? selectedPawn : null}
          destinations={destinations}
          pendingMove={move}
          pendingWall={needsWall && wall ? { wall, legal: wallLegal } : null}
          label={prompt}
          onCell={myTurn && !move && canMove ? onCell : undefined}
          onPoint={needsWall ? onPoint : undefined}
          onKeyDown={onKey}
        />
      </div>
      <section className={`controls${myTurn ? ' mine' : ''}`} aria-live="polite">
        <p className={`prompt${winner !== null ? ' verdict' : ''}`}>{prompt}</p>
        {myTurn && (
          <div className="control-row">
            {needsWall && (
              <div className="segmented" role="radiogroup" aria-label={t.horizontal + ' / ' + t.vertical}>
                {(['h', 'v'] as const).map((o) => (
                  <button key={o} role="radio" aria-checked={orient === o} className={orient === o ? 'on' : ''} onClick={() => flip(o)}>
                    <span className={`wall-glyph ${o}`} aria-hidden="true" />
                    {o === 'h' ? t.horizontal : t.vertical}
                  </button>
                ))}
              </div>
            )}
            <div className="turn-buttons">
              <button className="ghost" onClick={undo} disabled={!move && !wall}>{t.undo}</button>
              <button className="primary" onClick={confirm} disabled={!ready}>{t.confirm}</button>
            </div>
          </div>
        )}
        {winner !== null && meInRoom && (
          <div className="control-row">
            {meInRoom.wantsRematch
              ? <span className="muted">{t.rematchWaiting}</span>
              : <button className="primary" onClick={() => send({ type: 'rematch' })}>{t.rematch}</button>}
          </div>
        )}
      </section>
    </>
  );
}
