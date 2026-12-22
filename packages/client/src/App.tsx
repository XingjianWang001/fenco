import { useEffect, useMemo, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { VERSION_MISMATCH, type ClientIntent, type ErrorCode, type Options, type RoomView } from '@fenco/shared';
import { followToySafeArea, TOY, toyNickname } from './edition.ts';
import { Entry, FilingFooter, type Filing } from './Entry.tsx';
import { Game } from './Game.tsx';
import { initialLocale, saveLocale, strings, type Locale } from './i18n.ts';
import { Lobby } from './Lobby.tsx';
import { Replay } from './Log.tsx';
import { GoalPicture, Icon, Mini } from './Pictures.tsx';
import { connect, onMessage, send as sendIntent, SESSION_KEY, SESSION_TTL_MS, store, stored, type Session } from './socket.ts';
import { hasVictory, Victory } from './Victory.tsx';
import { playMove, playTurn, playWall, playWin, setSoundOn, soundOn } from './sound.ts';

export function App() {
  const [locale, setLocale] = useState<Locale>(initialLocale);
  const t = strings(locale);
  const [room, setRoom] = useState<RoomView | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const [deadline, setDeadline] = useState<number | null>(null);
  const [error, setError] = useState<ErrorCode | null>(null);
  const [connected, setConnected] = useState(true);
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
  const linkCode = useMemo(() => new URLSearchParams(window.location.search).get('room')?.toUpperCase() ?? null, []);

  useEffect(() => {
    document.title = TOY ? t.title : `${t.title}${locale === 'zh' ? ' Fenco' : ''}`;
    document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  }, [locale, t.title]);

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
    socket.on('connect', () => {
      setConnected(true);
      // Back into your own seat after a refresh or a dropped connection.
      const session = stored<Session>(SESSION_KEY);
      if (session && Date.now() - session.at < SESSION_TTL_MS) {
        sendIntent(socket, { type: 'joinRoom', roomCode: session.roomCode, name: '-', playerId: session.playerId, secret: session.secret });
      }
    });
    socket.on('disconnect', () => setConnected(false));
    socket.on('connect_error', (e) => {
      if (e.message === VERSION_MISMATCH) setUpdating(true);
      setConnected(false);
    });
    const off = onMessage(socket, (msg) => {
      switch (msg.type) {
        case 'joined':
          meRef.current = msg.playerId;
          setMe(msg.playerId);
          store(SESSION_KEY, { roomCode: msg.roomCode, playerId: msg.playerId, secret: msg.secret, at: Date.now() } satisfies Session);
          setError(null);
          break;
        case 'room': {
          const r = msg.room;
          cue(previous.current, r, meRef.current);
          previous.current = r;
          setRoom(r);
          setDeadline(r.remainingMs === null ? null : Date.now() + r.remainingMs);
          const session = stored<Session>(SESSION_KEY);
          if (session) store(SESSION_KEY, { ...session, at: Date.now() });
          break;
        }
        case 'error':
          setError(msg.code);
          if (!msg.inRoom) {
            store(SESSION_KEY, null);
            if (msg.code === 'roomNotFound') leaveLocally();
          }
          break;
        case 'left':
          store(SESSION_KEY, null);
          leaveLocally();
          break;
      }
    });
    const leaveLocally = () => {
      previous.current = null;
      meRef.current = null;
      setRoom(null);
      setMe(null);
      setDeadline(null);
    };
    return () => {
      off();
      socket.disconnect();
    };
  }, []);

  const send = (intent: ClientIntent) => {
    setError(null);
    if (socketRef.current && !sendIntent(socketRef.current, intent)) setConnected(false);
  };

  const nameFor = async (typed: string) => (TOY ? toyNickname() : typed);
  const actions = {
    local: (humans: boolean[], options: Options) => send({ type: 'startLocal', humans, options }),
    solo: (seats: number, options: Options) => send({ type: 'startSolo', seats, options }),
    create: async (name: string) => send({ type: 'createRoom', name: await nameFor(name) }),
    quick: async (name: string) => send({ type: 'quickJoin', name: await nameFor(name) }),
    join: async (code: string, name: string) => send({ type: 'joinRoom', roomCode: code, name: await nameFor(name) }),
  };

  const [confirmLeave, setConfirmLeave] = useState(false);
  const leave = () => {
    if (room?.game && room.game.winner === null) return setConfirmLeave(true);
    send({ type: 'leaveRoom' });
  };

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
      {(updating || !connected) && <div className="notice" role="status">{updating ? t.updating : t.offlineNotice}</div>}
      {error && <div className="notice error" role="alert">{t.errors[error]}</div>}
      <main>
        {!room || !me ? (
          <>
            <Entry t={t} linkCode={linkCode} actions={actions} />
            <FilingFooter filing={filing} />
          </>
        ) : room.game ? (
          <Game room={room} me={me} t={t} deadline={deadline} send={send} onPicture={() => setPictureOpen(true)} />
        ) : (
          <Lobby room={room} me={me} t={t} send={send} />
        )}
      </main>
      <Dialog open={confirmLeave} onClose={() => setConfirmLeave(false)} className="confirm">
        <p>{room?.local ? t.leaveLocal : t.leaveConfirm}</p>
        <div className="control-row">
          <span className="spacer" />
          <button className="ghost" onClick={() => setConfirmLeave(false)}>{t.stay}</button>
          <button className="default" onClick={() => { setConfirmLeave(false); send({ type: 'leaveRoom' }); }}>{t.leave}</button>
        </div>
      </Dialog>
      <RulesDialog open={rulesOpen} onClose={() => setRulesOpen(false)} t={t} />
      <Dialog open={logOpen && inGame} onClose={() => setLogOpen(false)} className="replay">
        {/* Mounted only while open, so it always opens on the latest turn. */}
        {logOpen && room?.game && me && <Replay room={room} me={me} t={t} onClose={() => setLogOpen(false)} />}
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
function RulesDialog({ open, onClose, t }: { open: boolean; onClose: () => void; t: ReturnType<typeof strings> }) {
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
      <h2>{t.rulesTitle}</h2>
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
  return (
    <dialog ref={ref} className={`panel ${className}`} onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      {children}
    </dialog>
  );
}

