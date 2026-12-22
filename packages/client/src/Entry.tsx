import { useState } from 'react';
import { DEFAULT_OPTIONS, DIFFICULTIES, isNamed, isValidNickname, levelFor, levelsFor, MAX_SEATS, type Options } from '@fenco/shared';
import { SEAT_COLORS } from './Board.tsx';
import { TOY } from './edition.ts';
import type { Strings } from './i18n.ts';
import { GoalPicture, PawnRow } from './Pictures.tsx';
import { store, stored } from './socket.ts';

interface EntryProps {
  t: Strings;
  linkCode: string | null;
  /** The code last tried, when no such room exists. */
  missingRoom: string | null;
  /** A way into a room is under way: nothing else can be started until it ends or Back drops it. */
  busy: boolean;
  actions: {
    local: (humans: boolean[], options: Options) => void;
    solo: (seats: number, options: Options) => void;
    create: (name: string) => void;
    quick: (name: string) => void;
    join: (code: string, name: string) => void;
    back: () => void;
  };
}

const SOLO_KEY = 'fenco_solo';
const LOCAL_KEY = 'fenco_local';
const NAME_KEY = 'fenco_name';

// The choices are drawn, so the switch needs no heading; the label and each option's name stay for screen readers.
export function Segmented<T extends string | number>({ label, value, options, onChange, disabled, rows = false }: { label: string; value: T; options: { value: T; label: string; picture: React.ReactNode }[]; onChange: (v: T) => void; disabled?: boolean; rows?: boolean }) {
  return (
    <div className={rows ? 'segmented rows' : 'segmented'} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.value)} type="button" role="radio" aria-checked={value === o.value} aria-label={o.label} title={o.label} className={value === o.value ? 'on' : ''} disabled={disabled} onClick={() => onChange(o.value)}>
          {o.picture}
        </button>
      ))}
    </div>
  );
}

/**
 * Expert and the named players show only for two players, as a second row with a line on how the picked one
 * plays; with more players, such a pick shows (and plays) as hard.
 */
export function Difficulty({ t, players, options, onChange, disabled }: { t: Strings; players: number; options: Options; onChange: (options: Options) => void; disabled?: boolean }) {
  const value = levelFor(players, options.difficulty);
  const levels = levelsFor(players);
  const named = levels.some(isNamed);
  return (
    <div className="difficulty">
      <Segmented label={t.difficulty} value={value} rows={named} disabled={disabled}
        options={levels.map((level) => ({ value: level, label: t[level], picture: t[level] }))}
        onChange={(difficulty) => onChange({ ...options, difficulty })} />
      {named && <p className="muted style-note">{isNamed(value) ? t.styles[value] : ' '}</p>}
    </div>
  );
}

export function goalOptions(t: Strings) {
  return (['opposite', 'center'] as const).map((mode) => ({ value: mode, label: mode === 'center' ? t.center : t.opposite, picture: <GoalPicture mode={mode} /> }));
}

// Room codes arrive pasted, spaced, or inside a whole Invite Link: keep the six hex characters.
export function cleanCode(raw: string): string {
  const fromLink = raw.match(/room=([0-9a-f]{6})/i)?.[1];
  return (fromLink ?? raw.replace(/[^0-9a-f]/gi, '')).slice(0, 6).toUpperCase();
}

/** A remembered choice of options, or the defaults when there is none or it no longer makes sense. */
function savedOptions(saved: Partial<Options> | undefined): Options {
  return { mode: saved?.mode === 'center' ? 'center' : DEFAULT_OPTIONS.mode, difficulty: DIFFICULTIES.find((d) => d === saved?.difficulty) ?? 'normal' };
}

/** Pass and Play seats: two to four, at least two of them people. */
function savedHumans(saved: unknown): boolean[] {
  const ok = Array.isArray(saved) && saved.length >= 2 && saved.length <= MAX_SEATS && saved.every((h) => typeof h === 'boolean') && saved.filter(Boolean).length >= 2;
  return ok ? saved : [true, true];
}

/** New seats are people; taking seats away turns the first ones into people until two are. */
export function resizeSeats(humans: readonly boolean[], n: number): boolean[] {
  const next = Array.from({ length: n }, (_, i) => humans[i] ?? true);
  for (let i = 0; next.filter(Boolean).length < 2; i++) next[i] = true;
  return next;
}

export function Entry({ t, linkCode, missingRoom, busy, actions }: EntryProps) {
  // Only one of the three forms is open at a time; each Back returns to the menu.
  const [view, setView] = useState<'menu' | 'local' | 'solo' | 'multi'>(linkCode ? 'multi' : 'menu');
  const saved = stored<{ seats: number; options: Options }>(SOLO_KEY);
  const [seats, setSeats] = useState(saved?.seats ?? 2);
  const [options, setOptions] = useState<Options>(savedOptions(saved?.options));
  const savedLocal = stored<{ humans: boolean[]; options: Options }>(LOCAL_KEY);
  const [humans, setHumans] = useState<boolean[]>(savedHumans(savedLocal?.humans));
  const [localOptions, setLocalOptions] = useState<Options>(savedOptions(savedLocal?.options));
  const people = humans.filter(Boolean).length;
  const [name, setName] = useState(stored<string>(NAME_KEY) ?? '');
  const [code, setCode] = useState(linkCode ?? '');
  const nameOk = TOY || isValidNickname(name);
  const codeOk = code.length === 6;
  const missing = missingRoom !== null && missingRoom === code;
  const back = () => { actions.back(); setCode(''); setView('menu'); };
  const remember = () => !TOY && store(NAME_KEY, name.trim());

  return (
    <div className="entry">
      <div className="masthead">
        <h1 className="masthead-title">{t.title}</h1>
        <EntryMark />
      </div>

      {view === 'menu' && (
        <div className="entry-form">
          <button className="default big" onClick={() => setView('local')}>{t.local}</button>
          <button className="primary big" onClick={() => setView('solo')}>{t.solo}</button>
          <button className="default big" onClick={() => setView('multi')}>{t.multi}</button>
        </div>
      )}

      {/* Pass and Play: one device handed round; each seat is a person or a computer, and two at least are people. */}
      {view === 'local' && (
        <form className="entry-form" onSubmit={(e) => { e.preventDefault(); store(LOCAL_KEY, { humans, options: localOptions }); actions.local(humans, { ...localOptions, difficulty: levelFor(humans.length, localOptions.difficulty) }); }}>
          <Segmented label={t.seats} value={humans.length} options={[2, 3, 4].map((n) => ({ value: n, label: t.players(n), picture: <PawnRow n={n} /> }))}
            onChange={(n) => setHumans(resizeSeats(humans, n))} />
          <ol className="roster local-roster" aria-label={t.players(humans.length)}>
            {humans.map((human, i) => (
              <li key={i}>
                <span className={`swatch seat-${SEAT_COLORS[i]}`} aria-hidden="true" />
                <span className="roster-name">{human ? t.localPlayer(i + 1) : t.computerSlot}</span>
                <Segmented label={t.localPlayer(i + 1)} value={human ? 'human' : 'computer'} disabled={human && people <= 2}
                  options={[{ value: 'human', label: t.human, picture: t.human }, { value: 'computer', label: t.computerSlot, picture: t.computerSlot }]}
                  onChange={(v) => setHumans(humans.map((h, j) => (j === i ? v === 'human' : h)))} />
              </li>
            ))}
          </ol>
          {humans.length >= 3 && <Segmented label={t.mode} value={localOptions.mode} options={goalOptions(t)} onChange={(mode) => setLocalOptions({ ...localOptions, mode })} />}
          {people < humans.length && <Difficulty t={t} players={humans.length} options={localOptions} onChange={setLocalOptions} />}
          <button className="primary big" type="submit" disabled={busy}>{t.start}</button>
          <button className="text" type="button" onClick={back}>{t.back}</button>
        </form>
      )}

      {view === 'solo' && (
        <form className="entry-form" onSubmit={(e) => { e.preventDefault(); store(SOLO_KEY, { seats, options }); actions.solo(seats, { ...options, difficulty: levelFor(seats, options.difficulty) }); }}>
          <Segmented label={t.seats} value={seats} options={[2, 3, 4].map((n) => ({ value: n, label: t.players(n), picture: <PawnRow n={n} /> }))} onChange={setSeats} />
          {seats >= 3 && <Segmented label={t.mode} value={options.mode} options={goalOptions(t)} onChange={(mode) => setOptions({ ...options, mode })} />}
          <Difficulty t={t} players={seats} options={options} onChange={setOptions} />
          <button className="primary big" type="submit" disabled={busy}>{t.start}</button>
          <button className="text" type="button" onClick={back}>{t.back}</button>
        </form>
      )}

      {view === 'multi' && (
        <form
          className="entry-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!nameOk || busy) return;
            remember();
            if (codeOk) actions.join(code, name);
            else actions.create(name);
          }}
        >
          {!TOY && (
            <input value={name} maxLength={40} autoComplete="nickname" placeholder={t.nickname} aria-label={t.nickname} onChange={(e) => setName(e.target.value)} autoFocus />
          )}
          {linkCode && codeOk ? (
            <button className="primary big" type="submit" disabled={!nameOk || busy}>
              {t.joinRoom} <strong className="code-inline">{linkCode}</strong>
            </button>
          ) : (
            <>
              <button className={codeOk ? 'default big' : 'primary big'} type="button" disabled={!nameOk || busy} onClick={() => { remember(); actions.create(name); }}>{t.createRoom}</button>
              <button className="default big" type="button" disabled={!nameOk || busy} onClick={() => { remember(); actions.quick(name); }}>{t.quickJoin}</button>
              <div className="code-row">
                <input className="code-input" value={code} placeholder={t.roomCode} aria-label={t.roomCode} inputMode="text" autoCapitalize="characters" autoComplete="off" spellCheck={false} aria-invalid={missing} aria-describedby={missing ? 'code-error' : undefined} onChange={(e) => setCode(cleanCode(e.target.value))} />
                <button className={codeOk ? 'primary' : 'default'} type="submit" disabled={!nameOk || !codeOk || busy}>{t.joinRoom}</button>
              </div>
              {missing && <p id="code-error" className="field-error" role="alert">{t.errors.roomNotFound}</p>}
            </>
          )}
          <button className="text" type="button" onClick={back}>{t.back}</button>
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
