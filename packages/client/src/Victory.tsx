import { Fragment, useEffect, useRef, useState, type Ref } from 'react';
import type { RoomView } from '@fenco/shared';
import { Board, SEAT_COLORS } from './Board.tsx';
import { toyPicture } from './edition.ts';
import type { Strings } from './i18n.ts';
import { pathOf, wallOwners } from './log.ts';
import { Icon } from './Pictures.tsx';

// The victory picture (战绩图): the final board and who played, as one PNG the winner can share or save. It is made here on the
// device and kept nowhere. Drawn as an SVG with the real Board inside, then painted onto a canvas.

/** The winner sits at this device, so it gets to make the picture. */
export function hasVictory(room: RoomView, me: string): boolean {
  const winner = room.game?.winner ?? null;
  const seat = winner === null ? undefined : room.seats[winner];
  return seat !== undefined && !seat.isComputer && (Boolean(room.local) || seat.id === me);
}

/** The headline and each seat's name, worded for whoever receives the picture: a computer always says it is one and how
 *  strong, and the person in a solo game, who has no name, is "me", the one sending it. */
export function victoryWords(room: RoomView, t: Strings): { headline: string; names: string[] } {
  const level = t[room.options.difficulty ?? 'normal'];
  const computers = room.seats.filter((s) => s.isComputer).length;
  const solo = room.solo && !room.local;
  const names = room.seats.map((s, seat) => {
    if (s.isComputer) return `${computers === 1 ? t.computerSlot : t.computer(s.name)} · ${level}`;
    if (room.local) return t.localPlayer(seat + 1);
    return solo ? t.victoryMe : s.name;
  });
  const winner = room.game!.winner!;
  if (!solo) return { headline: t.wins(names[winner]), names };
  return { headline: computers === 1 ? t.beat(names[1 - winner]) : t.beatComputers(computers, level), names };
}

// An SVG drawn as an image can't read the page's stylesheet, so the picture carries its own copy of the board's look. The build's
// fallbacks for old WebViews don't reach in here either, so these are the tokens of style.css in hex; Victory.test.ts keeps them in step.
export const HEX = {
  linen: '#f6efe3', paper: '#fdfaf3', hairline: '#d7c8b6', ink: '#39261b', 'ink-2': '#675345',
  walnut: '#7d4e33', 'walnut-lo': '#5e3722', groove: '#67432e', maple: '#d9b385', 'maple-hi': '#e2c69b', 'brass-lo': '#a56c26', brass: '#d6a044',
  ivory: '#faf5e8', ebony: '#382a23', vermilion: '#d24f36', celadon: '#5ca28b', 'ebony-wall': '#1e130e',
};
const SERIF = "'Noto Serif SC', 'Songti SC', 'STSong', 'SimSun', Georgia, serif";
const SANS = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', Roboto, sans-serif";
const CSS = `
.victory .page { fill: ${HEX.linen}; }
.victory text { fill: ${HEX.ink}; }
.victory .headline, .victory .brand { font-family: ${SERIF}; font-weight: 600; fill: ${HEX['walnut-lo']}; }
.victory .name { font-family: ${SANS}; font-weight: 600; }
.victory .dot { font-family: ${SANS}; }
.victory .facts { font-family: ${SANS}; font-size: 30px; fill: ${HEX['ink-2']}; }
.victory .card { fill: ${HEX.paper}; stroke: ${HEX.hairline}; stroke-width: 2; }
.victory .card.won { stroke: ${HEX['brass-lo']}; stroke-width: 5; }
.victory .out { opacity: 0.5; }
.victory .board-frame { fill: ${HEX.walnut}; }
.victory .board-bed { fill: ${HEX.groove}; }
.victory .cell { fill: ${HEX.maple}; }
.victory .goal-tint, .victory .home { opacity: 0.45; }
.victory .goal-tint.seat-ivory { opacity: 0.8; }
.victory .my-target { fill: none; stroke: ${HEX['brass-lo']}; stroke-width: 0.05; stroke-dasharray: 0.12 0.08; }
.victory .goal-center rect { fill: ${HEX['maple-hi']}; stroke: ${HEX['brass-lo']}; stroke-width: 0.05; }
.victory .goal-center path { fill: ${HEX['brass-lo']}; }
.victory .path { fill: none; stroke: ${HEX['walnut-lo']}; stroke-opacity: 0.65; stroke-width: 0.1; stroke-linecap: round; stroke-linejoin: round; stroke-dasharray: 0 0.2; }
.victory .wall { fill: ${HEX.brass}; stroke: ${HEX['brass-lo']}; stroke-width: 0.03; }
.victory .pawn-shadow { fill: rgb(49,28,15); fill-opacity: 0.35; }
.victory .pawn-body { stroke: rgb(49,28,15); stroke-opacity: 0.35; stroke-width: 0.025; }
.victory .pawn-top { fill: rgb(255,255,255); fill-opacity: 0.18; }
.victory .pawn.winner .pawn-body { stroke: ${HEX['brass-lo']}; stroke-opacity: 1; stroke-width: 0.08; }
${SEAT_COLORS.map((c) => `.victory .wall.seat-${c}, .victory .goal-tint.seat-${c}, .victory .home.seat-${c}, .victory .swatch.seat-${c}, .victory .seat-${c} .pawn-body { fill: ${HEX[c]}; }`).join('\n')}
.victory .wall.seat-ivory { stroke: #8e7d6a; }
.victory .wall.seat-ebony { fill: ${HEX['ebony-wall']}; stroke: ${HEX.ivory}; stroke-width: 0.06; }
.victory .wall.seat-vermilion { stroke: #892c1a; }
.victory .wall.seat-celadon { stroke: #25624f; }
.victory .swatch { stroke: #aa9c8a; stroke-width: 2; }
`;

const W = 1080;
const MARGIN = 48;
const INNER = W - 2 * MARGIN;
const BOARD_Y = 160;
const CARD = { w: (INNER - 16) / 2, h: 84, gap: 16 };

/** The font size, `size` at most, at which `text` is no wider than `max`; a nickname can be twelve of anything. */
function fit(text: string, family: string, size: number, max: number): number {
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.font = `600 ${size}px ${family}`;
  return Math.min(size, Math.floor((size * max) / ctx.measureText(text).width));
}

const day = (at: Date) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;

function VictoryPicture({ room, t, at, svgRef }: { room: RoomView; t: Strings; at: Date; svgRef: Ref<SVGSVGElement> }) {
  const game = room.game!;
  const winner = game.winner!;
  const { headline, names } = victoryWords(room, t);
  const cardsY = BOARD_Y + INNER + 24;
  const footY = cardsY + Math.ceil(names.length / 2) * (CARD.h + CARD.gap) + 56;
  const height = footY + 44;
  return (
    <svg ref={svgRef} xmlns="http://www.w3.org/2000/svg" className="victory" width={W} height={height} viewBox={`0 0 ${W} ${height}`} role="img" aria-label={headline}>
      <style>{CSS}</style>
      <rect className="page" width={W} height={height} />
      <text className="headline" x={MARGIN} y={108} style={{ fontSize: fit(headline, SERIF, 68, INNER) }}>
        {/* A Song face gives the dot a whole square of its own, which leaves a hole between spaces. */}
        {headline.split('·').map((part, i) => <Fragment key={i}>{i > 0 && <tspan className="dot">·</tspan>}{part}</Fragment>)}
      </text>
      {/* A board fills the box it is put in. Seen from the winner's chair, so their path always climbs from the bottom. */}
      <svg x={MARGIN} y={BOARD_Y} width={INNER} height={INNER}>
        <Board game={game} turns={game.sides[winner]} mySeat={winner} selected={false} destinations={[]} pendingMove={null} pendingWall={null}
          owners={wallOwners(room.log ?? [])} path={pathOf(room.log ?? [], winner)} label="" />
      </svg>
      {names.map((name, seat) => (
        <g key={seat} className={game.out[seat] ? 'out' : undefined} transform={`translate(${MARGIN + (seat % 2) * (CARD.w + CARD.gap)} ${cardsY + Math.floor(seat / 2) * (CARD.h + CARD.gap)})`}>
          <rect className={`card${seat === winner ? ' won' : ''}`} width={CARD.w} height={CARD.h} rx={24} />
          <circle className={`swatch seat-${SEAT_COLORS[seat]}`} cx={44} cy={CARD.h / 2} r={17} />
          <text className="name" x={78} y={CARD.h / 2 + 12} style={{ fontSize: fit(name, SANS, 34, CARD.w - 78 - 24) }}>{name}</text>
        </g>
      ))}
      <text className="brand" x={MARGIN} y={footY} style={{ fontSize: 44 }}>{t.title}</text>
      <text className="facts" x={W - MARGIN} y={footY} textAnchor="end">{`${t.turnCount(game.turns)} · ${day(at)}`}</text>
    </svg>
  );
}

/** The picture as a PNG: nothing in the SVG comes from outside it, so the canvas stays readable. */
async function toPng(svg: SVGSVGElement): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = svg.width.baseVal.value;
    canvas.height = svg.height.baseVal.value;
    canvas.getContext('2d')!.drawImage(image, 0, 0);
    return await new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('toBlob'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

const dataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

type Outlet = { label: 'share' | 'saveToAlbum' | 'savePicture'; run: () => Promise<unknown> };

/** Where the picture can go: the Bilibili app's own share and album, else the system's share sheet where there is one, and a download. */
async function outletsFor(png: Blob, image: string, name: string): Promise<Outlet[]> {
  const toy = await toyPicture();
  const outlets: Outlet[] = [];
  // Closing the app's panel rejects like a real failure would, so neither is reported.
  if (toy.share) outlets.push({ label: 'share', run: () => toy.share!(image).catch(() => {}) });
  if (toy.save) outlets.push({ label: 'saveToAlbum', run: () => toy.save!(image) });
  if (outlets.length) return outlets;
  const files = [new File([png], name, { type: 'image/png' })];
  if (navigator.canShare?.({ files })) outlets.push({ label: 'share', run: () => navigator.share({ files }) });
  outlets.push({
    label: 'savePicture',
    run: async () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(png);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    },
  });
  return outlets;
}

// The share sheet closed, or already open from a double tap.
const cancelled = (e: unknown) => e instanceof DOMException && (e.name === 'AbortError' || e.name === 'InvalidStateError');

/** The dialog's content: the picture and what can be done with it. */
export function Victory({ room, t, onClose }: { room: RoomView; t: Strings; onClose: () => void }) {
  const svg = useRef<SVGSVGElement>(null);
  const [at] = useState(() => new Date());
  const [ready, setReady] = useState<{ image: string; outlets: Outlet[] } | null>(null);
  const [said, setSaid] = useState<'saved' | 'pictureFailed' | null>(null);

  // Painted as soon as the dialog opens: a share must start inside the tap itself, with no time left to paint then.
  useEffect(() => {
    let open = true;
    void (async () => {
      const png = await toPng(svg.current!);
      const image = await dataUrl(png);
      const outlets = await outletsFor(png, image, `fenco-${day(at)}.png`);
      if (open) setReady({ image, outlets });
    })().catch(() => open && setSaid('pictureFailed'));
    return () => { open = false; };
  }, [at]);

  const run = async ({ label, run }: Outlet) => {
    setSaid(null);
    try {
      await run();
      if (label === 'saveToAlbum') setSaid('saved'); // a download shows itself
    } catch (e) {
      if (!cancelled(e)) setSaid('pictureFailed');
    }
  };

  return (
    <div className="victory-body">
      <div className="victory-head">
        <h2>{t.victory}</h2>
        <button className="icon-button" aria-label={t.back} title={t.back} onClick={onClose}><Icon name="close" /></button>
      </div>
      {/* Once painted, the preview is the PNG itself, so a long press can save it where nothing else can. */}
      <div className="victory-frame">
        {ready ? <img src={ready.image} alt={victoryWords(room, t).headline} /> : <VictoryPicture room={room} t={t} at={at} svgRef={svg} />}
      </div>
      <div className="control-row">
        {ready?.outlets.map((o, i) => <button key={o.label} className={i ? 'default' : 'primary'} onClick={() => void run(o)}>{t[o.label]}</button>)}
        <span className="muted" role="status">{said && t[said]}</span>
      </div>
    </div>
  );
}
