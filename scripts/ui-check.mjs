// Real-browser check: builds the client, starts a server and headless Chrome on free ports, plays a solo turn and opens a
// multiplayer room with a socket.io bot, and saves screenshots. Adapted from coup_online's scripts/ui-check.mjs.
//   node scripts/ui-check.mjs [out-dir]   env: W/H viewport, MOBILE=1, LOCALE=zh|en, NO_BUILD=1, CHROME=path
// CHROME may be as old as the app WebViews the Toy Edition meets (Chromium 87; CI runs both), so the page scripts here keep to what it has.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const { io } = createRequire(join(ROOT, 'packages/client/package.json'))('socket.io-client');
const WIN = process.platform === 'win32';
const CHROME = process.env.CHROME
  ?? (WIN ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
const TOTAL_TIMEOUT_MS = 100_000;
const STEP_TIMEOUT_MS = 10_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const withTimeout = (promise, ms, what) =>
  Promise.race([promise, sleep(ms).then(() => { throw new Error(`超时：${what}`); })]);

const children = [];
const sockets = [];
let profileDir = null;

// 子进程以独立进程组启动，结束时整组 kill，连同 tsx/Chrome 派生的孙进程（Windows 没有进程组，用 taskkill /T 结束整棵进程树）
function launch(cmd, args, opts) {
  const child = spawn(cmd, args, { ...opts, detached: !WIN, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  return child;
}

async function cleanup() {
  for (const s of sockets) s.close();
  if (WIN) {
    for (const child of children) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    for (const child of children) {
      try { process.kill(-child.pid, 'SIGTERM'); } catch {}
    }
    await sleep(500);
    for (const child of children) {
      try { process.kill(-child.pid, 'SIGKILL'); } catch {}
    }
  }
  // Chrome 退出后文件锁还要一会儿才释放（Windows 上会 EPERM），重试几次
  if (profileDir) {
    try { rmSync(profileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
    catch (error) { console.warn('⚠️ 未能删除 Chrome 配置目录', profileDir, error.code); }
  }
}

const freePort = () => new Promise((r) => {
  const srv = createServer().listen(0, () => { const { port } = srv.address(); srv.close(() => r(port)); });
});

async function startServer(serverEnv = {}) {
  if (!process.env.NO_BUILD) {
    const build = spawnSync('pnpm --filter @fenco/client build', { cwd: ROOT, stdio: 'inherit', shell: true }); // Windows 上 pnpm 是 .cmd，只能经 shell 启动
    if (build.status !== 0) throw new Error('前端构建失败');
  }
  const port = await freePort();
    const server = launch(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd: join(ROOT, 'packages/server'),
    env: { ...process.env, ...serverEnv, PORT: String(port) },
  });
  let log = '';
  server.stdout.on('data', (d) => (log += d));
  server.stderr.on('data', (d) => (log += d));
  const url = `http://127.0.0.1:${port}`; // not localhost: there engine.io ignores the browser going offline
  await withTimeout((async () => { for (;;) { try { if ((await fetch(url)).ok) return; } catch {} await sleep(200); } })(), 20_000, `服务端启动\n${log}`);
  return { url };
}

async function startChrome() {
  profileDir = mkdtempSync(join(tmpdir(), 'fenco-ui-check-'));
  // On a current Linux, Chromium 87's page process never answers with its seccomp filter on (most likely the filter predates the clone3
  // call that glibc 2.34+ makes). Only our own build is opened here, so go without that filter.
  const linux = process.platform === 'linux' ? ['--disable-seccomp-filter-sandbox'] : [];
  const chrome = launch(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profileDir}`, '--no-first-run', ...linux, 'about:blank'], {});
  let startupLog = '';
  chrome.stderr.on('data', chunk => { startupLog = (startupLog + chunk).slice(-4096); });
  // 端口 0 让 Chrome 自选端口，写在配置目录的 DevToolsActivePort 里
  let port;
  const deadline = Date.now() + 60_000; // CI 冷启动时 Chrome 曾近 30 秒才开始输出
  while (!port) {
    if (chrome.exitCode !== null || chrome.signalCode !== null) {
      throw new Error(`Chrome 启动时退出（${chrome.signalCode ?? chrome.exitCode}）\n${startupLog}`);
    }
    if (Date.now() >= deadline) throw new Error(`超时：Chrome 启动\n${startupLog}`);
    try {
      const firstLine = readFileSync(join(profileDir, 'DevToolsActivePort'), 'utf8').split('\n')[0].trim();
      if (/^\d+$/.test(firstLine)) port = firstLine;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (!port) await sleep(100);
  }
  // Chromium 87 writes the port some 50 ms before its page is listed
  let page;
  while (!page) {
    page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
    if (!page && Date.now() >= deadline) throw new Error(`超时：Chrome 页面\n${startupLog}`);
    if (!page) await sleep(50);
  }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await withTimeout(new Promise((r) => ws.addEventListener('open', r)), STEP_TIMEOUT_MS, 'CDP 连接');
  let seq = 0;
  const pending = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  return (method, params = {}) => withTimeout(new Promise((r, reject) => {
    const id = ++seq;
    pending.set(id, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : r(m.result)));
    ws.send(JSON.stringify({ id, method, params }));
  }), STEP_TIMEOUT_MS, method);
}


async function main() {
  const out = resolve(process.argv[2] ?? join(tmpdir(), 'fenco-ui-check-shots'));
  mkdirSync(out, { recursive: true });
  const { url } = await startServer({ COMPUTER_DELAY_MS: '300' });
  const cdp = await startChrome();
  const [W, H] = [Number(process.env.W ?? 390), Number(process.env.H ?? 844)];
  const mobile = process.env.MOBILE !== '0';
  await cdp('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 2, mobile });
  await cdp('Page.enable');
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('fenco_locale', ${JSON.stringify(JSON.stringify(process.env.LOCALE ?? 'zh'))})` });
  // Uncaught page errors (React reports render crashes here too), read back at the end and on a failed step.
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `window.__errors = []; addEventListener('error', (e) => window.__errors.push(String(e.error?.stack ?? e.message)));` });
  const errors = [];
  await cdp('Runtime.enable');

  const evaluate = async (expr) => {
    const r = await cdp('Runtime.evaluate', { expression: `(async () => (${expr}))()`, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`page script error: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  };
  const waitFor = (selector, ms = STEP_TIMEOUT_MS) => withTimeout((async () => {
    while (!(await evaluate(`!!document.querySelector(${JSON.stringify(selector)})`))) await sleep(100);
  })(), ms, `wait for ${selector}`);
  // A button by its name: the aria-label when it has one (icon and picture buttons), else its text.
  const click = (textPattern) => evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find((b) => new RegExp(${JSON.stringify(textPattern)}).test((b.getAttribute('aria-label') ?? b.textContent).trim()) && !b.disabled);
    if (!b) throw new Error('no enabled button ' + ${JSON.stringify(textPattern)});
    b.click();
  })()`);
  const type = (selector, value) => evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  // A real press and release at a point, so the board's pointer handlers run.
  const tap = async (x, y) => {
    for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  };
  const centerOf = (selector) => evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  const text = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ''`);
  const shot = async (name) => {
    const { data } = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const file = join(out, `${name}.png`);
    writeFileSync(file, Buffer.from(data, 'base64'));
    console.log('shot', file);
    // A colour the browser cannot use leaves an SVG fill at its initial black (an old WebView and oklch(), say); nothing here is meant to be black.
    const black = await evaluate(`[...document.querySelectorAll('svg rect, svg circle, svg ellipse, svg path, svg polygon')]
      .filter((e) => !e.closest('defs, clipPath, mask') && getComputedStyle(e).fill === 'rgb(0, 0, 0)')
      .map((e) => e.tagName + '.' + [...e.classList].join('.') + ' in ' + (e.closest('svg').getAttribute('class') ?? 'svg'))`);
    if (black.length) throw new Error(`${name}: painted black, the fallback for a colour the browser could not use: ${[...new Set(black)].join(', ')}`);
  };

  await cdp('Page.navigate', { url });
  await waitFor('.masthead-title');
  await sleep(1800);
  await shot('1-entry');
  await click('^规则$');
  await waitFor('dialog.rules[open]');
  await sleep(400);
  await shot('0-rules');
  // The dialog scrolls by itself and the page under it stays put until it closes.
  const scrolling = () => evaluate(`[getComputedStyle(document.documentElement).overflowY, getComputedStyle(document.querySelector('dialog.rules')).position, getComputedStyle(document.querySelector('dialog.rules')).overflowY].join(' ')`);
  if ((await scrolling()) !== 'hidden fixed auto') throw new Error(`page not held behind the rules: ${await scrolling()}`);
  await evaluate(`document.querySelector('dialog.rules').close()`);
  await withTimeout((async () => { while (!(await scrolling()).startsWith('visible')) await sleep(50); })(), STEP_TIMEOUT_MS, 'page scrolls again after the rules');

  // Solo: two players
  await click('^单人$');
  await waitFor('.segmented');
  await click('^Alan$');
  await waitFor('[aria-label="Alan"][aria-checked="true"]');
  if (!(await evaluate(`document.querySelector('.style-note').textContent.trim()`))) throw new Error('no line on how the named player plays');
  await sleep(400);
  await shot('2a-solo-named');
  await click('^超强$');
  await waitFor('[aria-label="超强"][aria-checked="true"]');
  if (await evaluate(`document.querySelector('.style-note').textContent.trim()`)) throw new Error('a style line shown for a plain level');
  await click('^玩家 3/4$');
  await waitFor('[aria-label="困难"][aria-checked="true"]'); // expert is two-player only: shown as hard
  if (await evaluate(`!!document.querySelector('[aria-label="超强"], [aria-label="Alan"]')`)) throw new Error('expert or a named player offered for three players');
  await sleep(1000);
  await shot('2-solo-setup');
  await click('^玩家 2/4$');
  await waitFor('[aria-label="超强"][aria-checked="true"]');
  await click('^开始$');
  await waitFor('.board');
  await sleep(400);
  await shot('3-solo-board');
  // Watched in the page so a quick computer reply can't slip between two polls: the turn leaves us, then comes back.
  const watchTurn = () => evaluate(`void (window.__turnBack = new Promise((res) => {
    let left = false;
    const tick = () => {
      const mine = !!document.querySelector('.controls.mine');
      if (!mine) left = true;
      // The board's key listener is attached after the paint that shows our turn; a key pressed before that is lost
      if (left && mine) return requestAnimationFrame(() => setTimeout(() => res(true), 50));
      setTimeout(tick, 10);
    };
    tick();
  }))`);
  const myTurnAgain = (label) => withTimeout(evaluate('window.__turnBack'), STEP_TIMEOUT_MS, label).catch(async (e) => {
    await shot(`fail-${label.replace(/\W+/g, '-')}`);
    console.log('prompt at failure:', await text('.prompt'), '| notice:', await text('.notice'));
    console.log('page errors:', await evaluate(`window.__errors ?? []`));
    throw e;
  });

  // Cut off during your own turn: the board says so and waits, then the same turn is there to play
  const offline = (on) => cdp('Network.emulateNetworkConditions', { offline: on, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await cdp('Network.enable');
  await waitFor('.destination');
  await offline(true);
  await waitFor('.notice');
  if (await evaluate(`!!document.querySelector('.board .destination')`)) throw new Error('a step is offered while offline');
  await shot('3b-offline');
  await offline(false);

  // Turn 1: tapping a lit square steps at once
  await waitFor('.destination');
  await watchTurn();
  await tap(...(await centerOf('.destination')));
  await sleep(150);
  await shot('4-solo-step');
  await myTurnAgain('computer reply 1');

  // Turn 2: a press-and-release on a groove between squares drops a wall at once
  const boardPoint = (x, y) => evaluate(`(() => { const p = new DOMPoint(${x}, ${y}).matrixTransform(document.querySelector('.board').getScreenCTM()); return [p.x, p.y]; })()`);
  const escape = async () => {
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    // Written without :has(), which an old CHROME (see the header) cannot parse
    await withTimeout((async () => {
      while (!(await evaluate(`!document.querySelector('.board .wall.preview') && !!document.querySelector('.board .destination')`))) await sleep(100);
    })(), STEP_TIMEOUT_MS, 'held wall put back');
  };
  await sleep(100); // the page listens for keys a frame after the turn shows
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'v', code: 'KeyV', windowsVirtualKeyCode: 86 });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'v', code: 'KeyV', windowsVirtualKeyCode: 86 });
  await waitFor('.board .wall.preview');
  await escape();

  const [x, y] = await boardPoint(1.3, 5.04);
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await waitFor('.board .wall.preview');
  await escape();
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  await sleep(150);
  if (!(await evaluate(`!!document.querySelector('.controls.mine')`))) throw new Error('Esc still submitted the wall');
  if (await evaluate(`!!document.querySelector('.board .wall.preview')`)) throw new Error('Wall preview returned after Esc');

  // Dragged past the frame the wall lifts off, and letting go there places nothing
  const [ox, oy] = await boardPoint(1.3, 10);
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await waitFor('.board .wall.preview');
  // The crosshair is for a fingertip covering the wall; a mouse pointer doesn't, so none shows here.
  if (await evaluate(`!!document.querySelector('.board .aim')`)) throw new Error('crosshair shown for a mouse drag');
  const orient = () => evaluate(`(() => { const r = document.querySelector('.board .wall.preview'); return r ? (+r.getAttribute('width') > +r.getAttribute('height') ? 'h' : 'v') : null; })()`);
  if ((await orient()) !== 'h') throw new Error('expected a horizontal wall under the press');
  if ((await text('.prompt')) !== '按 R 转向，拖出棋盘取消') throw new Error(`expected the mouse hold prompt, saw "${await text('.prompt')}"`);
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'r', code: 'KeyR', windowsVirtualKeyCode: 82 });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'r', code: 'KeyR', windowsVirtualKeyCode: 82 });
  await sleep(100);
  if ((await orient()) !== 'v') throw new Error('R did not turn the held wall');
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: ox, y: oy, button: 'left', buttons: 1 });
  await sleep(100);
  if (await evaluate(`!!document.querySelector('.board .wall.preview, .board .aim')`)) throw new Error('Wall still shown after dragging off the board');
  if ((await text('.prompt')) !== '松手取消') throw new Error(`expected the let-go-to-cancel prompt, saw "${await text('.prompt')}"`);
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: ox, y: oy, button: 'left', clickCount: 1 });
  await sleep(150);
  if (!(await evaluate(`!!document.querySelector('.controls.mine')`))) throw new Error('Letting go off the board still submitted the wall');
  if (await evaluate(`!!document.querySelector('.board .wall.preview')`)) throw new Error('Wall preview left after letting go off the board');

  // Touch: while one finger holds the wall, a second finger's tap turns it
  await cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const finger = { x, y, id: 1 };
  await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger] });
  await waitFor('.board .aim'); // the crosshair shows the held wall past the fingertip
  await shot('5a-solo-wall-held');
  if ((await text('.prompt')) !== '另一指轻点转向，拖出棋盘取消') throw new Error(`expected the touch hold prompt, saw "${await text('.prompt')}"`);
  if ((await orient()) !== 'h') throw new Error('expected a horizontal wall under the finger');
  const [bx, by] = await boardPoint(6.5, 2.5);
  // touchStart lists every finger down; touchEnd lists the fingers that lift.
  const second = { x: bx, y: by, id: 2 };
  await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger, second] });
  await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [second] });
  await sleep(100);
  if ((await orient()) !== 'v') throw new Error('a second finger did not turn the held wall');
  if (!(await evaluate(`!!document.querySelector('.board .aim')`))) throw new Error('the wall stopped being held after the second finger lifted');
  await shot('5b-solo-wall-turned');
  const away = { x: ox, y: oy, id: 1 };
  await cdp('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [away] });
  await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [away] });
  await sleep(150);
  if (!(await evaluate(`!!document.querySelector('.controls.mine')`))) throw new Error('Letting a finger go off the board still submitted the wall');
  await cdp('Emulation.setTouchEmulationEnabled', { enabled: false });
  await watchTurn();
  await tap(x, y);
  await sleep(150);
  await shot('5-solo-wall');
  await myTurnAgain('computer reply 2');

  // Turn 3: the keyboard — H brings up a horizontal wall, an arrow moves it, Enter drops it
  await watchTurn();
  for (const key of [['h', 'KeyH', 72], ['ArrowLeft', 'ArrowLeft', 37], ['Enter', 'Enter', 13]]) {
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: key[0], code: key[1], windowsVirtualKeyCode: key[2] });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: key[0], code: key[1], windowsVirtualKeyCode: key[2] });
    await sleep(120);
  }
  await myTurnAgain('computer reply 3');
  await sleep(400);
  await shot('6-solo-after-computer');
  const mine = await evaluate(`document.querySelector('.seat.self .walls')?.getAttribute('aria-label') ?? ''`);
  if (mine !== '墙 8') throw new Error(`expected 8 walls left after placing two, saw "${mine}"`);

  // The replay: three turns each so far, ours first. Step back, jump by a little board, play, copy as text.
  await click('^棋谱$');
  await waitFor('dialog.replay[open] .filmstrip .log-board');
  const count = () => text('.replay-count');
  const expectCount = async (want, what) => withTimeout((async () => { while ((await count()) !== want) await sleep(50); })(), 4000, `${what}: replay at ${want}`);
  const labels = await evaluate(`[...document.querySelectorAll('.filmstrip .log-board')].map((b) => b.getAttribute('aria-label'))`);
  if (labels.length !== 6 || !labels[0].includes('你') || !labels[2].includes('墙')) throw new Error(`unexpected game record: ${JSON.stringify(labels)}`);
  await expectCount('6/6', 'opens on the latest turn');
  // It covers the seats, so it carries your running clock; and a hidden tab calls you back by its title.
  if (!/^轮到你\d+s$/.test(await text('dialog.replay .countdown'))) throw new Error(`no clock of yours in the replay, saw "${await text('dialog.replay .countdown')}"`);
  const hideTab = (hidden) => evaluate(`(Object.defineProperty(document, 'hidden', { configurable: true, value: ${hidden} }), document.dispatchEvent(new Event('visibilitychange')), document.title)`);
  const titles = [await hideTab(true), await hideTab(false)];
  if (titles.join() !== '轮到你 · 封锁棋,封锁棋 Fenco') throw new Error(`unexpected tab titles while hidden, then shown: ${titles}`);
  for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 });
  await expectCount('5/6', 'left arrow right after opening');
  await click('^上一步$');
  await expectCount('4/6', 'previous');
  await evaluate(`document.querySelectorAll('.filmstrip button')[1].click()`);
  await expectCount('2/6', 'jump to a turn');
  await sleep(400);
  await shot('6b-replay');
  await click('^播放$');
  await expectCount('4/6', 'autoplay');
  await click('^暂停$');
  // Stands in for the browser's copy: it takes the text that is really selected, which under a modal dialog can only be inside it, and leaves
  // the clipboard of whoever runs this alone. The async API must not be needed.
  await evaluate(`void (navigator.clipboard.writeText = async () => { throw new Error('refused'); }, document.execCommand = (command) => {
    const box = document.activeElement;
    window.__copied = command === 'copy' ? box.value?.slice(box.selectionStart, box.selectionEnd) : undefined;
    return !!window.__copied;
  })`);
  await click('^复制文字$');
  const copied = (await evaluate('window.__copied ?? ""')).split('\n');
  if (copied.length !== 8 || !copied[2].startsWith('1. 你：')) throw new Error(`unexpected copied record: ${JSON.stringify(copied)}`);
  await evaluate(`document.querySelector('dialog.replay .replay-head .icon-button').click()`);
  await waitFor('dialog.replay:not([open])');

  // The phone's Back asks before leaving; Back again closes the question, and a refresh adds no more history entries
  await evaluate('history.back()');
  await waitFor('dialog.confirm[open]');
  await evaluate('history.back()');
  await waitFor('dialog.confirm:not([open])');
  const entries = await evaluate('history.length');
  await cdp('Page.reload');
  await sleep(300);
  await waitFor('.board');
  await sleep(200);
  if ((await evaluate('history.length')) !== entries) throw new Error('a refresh added history entries');

  // Leave and open a multiplayer room; a bot joins by Room Code
  await click('^离开$');
  await waitFor('dialog.confirm[open]');
  await shot('7-leave-confirm');
  await evaluate(`[...document.querySelectorAll('dialog.confirm button')].find((b) => b.textContent === '离开').click()`);
  await waitFor('.masthead-title');
  await sleep(200);
  if (await evaluate('history.state')) throw new Error('the entries that catch Back are still there after leaving');
  await click('^多人$');
  await waitFor('input');
  await type('input', '木匠');
  await click('^创建房间$');
  await waitFor('.room-code .code');
  const code = await text('.room-code .code');
  // A created room starts private; once the host opens it, Quick Join brings a stranger here.
  await waitFor('.room-code [aria-label="私密"][aria-checked="true"]');
  await click('^公开$');
  await waitFor('.room-code [aria-label="公开"][aria-checked="true"]');
  const stranger = io(url, { transports: ['websocket'] });
  sockets.push(stranger);
  const sentTo = new Promise((res) => stranger.on('joined', (m) => res(m.roomCode)));
  stranger.emit('intent', { type: 'quickJoin', name: 'Stranger' });
  if ((await withTimeout(sentTo, STEP_TIMEOUT_MS, 'quick join')) !== code) throw new Error('quick join passed over the open room');
  stranger.emit('intent', { type: 'leaveRoom' });
  await withTimeout(new Promise((res) => stranger.on('left', res)), STEP_TIMEOUT_MS, 'stranger leaves');
  const bot = io(url, { transports: ['websocket'] });
  sockets.push(bot);
  bot.emit('intent', { type: 'joinRoom', roomCode: code, name: 'Bot' });
  await withTimeout((async () => { while ((await evaluate(`document.querySelectorAll('.roster li:not(.empty)').length`)) < 2) await sleep(100); })(), STEP_TIMEOUT_MS, 'bot joins');
  await click('^加电脑玩家$');
  await withTimeout((async () => { while ((await evaluate(`document.querySelectorAll('.roster li:not(.empty)').length`)) < 3) await sleep(100); })(), STEP_TIMEOUT_MS, 'computer joins');
  // Both ways to copy refused: the link is shown, selected, to copy by hand
  await evaluate(`void (navigator.clipboard.writeText = async () => { throw new Error('refused'); }, document.execCommand = () => false)`);
  await click('^复制链接$');
  await waitFor('.invite-link');
  const byHand = await evaluate(`(() => { const box = document.activeElement; return box.value?.slice(box.selectionStart, box.selectionEnd); })()`);
  if (byHand !== `${url}/?room=${code}`) throw new Error(`expected the invite link selected, saw "${byHand}"`);
  await click('^困难$');
  await waitFor('[aria-label="困难"][aria-checked="true"]');
  await click('^中心$');
  await waitFor('.lobby-options [aria-checked="true"]');
  await sleep(300);
  await shot('8-lobby');
  await click('^开始');
  await waitFor('.board');
  await sleep(500);
  await shot('9-three-player-center');

  // Pass and Play: three seats with a computer in the middle; the device plays both people in turn
  const promptIs = (want, label) => withTimeout((async () => { while ((await text('.prompt')) !== want) await sleep(100); })(), STEP_TIMEOUT_MS, label);
  bot.disconnect();
  await click('^离开$');
  await waitFor('dialog.confirm[open]');
  await evaluate(`[...document.querySelectorAll('dialog.confirm button')].find((b) => b.textContent === '离开').click()`);
  await waitFor('.masthead-title');
  // An online duel: the bot walks out, so we win and can make the victory picture. Its SVG is painted with colours of its own,
  // which the check in shot() can't see, so read the PNG: linen in its corner, maple in a square of the board.
  await click('^多人$');
  await waitFor('input');
  await type('input', '木匠');
  await click('^创建房间$');
  await waitFor('.room-code .code');
  const quitter = io(url, { transports: ['websocket'] });
  sockets.push(quitter);
  quitter.emit('intent', { type: 'joinRoom', roomCode: await text('.room-code .code'), name: 'Bot' });
  await waitFor('.roster li:nth-child(2):not(.empty)');
  await click('^开始');
  await waitFor('.board');
  if (await evaluate(`[...document.querySelectorAll('button')].some((b) => b.textContent === '战绩图')`)) throw new Error('a victory picture offered before anyone has won');
  quitter.emit('intent', { type: 'leaveRoom' });
  await waitFor('.prompt.verdict');
  await click('^战绩图$');
  await waitFor('.victory-frame img');
  const picture = await evaluate(`(async () => {
    const img = document.querySelector('.victory-frame img');
    await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight });
    c.getContext('2d').drawImage(img, 0, 0);
    const at = (x, y) => [...c.getContext('2d').getImageData(x, y, 1, 1).data];
    return { alt: img.alt, width: c.width, page: at(8, 8), square: at(132, 957) };
  })()`);
  const near = (got, want) => got.every((v, i) => Math.abs(v - [...want, 255][i]) <= 3);
  if (picture.alt !== '木匠 获胜' || picture.width !== 1080 || !near(picture.page, [246, 239, 227]) || !near(picture.square, [217, 179, 133])) throw new Error(`unexpected victory picture: ${JSON.stringify(picture)}`);
  await sleep(300);
  await shot('7b-victory-picture');
  await evaluate(`document.querySelector('.victory-head .icon-button').click()`);
  await waitFor('.victory-dialog:not([open])');
  await click('^离开$'); // the game is over, so nothing to confirm
  await waitFor('.masthead-title');
  await click('^本机$');
  await waitFor('.local-roster');
  await click('^玩家 3/4$');
  await waitFor('.local-roster li:nth-child(3)');
  if (!(await evaluate(`[...document.querySelectorAll('.local-roster button')].every((b) => !b.disabled)`))) throw new Error('a seat switch is locked with three people');
  await evaluate(`document.querySelectorAll('.local-roster li')[1].querySelector('[aria-label="电脑"]').click()`);
  await waitFor('.local-roster li:nth-child(2) [aria-label="电脑"][aria-checked="true"]');
  // Down to two people, neither can be turned into a computer.
  if (!(await evaluate(`[...document.querySelectorAll('.local-roster li')].filter((li) => li.querySelector('[aria-label="人"][aria-checked="true"]')).every((li) => li.querySelector('button').disabled)`))) throw new Error('the last two people can be turned into computers');
  await sleep(1000); // the form rises in
  await shot('10-local-setup');
  await click('^开始$');
  await waitFor('.board');
  await promptIs('轮到 玩家 1', 'first person to move');
  if (await evaluate(`!!document.querySelector('.countdown')`)) throw new Error('Pass and Play shows a clock');
  await waitFor('.destination');
  await tap(...(await centerOf('.destination')));
  await promptIs('轮到 玩家 3', 'computer moves, then the second person'); // seat 2 is the computer
  await waitFor('.destination');
  await sleep(300);
  await shot('11-local-board');
  const exceptions = await evaluate(`window.__errors ?? []`);
  if (exceptions.length) throw new Error(exceptions.join('\n'));
  console.log('ok', out, errors.length ? errors : '');
}

const timer = setTimeout(() => { console.error('timed out'); cleanup().then(() => process.exit(1)); }, TOTAL_TIMEOUT_MS);
main().then(
  async () => { clearTimeout(timer); await cleanup(); process.exit(0); },
  async (error) => { clearTimeout(timer); console.error(error); await cleanup(); process.exit(1); },
);
