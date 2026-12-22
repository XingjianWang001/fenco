import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, isAbsolute, join, normalize, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server, type Socket } from 'socket.io';
import { parseClientIntent, PROTOCOL_VERSION, VERSION_MISMATCH, type ClientIntent, type ErrorCode } from '@fenco/shared';
import { Brains } from './brain.ts';
import { ClientError, pickQuickJoinRoom, Room, type Player, type RoomOptions } from './room.ts';

const PORT = Number(process.env.PORT ?? 8790);
const CLIENT_DIST = join(fileURLToPath(new URL('.', import.meta.url)), '../../client/dist');
// shortcut: a flat cap instead of coup's per-address room limits; add those if rooms get spammed.
const MAX_ROOMS = 500;
// Toy Edition pages live on these Bilibili origins and connect cross-origin (coup ADR 0019). TOY_ORIGINS overrides for local checks.
const TOY_ORIGINS = (process.env.TOY_ORIGINS ?? 'https://www.bilibili.com,https://www.bilibilitoy.com').split(',');
// Hard computers think on worker threads. Test-only: ui checks shorten the computer's think time.
const brains = new Brains();
const roomOptions: RoomOptions = {
  think: brains.think,
  ...(process.env.COMPUTER_DELAY_MS ? { computerDelayMs: Number(process.env.COMPUTER_DELAY_MS) } : {}),
};

const rooms = new Map<string, Room>();

// Filing numbers per domain, kept out of the public repo (same shape as coup's .private-credits/sites.json).
// Read on every request so a redeploy of the file alone takes effect; a missing or bad file means no footer.
const SITES_FILE = process.env.SITES_FILE ?? join(fileURLToPath(new URL('.', import.meta.url)), '../../../.private-credits/sites.json');
type Filing = { icp: string; police?: { code: string; label: string } };
function siteFor(host: string): { filing?: Filing } {
  try {
    const sites = JSON.parse(readFileSync(SITES_FILE, 'utf8')) as Record<string, { filing?: Filing }>;
    const filing = sites[host.split(':')[0].toLowerCase()]?.filing;
    return filing ? { filing } : {};
  } catch {
    return {};
  }
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webp': 'image/webp', '.json': 'application/json', '.woff2': 'font/woff2',
};

function serveHttp(req: IncomingMessage, res: ServerResponse): void {
  let path: string;
  try {
    path = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
  } catch {
    res.writeHead(400).end('bad request');
    return;
  }
  if (path === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok');
    return;
  }
  if (path === '/api/site') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      .end(JSON.stringify(siteFor(req.headers.host ?? '')));
    return;
  }
  if (path === '/') path = '/index.html';
  const filePath = join(CLIENT_DIST, normalize(path));
  const rel = relative(CLIENT_DIST, filePath);
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel) || !existsSync(filePath) || !statSync(filePath).isFile()) {
    res.writeHead(404).end('not found');
    return;
  }
  const headers: Record<string, string> = { 'Content-Type': TYPES[extname(filePath)] ?? 'application/octet-stream' };
  if (rel.startsWith(`assets${sep}`)) headers['Cache-Control'] = 'public, max-age=31536000, immutable'; // hashed names
  res.writeHead(200, headers).end(readFileSync(filePath));
}

const httpServer = createServer((req, res) => {
  try {
    serveHttp(req, res);
  } catch (error) {
    console.error('http request error', error);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});

const io = new Server(httpServer, { cors: { origin: TOY_ORIGINS } });

// Connections without a version (scripts, bots) pass; a different version is refused so the page can say "updating".
io.use((socket, next) => {
  const version: unknown = socket.handshake.auth.protocol;
  next(version === undefined || version === PROTOCOL_VERSION ? undefined : new Error(VERSION_MISMATCH));
});

function emitError(socket: Socket, code: ErrorCode): void {
  socket.emit('error', { code, inRoom: rooms.has(socket.data.roomCode) });
}

function detach(socket: Socket | undefined, roomCode: string, reason: 'left' | 'removed' | 'replaced'): void {
  if (!socket || socket.data.roomCode !== roomCode) return;
  socket.leave(roomCode);
  socket.data.roomCode = undefined;
  socket.data.playerId = undefined;
  socket.emit('left', { reason });
}

function newRoom(): Room {
  if (rooms.size >= MAX_ROOMS) throw new ClientError('serverBusy');
  let code: string;
  do code = randomBytes(3).toString('hex').toUpperCase();
  while (rooms.has(code));
  const room = new Room(code, {
    onChange: (r) => io.to(r.code).emit('room', { room: r.view() }),
    onEmpty: (r) => rooms.delete(r.code),
    onRemoved: (r, p) => detach(io.sockets.sockets.get(p.socketId), r.code, 'removed'),
    onLog: (r, line) => console.log(`${new Date().toISOString()} room ${r.code} ${line}`),
  }, roomOptions);
  return room;
}

function enter(socket: Socket, room: Room, player: Player): void {
  rooms.set(room.code, room);
  socket.join(room.code);
  socket.data.roomCode = room.code;
  socket.data.playerId = player.id;
  socket.emit('joined', { roomCode: room.code, playerId: player.id, secret: player.secret });
  socket.emit('room', { room: room.view() });
}

function currentRoom(socket: Socket): Room {
  const room = rooms.get(socket.data.roomCode);
  if (!room) throw new ClientError('roomNotFound');
  return room;
}

function handleIntent(socket: Socket, intent: ClientIntent): void {
  const inRoom = Boolean(socket.data.roomCode);
  switch (intent.type) {
    case 'createRoom': {
      if (inRoom) throw new ClientError('illegalIntent');
      const room = newRoom();
      enter(socket, room, room.addHuman(intent.name, socket.id));
      return;
    }
    case 'quickJoin': {
      if (inRoom) throw new ClientError('illegalIntent');
      let room = pickQuickJoinRoom(rooms.values(), socket.data.removedFrom);
      if (!room) {
        room = newRoom();
        room.open = true;
      }
      enter(socket, room, room.addHuman(intent.name, socket.id));
      return;
    }
    case 'startSolo': {
      if (inRoom) throw new ClientError('illegalIntent');
      const room = newRoom();
      const me = room.startSolo(socket.id, intent.seats, intent.options);
      enter(socket, room, me);
      return;
    }
    case 'startLocal': {
      if (inRoom) throw new ClientError('illegalIntent');
      const room = newRoom();
      enter(socket, room, room.startLocal(socket.id, intent.humans, intent.options));
      return;
    }
    case 'joinRoom': {
      if (inRoom) throw new ClientError('illegalIntent');
      const room = /^[0-9a-f]{6}$/i.test(intent.roomCode) ? rooms.get(intent.roomCode.toUpperCase()) : undefined;
      if (!room) throw new ClientError('roomNotFound');
      const reconnect = intent.playerId && intent.secret ? { id: intent.playerId, secret: intent.secret } : undefined;
      const { player, previousSocketId } = room.join(intent.name, socket.id, reconnect);
      if (previousSocketId && previousSocketId !== socket.id) detach(io.sockets.sockets.get(previousSocketId), room.code, 'replaced');
      enter(socket, room, player);
      return;
    }
    case 'leaveRoom': {
      const room = rooms.get(socket.data.roomCode);
      room?.leave(socket.data.playerId);
      // Leaving a room that already expired still succeeds, so the page can drop its stale room.
      socket.leave(socket.data.roomCode ?? '');
      socket.data.roomCode = undefined;
      socket.data.playerId = undefined;
      socket.emit('left', { reason: 'left' });
      return;
    }
    case 'removePlayer': {
      const room = currentRoom(socket);
      const removed = room.removePlayer(socket.data.playerId, intent.playerId);
      const theirs = io.sockets.sockets.get(removed.socketId); // a computer has none, nor has someone offline
      if (!theirs) return;
      detach(theirs, room.code, 'removed');
      // Quick Join won't send this connection back here. A new connection forgets it, and the code still lets them in.
      theirs.data.removedFrom = new Set(theirs.data.removedFrom).add(room.code);
      return;
    }
    case 'setOptions': return currentRoom(socket).setOptions(socket.data.playerId, intent.options);
    case 'setRoomOpen': return currentRoom(socket).setOpen(socket.data.playerId, intent.open);
    case 'addComputer': return currentRoom(socket).addComputer(socket.data.playerId);
    case 'startGame': return currentRoom(socket).start(socket.data.playerId);
    case 'playTurn': return currentRoom(socket).playTurn(socket.data.playerId, intent.turn);
    case 'rematch': return currentRoom(socket).rematch(socket.data.playerId);
  }
}

io.on('connection', (socket) => {
  socket.on('intent', (raw: unknown) => {
    try {
      const intent = parseClientIntent(raw);
      if (!intent) throw new ClientError('illegalIntent');
      handleIntent(socket, intent);
    } catch (e) {
      if (!(e instanceof ClientError)) console.error('intent error', e);
      emitError(socket, e instanceof ClientError ? e.code : 'unexpected');
    }
  });
  socket.on('disconnect', () => {
    const room = rooms.get(socket.data.roomCode);
    room?.disconnect(socket.data.playerId, socket.id);
  });
});

httpServer.listen(PORT, () => console.log(`fenco server on http://localhost:${PORT}`));
