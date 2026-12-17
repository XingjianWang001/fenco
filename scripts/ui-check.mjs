// Real-browser check: builds the client, starts a server and headless Chrome on free ports, plays a solo turn and opens a
// multiplayer room with a socket.io bot, and saves screenshots. Adapted from coup_online's scripts/ui-check.mjs.
//   node scripts/ui-check.mjs [out-dir]   env: W/H viewport, MOBILE=1, LOCALE=zh|en, NO_BUILD=1, CHROME=path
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
  const url = `http://localhost:${port}`;
  await withTimeout((async () => { for (;;) { try { if ((await fetch(url)).ok) return; } catch {} await sleep(200); } })(), 20_000, `服务端启动\n${log}`);
  return { url };
}

async function startChrome() {
  profileDir = mkdtempSync(join(tmpdir(), 'fenco-ui-check-'));
  const chrome = launch(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profileDir}`, '--no-first-run', 'about:blank'], {});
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
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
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
  const click = (textPattern) => evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find((b) => new RegExp(${JSON.stringify(textPattern)}).test(b.textContent.trim()) && !b.disabled);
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
  };

  await cdp('Page.navigate', { url });
  await waitFor('.masthead-title');
  await sleep(1200);
  await shot('1-entry');

  // Solo: two players, one pawn
  await click('^单人模式$');
  await waitFor('.segmented');
  await shot('2-solo-setup');
  await click('^开始$');
  await waitFor('.board');
  await sleep(400);
  await shot('3-solo-board');
  await waitFor('.destination');
  await tap(...(await centerOf('.destination')));
  await sleep(300);
  const [bx, by] = await centerOf('.board');
  await tap(bx + 6, by - 40);
  await sleep(200);
  await shot('4-solo-move-and-wall');
  console.log('prompt:', await text('.prompt'));
  await click('^确认$');
  await withTimeout((async () => { while (!(await evaluate(`!!document.querySelector('.controls.mine') && document.querySelectorAll('.wall:not(.preview)').length >= 2`))) await sleep(100); })(), STEP_TIMEOUT_MS, 'computer reply');
  await sleep(400);
  await shot('5-solo-after-computer');
  const walls = await evaluate(`document.querySelectorAll('.wall:not(.preview)').length`);
  if (walls < 2) throw new Error(`expected 2 walls after a round, saw ${walls}`);

  // Leave and open a multiplayer room; a bot joins by Room Code
  await click('^离开$');
  await waitFor('dialog.confirm[open]');
  await shot('6-leave-confirm');
  await evaluate(`[...document.querySelectorAll('dialog.confirm button')].find((b) => b.textContent === '离开').click()`);
  await waitFor('.masthead-title');
  await click('^多人模式$');
  await waitFor('input');
  await type('input', '木匠');
  await click('^创建房间$');
  await waitFor('.room-code .code');
  const code = await text('.room-code .code');
  const bot = io(url, { transports: ['websocket'] });
  sockets.push(bot);
  bot.emit('intent', { type: 'joinRoom', roomCode: code, name: 'Bot' });
  await withTimeout((async () => { while ((await evaluate(`document.querySelectorAll('.roster li').length`)) < 2) await sleep(100); })(), STEP_TIMEOUT_MS, 'bot joins');
  await click('^加电脑玩家$');
  await withTimeout((async () => { while ((await evaluate(`document.querySelectorAll('.roster li').length`)) < 3) await sleep(100); })(), STEP_TIMEOUT_MS, 'computer joins');
  await click('^中心$');
  await waitFor('.lobby-options [aria-checked="true"]');
  await sleep(300); // each option change is a round trip; a second click sent sooner would carry the stale other field
  await click('^2 枚$');
  await sleep(300);
  await shot('7-lobby');
  await click('^开始游戏');
  await waitFor('.board');
  await sleep(500);
  await shot('8-three-player-center');
  const exceptions = await evaluate(`window.__errors ?? []`);
  if (exceptions.length) throw new Error(exceptions.join('\n'));
  console.log('ok', out, errors.length ? errors : '');
}

const timer = setTimeout(() => { console.error('timed out'); cleanup().then(() => process.exit(1)); }, TOTAL_TIMEOUT_MS);
main().then(
  async () => { clearTimeout(timer); await cleanup(); process.exit(0); },
  async (error) => { clearTimeout(timer); console.error(error); await cleanup(); process.exit(1); },
);
