import { useEffect, useState } from 'react';
import { MAX_SEATS, type ClientIntent, type RoomView } from '@fenco/shared';
import { SEAT_COLORS } from './Board.tsx';
import { copyText, selectAll } from './clipboard.ts';
import { Difficulty, goalOptions, Segmented } from './Entry.tsx';
import { computerName } from './Game.tsx';
import { inviteLink, toyQrCode, toyShare } from './edition.ts';
import type { Strings } from './i18n.ts';
import { GoalPicture, Icon } from './Pictures.tsx';

interface LobbyProps {
  room: RoomView;
  me: string;
  t: Strings;
  /** Offline, or not yet back in the seat: only what needs no server works. */
  suspended: boolean;
  send: (intent: ClientIntent) => void;
}

export function Lobby({ room, me, t, suspended, send }: LobbyProps) {
  const isHost = room.hostId === me;
  const host = room.players.find((p) => p.id === room.hostId);
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false); // the clipboard refused: the link to copy by hand
  const [share, setShare] = useState<((code: string) => void) | null>(null);
  const [qr, setQr] = useState<((code: string) => Promise<string>) | null>(null);
  const [qrImage, setQrImage] = useState<string | null>(null);
  const link = inviteLink(room.code);

  useEffect(() => {
    void toyShare().then((fn) => setShare(() => fn));
    void toyQrCode().then((fn) => setQr(() => fn));
  }, []);

  const copy = async (e: React.MouseEvent) => {
    setManual(false); // a second try puts the box back with its text selected again
    if (!(await copyText(link, e.currentTarget))) return setManual(true);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const name = (p: RoomView['players'][number]) => {
    if (p.id === me) return t.you;
    return p.isComputer ? computerName(p.name, room, t) : p.name;
  };
  const enough = room.players.length >= 2;

  const centre = room.players.length >= 3 && room.options.mode === 'center';
  const empty = Math.max(0, MAX_SEATS - room.players.length);

  return (
    <div className="lobby">
      <section className="room-code" aria-label={t.roomCode}>
        <div className="code-line">
          <strong className="code">{room.code}</strong>
          {isHost && room.open !== undefined && (
            <Segmented label={t.quickJoin} value={room.open ? 'open' : 'private'} disabled={suspended}
              options={[{ value: 'private', label: t.privateRoom, picture: t.privateRoom }, { value: 'open', label: t.openRoom, picture: t.openRoom }]}
              onChange={(v) => send({ type: 'setRoomOpen', open: v === 'open' })} />
          )}
        </div>
        <div className="invite">
          <button className="ghost" onClick={copy}>{copied ? t.copied : t.copy}</button>
          {share && <button className="ghost" onClick={() => share(room.code)}>{t.share}</button>}
          {qr && <button className="ghost" onClick={() => void qr(room.code).then(setQrImage, () => {})}>{t.qr}</button>}
        </div>
        {manual && <input className="invite-link" readOnly value={link} aria-label={t.copy} autoFocus ref={selectAll} onFocus={(e) => e.currentTarget.select()} />}
        {qrImage && <img className="qr" src={qrImage} alt={t.qr} width={240} height={240} onClick={() => setQrImage(null)} />}
      </section>

      {/* Four chairs: the empty ones show how many more can sit, and the host fills one with a computer. */}
      <ol className="roster" aria-label={t.players(room.players.length)}>
        {room.players.map((p, i) => (
          <li key={p.id} className={p.connected ? '' : 'offline'}>
            <span className={`swatch seat-${SEAT_COLORS[i]}`} aria-hidden="true" />
            <span className="roster-name">{name(p)}</span>
            {p.id === room.hostId && <span className="host" title={t.host} aria-label={t.host} role="img"><Icon name="host" /></span>}
            {!p.connected && <span className="tag">{t.offline}</span>}
            {p.score > 0 && <span className="muted">{t.score(p.score)}</span>}
            {isHost && p.id !== me && (
              <button className="icon-button" aria-label={t.remove(name(p))} title={t.remove(name(p))} disabled={suspended} onClick={() => send({ type: 'removePlayer', playerId: p.id })}><Icon name="close" /></button>
            )}
          </li>
        ))}
        {Array.from({ length: empty }, (_, i) => (
          <li key={`empty${i}`} className="empty">
            {isHost && i === 0
              ? <button className="add" aria-label={t.addComputer} disabled={suspended} onClick={() => send({ type: 'addComputer' })}><Icon name="plus" />{t.computerSlot}</button>
              : <span className={`swatch seat-${SEAT_COLORS[room.players.length + i]} vacant`} aria-hidden="true" />}
          </li>
        ))}
      </ol>

      <section className="lobby-options">
        {isHost ? (
          <>
            {room.players.length >= 3 && (
              <Segmented label={t.mode} value={room.options.mode} options={goalOptions(t)} disabled={suspended} onChange={(mode) => send({ type: 'setOptions', options: { ...room.options, mode } })} />
            )}
            {room.players.some((p) => p.isComputer) && (
              <Difficulty t={t} players={room.players.length} options={room.options} disabled={suspended} onChange={(options) => send({ type: 'setOptions', options })} />
            )}
            <button className="primary big start" disabled={!enough || suspended} onClick={() => send({ type: 'startGame' })}>
              <span className={enough ? '' : 'hidden'}>{t.start}</span>
              <span className={enough ? 'hidden' : ''}>{t.tooFew}</span>
            </button>
          </>
        ) : (
          <div className="waiting">
            {room.players.length >= 3 && <GoalPicture mode={centre ? 'center' : 'opposite'} label={`${t.mode} ${centre ? t.center : t.opposite}`} />}
            <p className="muted">{t.waitingHost(host?.name ?? '')}</p>
          </div>
        )}
      </section>
    </div>
  );
}
