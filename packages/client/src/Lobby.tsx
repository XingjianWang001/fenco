import { useEffect, useState } from 'react';
import { MAX_SEATS, type ClientIntent, type RoomView } from '@fenco/shared';
import { SEAT_COLORS } from './Board.tsx';
import { Segmented } from './Entry.tsx';
import { inviteLink, toyQrCode, toyShare } from './edition.ts';
import type { Strings } from './i18n.ts';

interface LobbyProps {
  room: RoomView;
  me: string;
  t: Strings;
  send: (intent: ClientIntent) => void;
}

export function Lobby({ room, me, t, send }: LobbyProps) {
  const isHost = room.hostId === me;
  const host = room.players.find((p) => p.id === room.hostId);
  const [copied, setCopied] = useState(false);
  const [share, setShare] = useState<((code: string) => void) | null>(null);
  const [qr, setQr] = useState<((code: string) => Promise<string>) | null>(null);
  const [qrImage, setQrImage] = useState<string | null>(null);
  const link = inviteLink(room.code);

  useEffect(() => {
    void toyShare().then((fn) => setShare(() => fn));
    void toyQrCode().then((fn) => setQr(() => fn));
  }, []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt(t.copy, link); // clipboard blocked: let them copy it by hand
    }
  };

  const name = (p: RoomView['players'][number]) => {
    if (p.id === me) return t.you;
    return p.isComputer ? t.computer(p.name) : p.name;
  };
  const enough = room.players.length >= 2;

  return (
    <div className="lobby">
      <section className="room-code">
        <span className="label">{t.roomCode}</span>
        <strong className="code">{room.code}</strong>
        <div className="invite">
          <button className="ghost" onClick={copy}>{copied ? t.copied : t.copy}</button>
          {share && <button className="ghost" onClick={() => share(room.code)}>{t.share}</button>}
          {qr && <button className="ghost" onClick={() => void qr(room.code).then(setQrImage, () => {})}>{t.qr}</button>}
        </div>
        {qrImage && <img className="qr" src={qrImage} alt={t.qr} width={240} height={240} onClick={() => setQrImage(null)} />}
      </section>

      <section className="roster">
        <h2 className="section-title">{t.players(room.players.length)}</h2>
        <ol>
          {room.players.map((p, i) => (
            <li key={p.id} className={p.connected ? '' : 'offline'}>
              <span className={`swatch seat-${SEAT_COLORS[i]}`} aria-hidden="true" />
              <span className="roster-name">{name(p)}</span>
              {p.id === room.hostId && <span className="tag">{t.host}</span>}
              {!p.connected && <span className="tag">{t.offline}</span>}
              {p.score > 0 && <span className="muted">{t.score(p.score)}</span>}
              {isHost && p.id !== me && <button className="text" onClick={() => send({ type: 'removePlayer', playerId: p.id })}>{t.remove}</button>}
            </li>
          ))}
        </ol>
        {isHost && room.players.length < MAX_SEATS && <button className="ghost" onClick={() => send({ type: 'addComputer' })}>{t.addComputer}</button>}
      </section>

      <section className="lobby-options">
        {isHost ? (
          <>
            {room.players.length >= 3 && (
              <Segmented label={t.mode} value={room.options.mode} options={[{ value: 'opposite', label: t.opposite }, { value: 'center', label: t.center }]} onChange={(mode) => send({ type: 'setOptions', options: { ...room.options, mode } })} />
            )}
            <Segmented label={t.pawns} value={room.options.pawns} options={[1, 2].map((n) => ({ value: n as 1 | 2, label: t.pawnCount(n) }))} onChange={(pawns) => send({ type: 'setOptions', options: { ...room.options, pawns } })} />
            <button className="primary big start" disabled={!enough} onClick={() => send({ type: 'startGame' })}>
              <span className={enough ? '' : 'hidden'}>{t.startGame}</span>
              <span className={enough ? 'hidden' : ''}>{t.tooFew}</span>
            </button>
          </>
        ) : (
          <>
            <p className="muted">
              {t.mode} {room.players.length >= 3 && room.options.mode === 'center' ? t.center : t.opposite} · {t.pawns} {t.pawnCount(room.options.pawns)}
            </p>
            <p className="muted">{t.waitingHost(host?.name ?? '')}</p>
          </>
        )}
      </section>
    </div>
  );
}
