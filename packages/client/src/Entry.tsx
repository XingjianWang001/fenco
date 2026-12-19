import { useState } from 'react';
import { DEFAULT_OPTIONS, DIFFICULTIES, isValidNickname, levelFor, levelsFor, type Options } from '@fenco/shared';
import { TOY } from './edition.ts';
import type { Strings } from './i18n.ts';
import { GoalPicture, PawnRow } from './Pictures.tsx';
import { store, stored } from './socket.ts';

interface EntryProps {
  t: Strings;
  linkCode: string | null;
  actions: {
    solo: (seats: number, options: Options) => void;
    create: (name: string) => void;
    quick: (name: string) => void;
    join: (code: string, name: string) => void;
  };
}

const SOLO_KEY = 'fenco_solo';
const NAME_KEY = 'fenco_name';

// The choices are drawn, so the switch needs no heading; the label and each option's name stay for screen readers.
export function Segmented<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string; picture: React.ReactNode }[]; onChange: (v: T) => void }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.value)} type="button" role="radio" aria-checked={value === o.value} aria-label={o.label} title={o.label} className={value === o.value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.picture}
        </button>
      ))}
    </div>
  );
}

/** Expert shows only for two players; with more, an expert pick shows (and plays) as hard. */
export function Difficulty({ t, players, options, onChange }: { t: Strings; players: number; options: Options; onChange: (options: Options) => void }) {
  return <Segmented label={t.difficulty} value={levelFor(players, options.difficulty)}
    options={levelsFor(players).map((value) => ({ value, label: t[value], picture: t[value] }))}
    onChange={(difficulty) => onChange({ ...options, difficulty })} />;
}

export function goalOptions(t: Strings) {
  return (['opposite', 'center'] as const).map((mode) => ({ value: mode, label: mode === 'center' ? t.center : t.opposite, picture: <GoalPicture mode={mode} /> }));
}

// Room codes arrive pasted, spaced, or inside a whole Invite Link: keep the six hex characters.
export function cleanCode(raw: string): string {
  const fromLink = raw.match(/room=([0-9a-f]{6})/i)?.[1];
  return (fromLink ?? raw.replace(/[^0-9a-f]/gi, '')).slice(0, 6).toUpperCase();
}

export function Entry({ t, linkCode, actions }: EntryProps) {
  const [view, setView] = useState<'menu' | 'solo' | 'multi'>(linkCode ? 'multi' : 'menu');
  const saved = stored<{ seats: number; options: Options }>(SOLO_KEY);
  const [seats, setSeats] = useState(saved?.seats ?? 2);
  const [options, setOptions] = useState<Options>({ mode: saved?.options?.mode ?? DEFAULT_OPTIONS.mode, difficulty: DIFFICULTIES.find((d) => d === saved?.options?.difficulty) ?? 'normal' });
  const [name, setName] = useState(stored<string>(NAME_KEY) ?? '');
  const [code, setCode] = useState(linkCode ?? '');
  const nameOk = TOY || isValidNickname(name);
  const remember = () => !TOY && store(NAME_KEY, name.trim());

  return (
    <div className="entry">
      <div className="masthead">
        <h1 className="masthead-title">{t.title}</h1>
        <EntryMark />
      </div>

      {view === 'menu' && (
        <div className="entry-form">
          <button className="primary big" onClick={() => setView('solo')}>{t.solo}</button>
          <button className="default big" onClick={() => setView('multi')}>{t.multi}</button>
        </div>
      )}

      {view === 'solo' && (
        <form className="entry-form" onSubmit={(e) => { e.preventDefault(); store(SOLO_KEY, { seats, options }); actions.solo(seats, { ...options, difficulty: levelFor(seats, options.difficulty) }); }}>
          <Segmented label={t.seats} value={seats} options={[2, 3, 4].map((n) => ({ value: n, label: t.players(n), picture: <PawnRow n={n} /> }))} onChange={setSeats} />
          {seats >= 3 && <Segmented label={t.mode} value={options.mode} options={goalOptions(t)} onChange={(mode) => setOptions({ ...options, mode })} />}
          <Difficulty t={t} players={seats} options={options} onChange={setOptions} />
          <button className="primary big" type="submit">{t.start}</button>
          <button className="text" type="button" onClick={() => setView('menu')}>{t.back}</button>
        </form>
      )}

      {view === 'multi' && (
        <form
          className="entry-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!nameOk) return;
            remember();
            if (code.length === 6) actions.join(code, name);
            else actions.create(name);
          }}
        >
          {!TOY && (
            <input value={name} maxLength={40} autoComplete="nickname" placeholder={t.nickname} aria-label={t.nickname} onChange={(e) => setName(e.target.value)} autoFocus />
          )}
          {linkCode ? (
            <button className="primary big" type="submit" disabled={!nameOk}>
              {t.joinRoom} <strong className="code-inline">{linkCode}</strong>
            </button>
          ) : (
            <>
              <button className={code.length === 6 ? 'default big' : 'primary big'} type="button" disabled={!nameOk} onClick={() => { remember(); actions.create(name); }}>{t.createRoom}</button>
              <button className="default big" type="button" disabled={!nameOk} onClick={() => { remember(); actions.quick(name); }}>{t.quickJoin}</button>
              <div className="code-row">
                <input className="code-input" value={code} placeholder={t.roomCode} aria-label={t.roomCode} inputMode="text" autoCapitalize="characters" autoComplete="off" spellCheck={false} onChange={(e) => setCode(cleanCode(e.target.value))} />
                <button className={code.length === 6 ? 'primary' : 'default'} type="submit" disabled={!nameOk || code.length !== 6}>{t.joinRoom}</button>
              </div>
            </>
          )}
          <button className="text" type="button" onClick={() => { setCode(''); setView('menu'); if (linkCode) history.replaceState(null, '', window.location.pathname); }}>{t.back}</button>
        </form>
      )}
    </div>
  );
}

// The entry's one picture, and its one moment: a brass wall drops between two pawns, which is the whole game.
function EntryMark() {
  return (
    <svg className="entry-mark" viewBox="0 0 120 64" aria-hidden="true">
      <rect x="0" y="0" width="120" height="64" rx="10" className="mark-frame" />
      {Array.from({ length: 12 }, (_, i) => (
        <rect key={i} x={6 + (i % 6) * 18.3} y={6 + Math.floor(i / 6) * 26} width="16" height="24" rx="3" className="mark-cell" />
      ))}
      {/* Two cells long, like every wall: under the ivory pawn's column and the ebony pawn's, so it blocks both. */}
      <rect x="42.3" y="30.5" width="34.9" height="3.6" rx="1.8" className="mark-wall" />
      <circle cx="51" cy="18" r="7" className="mark-pawn ivory" />
      <circle cx="69" cy="44" r="7" className="mark-pawn ebony" />
    </svg>
  );
}

export interface Filing {
  icp: string;
  police?: { code: string; label: string };
}

export function FilingFooter({ filing }: { filing?: Filing }) {
  if (!filing) return null;
  return (
    <footer className="filing">
      <a href="https://beian.miit.gov.cn/" target="_blank" rel="noreferrer">{filing.icp}</a>
      {filing.police && (
        <a href={`https://beian.mps.gov.cn/#/query/webSearch?code=${encodeURIComponent(filing.police.code)}`} target="_blank" rel="noreferrer">
          <img src="/beian-police.png" alt="" width={14} height={15} />
          {filing.police.label}
        </a>
      )}
    </footer>
  );
}
