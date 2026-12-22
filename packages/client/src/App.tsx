import { useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { VERSION_MISMATCH, type ClientIntent, type ErrorCode, type Options, type RoomView } from '@fenco/shared';
import { useBackGuard } from './backGuard.ts';
import { followToySafeArea, TOY, toyNickname } from './edition.ts';
import { cleanCode, Entry, FilingFooter, type Filing } from './Entry.tsx';
import { createEntryRequests } from './entryRequests.ts';
import { Game } from './Game.tsx';
import { initialLocale, saveLocale, strings, type Locale, type Strings } from './i18n.ts';
import { Lobby } from './Lobby.tsx';
import { lockScroll } from './scrollLock.ts';
import { Replay } from './Log.tsx';
import { useAutoDismiss } from './notice.ts';
import { GoalPicture, Icon, Mini } from './Pictures.tsx';
import { createSeat } from './seat.ts';
import { connect, onMessage, send as sendIntent } from './socket.ts';
import { hasVictory, Victory } from './Victory.tsx';
import { playMove, playTurn, playWall, playWin, setSoundOn, soundOn } from './sound.ts';
import { ownClock, TurnClock, useTitle } from './turnAlert.tsx';

// On the entry page a short drop needs no word. In a room it is said at once, because the controls stop working.
const OFFLINE_NOTICE_MS = 2000;

type Message = { error: ErrorCode } | { notice: keyof Strings['notices'] };

export function App() {
  const [locale, setLocale] = useState<Locale>(initialLocale);
  const t = strings(locale);
  const [room, setRoom] = useState<RoomView | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const [deadline, setDeadline] = useState<number | null>(null);
  const [message, setMessage] = useState<({ id: number } & Message) | null>(null);
  const messageId = useRef(0);
  const say = (m: Message) => setMessage({ id: ++messageId.current, ...m });
  useAutoDismiss(message, () => setMessage(null));
  const [offline, setOffline] = useState(false);
  const [synced, setSynced] = useState(true); // false from a drop until the server has sent the room again
  const suspended = room !== null && !synced;
  const [updating, setUpdating] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const inGame = Boolean(room?.game && me);
  useEffect(() => { if (!inGame) setLogOpen(false); }, [inGame]); // a later game opens with it closed
  const [pictureOpen, setPictureOpen] = useState(false); // a rematch closes the dialog, and closing it clears this
  const [sound, setSound] = useState(soundOn);
  const socketRef = useRef<Socket | null>(null);
  const previous = useRef<RoomView | null>(null);
  const meRef = useRef<string | null>(null);
  const [linkCode, setLinkCode] = useState(() => cleanCode(new URLSearchParams(window.location.search).get('room') ?? '') || null);
  const [missingRoom, setMissingRoom] = useState<string | null>(null); // the code just tried that leads nowhere
  const [seat] = useState(() => createSeat(linkCode));
  const [entryBusy, setEntryBusy] = useState(() => seat.rejoin() !== null);
  const [entry] = useState(() => createEntryRequests(entryBusy, (intent) => sendIntent(socketRef.current!, intent), (busy) => {
    setEntryBusy(busy);
    if (!busy) return;
    setMessage(null);
    setMissingRoom(null);
  }));
  // The seat just left, until the server confirms: what it still says about that room is ignored, and if the connection
  // drops first the seat is handed back on the next one, so the others need not wait out the grace period.
  const leftSeat = useRef<ReturnType<typeof seat.rejoin>>(null);
  // The invite link has done its work; kept in the address it would lead a later refresh back to that room.
  const dropLink = () => {
    setLinkCode(null);
    const url = new URL(window.location.href);
    if (!url.searchParams.has('room')) return;
    url.searchParams.delete('room');
    history.replaceState(history.state, '', url.href);
  };
  const leaveLocally = () => {
    previous.current = null;
    meRef.current = null;
    setRoom(null);
    setMe(null);
    setDeadline(null);
    setConfirmLeave(false);
  };

  const clock = ownClock(room, me, deadline);
  useTitle(!TOY && locale === 'zh' ? `${t.title} Fenco` : t.title, clock === null ? null : `${t.yourTurn} · ${t.title}`);
  useEffect(() => {
    document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  }, [locale]);

  useEffect(() => void followToySafeArea(), []);

  // Filing numbers for the domain this page was opened on; the Toy Edition carries no outside links, so it has none.
  const [filing, setFiling] = useState<Filing | undefined>();
  useEffect(() => {
    if (TOY) return;
    fetch('/api/site').then((r) => r.json()).then((s: { filing?: Filing }) => setFiling(s.filing), () => {});
  }, []);

  useEffect(() => {
    const socket = connect();
    socketRef.current = socket;
    let offlineTimer = setTimeout(() => setOffline(true), OFFLINE_NOTICE_MS); // the first connection counts too
    socket.on('connect', () => {
      clearTimeout(offlineTimer);
      setOffline(false);
      if (leftSeat.current) {
        sendIntent(socket, leftSeat.current);
        sendIntent(socket, { type: 'leaveRoom' });
      }
      entry.connected(seat.rejoin()); // back into your own seat after a refresh or a dropped connection
    });
    socket.on('disconnect', () => {
      clearTimeout(offlineTimer);
      offlineTimer = setTimeout(() => setOffline(true), OFFLINE_NOTICE_MS);
      setSynced(false);
      setDeadline(null); // the server may have stopped the clock
      if (entry.disconnected()) say({ notice: 'retryEntry' });
    });
    socket.on('connect_error', (e) => {
      if (e.message === VERSION_MISMATCH) setUpdating(true);
    });
    const off = onMessage(socket, (msg) => {
      if (leftSeat.current) {
        if (msg.type === 'left') leftSeat.current = null;
        return;
      }
      switch (msg.type) {
        case 'joined':
          meRef.current = msg.playerId;
          setMe(msg.playerId);
          seat.take({ roomCode: msg.roomCode, playerId: msg.playerId, secret: msg.secret });
          dropLink();
          setMessage(null);
          break;
        case 'room': {
          const r = msg.room;
          entry.finish();
          setSynced(true);
          cue(previous.current, r, meRef.current);
          previous.current = r;
          setRoom(r);
          setDeadline(r.remainingMs === null ? null : Date.now() + r.remainingMs);
          seat.touch();
          break;
        }
        case 'error': {
          const { restoring, roomCode } = entry.finish();
          if (msg.code === 'roomNotFound' && roomCode) {
            setMissingRoom(roomCode); // said beside the code, which a dead link must let go of to be corrected
            dropLink();
          } else say(restoring && !msg.inRoom ? { notice: 'seatGone' } : { error: msg.code });
          if (!msg.inRoom) {
            seat.release();
            leaveLocally();
          }
          break;
        }
        case 'left':
          if (msg.reason !== 'left') say({ notice: msg.reason });
          seat.release(msg.reason === 'replaced');
          leaveLocally();
          break;
      }
    });
    return () => {
      clearTimeout(offlineTimer);
      off();
      socket.disconnect();
    };
  }, []);

  const send = (intent: ClientIntent) => {
    setMessage(null);
    if (socketRef.current) sendIntent(socketRef.current, intent);
  };

  const nameFor = async (typed: string) => (TOY ? toyNickname() : typed);
  const actions = {
    local: (humans: boolean[], options: Options) => entry.submit(() => ({ type: 'startLocal', humans, options })),
    solo: (seats: number, options: Options) => entry.submit(() => ({ type: 'startSolo', seats, options })),
    create: (name: string) => entry.submit(async () => ({ type: 'createRoom', name: await nameFor(name) })),
    quick: (name: string) => entry.submit(async () => ({ type: 'quickJoin', name: await nameFor(name) })),
    join: (code: string, name: string) => entry.submit(async () => ({ type: 'joinRoom', roomCode: code, name: await nameFor(name) })),
    back: () => { entry.cancel(); setMissingRoom(null); dropLink(); },
  };

  const [confirmLeave, setConfirmLeave] = useState(false);
  const playing = room?.game?.winner === null;
  const leaveNow = () => {
    leftSeat.current = seat.rejoin();
    seat.release();
    entry.finish(); // a way back that was under way
    leaveLocally();
    send({ type: 'leaveRoom' });
  };
  const leave = () => {
    if (playing) return setConfirmLeave(true);
    leaveNow();
  };
  // Back closes the open dialog, else asks before leaving. After a refresh we can't tell until the room is back, or the seat is gone.
  useBackGuard(room || !seat.rejoin() ? playing : null, () => {
    const dialog = document.querySelector<HTMLDialogElement>('dialog[open]');
    if (dialog) dialog.close();
    else setConfirmLeave(true);
  });

  const showPicture = pictureOpen && room !== null && me !== null && hasVictory(room, me);

  return (
    <div className="app">
      <header className={`header${room ? '' : ' entry-header'}`}>
        {room && <h1 className="title">{t.title}</h1>}
        <nav className="header-actions">
          {inGame && <button className="icon-button" aria-label={t.log} title={t.log} onClick={() => setLogOpen(true)}><Icon name="log" /></button>}
          <button className="icon-button" aria-label={t.rules} title={t.rules} onClick={() => setRulesOpen(true)}><Icon name="rules" /></button>
          <button className="icon-button" aria-label={t.sound} title={t.sound} aria-pressed={sound} onClick={() => { setSoundOn(!sound); setSound(!sound); }}><Icon name={sound ? 'sound' : 'mute'} /></button>
          {!TOY && !room && (
            <button className="text" lang={locale === 'zh' ? 'en' : 'zh-CN'} onClick={() => { const next = locale === 'zh' ? 'en' : 'zh'; saveLocale(next); setLocale(next); }}>
              {t.language}
            </button>
          )}
          {room && <button className="text" onClick={leave}>{t.leave}</button>}
        </nav>
      </header>
      {(updating || offline || suspended) && <div className="notice" role="status">{updating ? t.updating : t.offlineNotice}</div>}
      {message && ('error' in message
        ? <div className="notice error" role="alert">{t.errors[message.error]}</div>
        : <div className="notice" role="status">{t.notices[message.notice]}</div>)}
      <main>
        {!room || !me ? (
          <>
            <Entry t={t} linkCode={linkCode} missingRoom={missingRoom} busy={entryBusy} actions={actions} />
            <FilingFooter filing={filing} />
          </>
        ) : room.game ? (
          <Game room={room} me={me} t={t} deadline={deadline} suspended={suspended} refusal={message?.id} send={send} onPicture={() => setPictureOpen(true)} />
        ) : (
          <Lobby room={room} me={me} t={t} suspended={suspended} send={send} />
        )}
      </main>
      <Dialog open={confirmLeave && playing} onClose={() => setConfirmLeave(false)} className="confirm">
        <p>{room?.local ? t.leaveLocal : t.leaveConfirm}</p>
        <div className="control-row">
          <span className="spacer" />
          <button className="ghost" onClick={() => setConfirmLeave(false)}>{t.stay}</button>
          <button className="default" onClick={leaveNow}>{t.leave}</button>
        </div>
      </Dialog>
      <RulesDialog open={rulesOpen} onClose={() => setRulesOpen(false)} t={t} clock={clock} />
      <Dialog open={logOpen && inGame} onClose={() => setLogOpen(false)} className="replay">
        {/* Mounted only while open, so it always opens on the latest turn. */}
        {logOpen && room?.game && me && <Replay room={room} me={me} t={t} clock={clock} onClose={() => setLogOpen(false)} />}
      </Dialog>
      <Dialog open={showPicture} onClose={() => setPictureOpen(false)} className="victory-dialog">
        {showPicture && <Victory room={room!} t={t} onClose={() => setPictureOpen(false)} />}
      </Dialog>
    </div>
  );
}

// Sounds for what just changed on the table.
function cue(before: RoomView | null, after: RoomView, me: string | null): void {
  const a = before?.game;
  const b = after.game;
  if (!b) return;
  if (!a || before.gameNumber !== after.gameNumber) return;
  if (b.winner !== null && a.winner === null) return playWin();
  if (b.turns === a.turns) return;
  if (b.walls.length > a.walls.length) playWall();
  else playMove();
  const next = after.seats[b.turn];
  // Pass and Play chimes for every human, so the next one knows to take the device.
  if (b.winner === null && next && (after.local ? !next.isComputer : next.id === me)) setTimeout(playTurn, 250);
}

// Each rule is a picture of the board first; the line under it only says what the picture can't.
function RulesDialog({ open, onClose, t, clock }: { open: boolean; onClose: () => void; t: ReturnType<typeof strings>; clock: number | null }) {
  const r = t.ruleLines;
  const rows: [string, React.ReactNode][] = [
    [r.turn, <>
      <Mini w={3} h={3} pawns={[[1, 1, 0]]} dots={[[1, 0], [0, 1], [2, 1], [1, 2]]} />
      <Mini w={3} h={3} pawns={[[1, 0, 1], [1, 2, 0]]} walls={[{ x: 0, y: 0, o: 'h' }]} />
    </>],
    [r.jump, <>
      <Mini w={3} h={4} pawns={[[1, 3, 0], [1, 2, 1]]} dots={[[1, 1]]} />
      <Mini w={3} h={4} pawns={[[1, 3, 0], [1, 2, 1]]} walls={[{ x: 0, y: 1, o: 'h' }]} dots={[[0, 2], [2, 2]]} />
    </>],
    [r.walls, <>
      <Mini w={3} h={3} walls={[{ x: 0, y: 0, o: 'h' }, { x: 0, y: 0, o: 'v', bad: true }]} />
      <Mini w={3} h={3} walls={[{ x: 0, y: 1, o: 'h' }, { x: 1, y: 1, o: 'h', bad: true }]} />
    </>],
    [r.seal, <Mini w={4} h={3} pawns={[[0, 2, 2]]} tints={[[0, 0, 2], [1, 0, 2], [2, 0, 2], [3, 0, 2]]} walls={[{ x: 0, y: 1, o: 'h' }, { x: 1, y: 1, o: 'v', bad: true }]} />],
    [r.goal, <><GoalPicture mode="opposite" /><GoalPicture mode="center" /></>],
  ];
  return (
    <Dialog open={open} onClose={onClose} className="rules">
      <div className="rules-head">
        <h2>{t.rulesTitle}</h2>
        <TurnClock clock={open ? clock : null} t={t} />
      </div>
      <ul>
        {rows.map(([line, picture]) => (
          <li key={line}>
            <div className="rule-pictures">{picture}</div>
            <p>{line}</p>
          </li>
        ))}
      </ul>
      <p className="rules-small">{r.small}</p>
      <button className="default" onClick={onClose}>{t.back}</button>
    </Dialog>
  );
}

function Dialog({ open, onClose, className, children }: { open: boolean; onClose: () => void; className: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  useEffect(() => (open ? lockScroll() : undefined), [open]);
  return (
    <dialog ref={ref} className={`panel ${className}`} onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      {children}
    </dialog>
  );
}

