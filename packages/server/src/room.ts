import { randomBytes } from 'node:crypto';
import { applyTurn, computerTurn, hardComputerTurn, createGame, forfeit, positionKey, type GameState, type HardLevel, type Turn } from '@fenco/engine';
import {
  DEFAULT_OPTIONS, DISCONNECT_GRACE_MS, isValidNickname, levelFor, MAX_SEATS, TURN_TIMEOUT_MS,
  type ErrorCode, type LogEntry, type Options, type RoomView,
} from '@fenco/shared';

export class ClientError extends Error {
  constructor(readonly code: ErrorCode) {
    super(code);
  }
}

export interface Player {
  id: string;
  name: string;
  secret: string;
  socketId: string;
  isComputer: boolean;
  connected: boolean;
  score: number;
  wantsRematch: boolean;
}

export interface RoomHooks {
  onChange(room: Room): void;
  /** No human is left; the room should be forgotten. */
  onEmpty(room: Room): void;
  /** A player was taken out of the room by someone else or by the server (grace ran out). */
  onRemoved?(room: Room, player: Player): void;
  /** One line for the server log: a game starting, each entry of its record, its result. */
  onLog?(room: Room, line: string): void;
}

/** The turn of a computer that searches (any but normal); `history` holds positionKey of every position so far this game. */
export type Think = (game: GameState, seat: number, history: readonly string[], level: HardLevel) => Turn | Promise<Turn>;

export interface RoomOptions {
  computerDelayMs?: number;
  random?: () => number;
  /** Defaults to searching on the calling thread; the server passes worker threads (brain.ts). */
  think?: Think;
}

const newId = () => randomBytes(6).toString('hex');

export class Room {
  readonly players: Player[] = [];
  hostId = '';
  options: Options = DEFAULT_OPTIONS;
  /** Quick Join may bring strangers here; the code and link work either way. */
  open = false;
  solo = false;
  /** Pass and Play: one socket plays every human seat; no clock, and the humans come and go together. */
  local = false;
  game: GameState | null = null;
  private seats: { id: string; name: string; isComputer: boolean }[] = [];
  private gameNumber = 0;
  private deadline: number | null = null;
  private pausedMs: number | null = null;
  private turnTimer: ReturnType<typeof setTimeout> | undefined;
  private history: string[] = []; // positionKey of every position this game, so computers can avoid loops
  private log: LogEntry[] = [];
  private readonly graceTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(readonly code: string, private readonly hooks: RoomHooks, private readonly config: RoomOptions = {}) {}

  private get running(): boolean {
    return this.game !== null && this.game.winner === null;
  }

  /** Quick Join can bring someone here: an open lobby where a human is online to play with. Computers don't fill it
   *  (see addHuman), and a finished game is no place to arrive: a stranger would land on other people's last board. */
  get waitingForPlayers(): boolean {
    const humans = this.humans();
    return this.open && !this.solo && !this.game && humans.length < MAX_SEATS && humans.some((p) => p.connected);
  }

  humans(): Player[] {
    return this.players.filter((p) => !p.isComputer);
  }

  private find(id: string): Player {
    const p = this.players.find((q) => q.id === id);
    if (!p) throw new ClientError('roomNotFound');
    return p;
  }

  private requireHost(byId: string): void {
    if (byId !== this.hostId) throw new ClientError('hostOnly');
    if (this.running) throw new ClientError('gameAlreadyStarted');
  }

  private changed(): void {
    this.hooks.onChange(this);
  }

  addHuman(name: string, socketId: string): Player {
    if (!isValidNickname(name)) throw new ClientError('invalidName');
    if (this.running) throw new ClientError('gameAlreadyStarted');
    if (this.players.length >= MAX_SEATS) {
      const computer = this.players.filter((p) => p.isComputer).pop();
      if (!computer) throw new ClientError('roomFull');
      this.drop(computer); // computers only keep seats warm: the last one added makes way
    }
    const player: Player = { id: newId(), name: name.trim(), secret: randomBytes(16).toString('hex'), socketId, isComputer: false, connected: true, score: 0, wantsRematch: false };
    this.players.push(player);
    this.handOffHost();
    this.fitLevel();
    this.resetVotes();
    this.changed();
    return player;
  }

  /** Join by Room Code: a new seat, or back into your own seat with your session credentials. */
  join(name: string, socketId: string, reconnect?: { id: string; secret: string }): { player: Player; previousSocketId?: string } {
    // Computers and the other humans of a Pass and Play room have no secret, so nobody can sit in as them.
    const mine = reconnect && this.players.find((p) => p.secret !== '' && p.id === reconnect.id && p.secret === reconnect.secret);
    if (mine) {
      const previousSocketId = mine.socketId;
      for (const p of this.party(mine)) {
        p.socketId = socketId;
        p.connected = true;
      }
      clearTimeout(this.graceTimers.get(mine.id));
      this.graceTimers.delete(mine.id);
      this.handOffHost();
      if (this.running && this.isTurnOf(mine.id) && this.deadline === null) this.scheduleTurn();
      this.changed();
      return { player: mine, previousSocketId };
    }
    // Stale credentials (seat already given up) or a solo room: nothing to join.
    if (reconnect || this.solo) throw new ClientError('roomNotFound');
    return { player: this.addHuman(name, socketId) };
  }

  addComputer(byId: string): void {
    this.requireHost(byId);
    if (this.players.length >= MAX_SEATS) throw new ClientError('roomFull');
    const n = this.players.filter((p) => p.isComputer).length + 1;
    this.players.push({ id: newId(), name: String(n), secret: '', socketId: '', isComputer: true, connected: true, score: 0, wantsRematch: true });
    this.fitLevel();
    this.resetVotes();
    this.changed();
  }

  /** The host removes a Computer Player or another human from the lobby. Returns the removed player. */
  removePlayer(byId: string, targetId: string): Player {
    this.requireHost(byId);
    if (targetId === byId) throw new ClientError('illegalIntent');
    const target = this.find(targetId);
    this.drop(target);
    this.changed();
    return target;
  }

  setOptions(byId: string, options: Options): void {
    this.requireHost(byId);
    this.options = options;
    this.fitLevel();
    this.changed();
  }

  setOpen(byId: string, open: boolean): void {
    this.requireHost(byId);
    this.open = open;
    this.changed();
  }

  /** Expert and the named players are two-player only: a third player turns such a room hard, and it stays hard. */
  private fitLevel(): void {
    const d = this.options.difficulty;
    if (d) this.options = { ...this.options, difficulty: levelFor(this.players.length, d) };
  }

  /** Solo Mode: you plus computers, started in one step; the room is never joinable. */
  startSolo(socketId: string, seats: number, options: Options): Player {
    this.solo = true;
    this.options = options;
    const me = this.addHuman('You', socketId);
    for (let i = 1; i < seats; i++) this.addComputer(me.id);
    this.start(me.id);
    return me;
  }

  /** Pass and Play: a human or a computer in each seat, all humans on one device. Returns the first human,
   *  whose credentials stand for the whole device; the other humans have none of their own. */
  startLocal(socketId: string, humans: readonly boolean[], options: Options): Player {
    if (humans.length < 2 || humans.length > MAX_SEATS || humans.filter(Boolean).length < 2) throw new ClientError('illegalIntent');
    this.solo = true;
    this.local = true;
    this.options = options;
    let computers = 0;
    for (const [seat, human] of humans.entries()) {
      this.players.push(human
        ? { id: newId(), name: `P${seat + 1}`, secret: '', socketId, isComputer: false, connected: true, score: 0, wantsRematch: false }
        : { id: newId(), name: String(++computers), secret: '', socketId: '', isComputer: true, connected: true, score: 0, wantsRematch: true });
    }
    const device = this.humans()[0];
    device.secret = randomBytes(16).toString('hex');
    this.hostId = device.id;
    this.fitLevel();
    this.start(device.id);
    return device;
  }

  start(byId: string): void {
    this.requireHost(byId);
    if (this.game) throw new ClientError('gameAlreadyStarted'); // a finished game restarts through rematch
    this.begin();
  }

  private begin(): void {
    if (this.players.length < 2) throw new ClientError('minimumPlayers');
    const n = this.players.length as 2 | 3 | 4;
    this.seats = this.players.map(({ id, name, isComputer }) => ({ id, name, isComputer }));
    this.game = createGame({ players: n, ...this.options }, this.gameNumber % n); // rematches rotate the first move clockwise
    this.history = [positionKey(this.game)];
    this.log = [];
    this.gameNumber++;
    const d = this.options.difficulty ?? 'normal';
    this.say(`start ${n}p ${this.game.config.mode} ${d}: ${this.seats.map((_, i) => this.who(i)).join(' ')}`);
    this.pausedMs = null;
    this.resetVotes();
    this.scheduleTurn();
    this.changed();
  }

  rematch(byId: string): void {
    if (!this.game || this.running) throw new ClientError('illegalIntent');
    for (const p of this.party(this.find(byId))) p.wantsRematch = true; // one tap on a shared device is everyone's
    if (this.players.length < 2) this.backToLobby();
    else if (this.humans().every((p) => p.wantsRematch || !p.connected)) return this.begin();
    this.changed();
  }

  playTurn(byId: string, turn: Turn): void {
    if (!this.running) throw new ClientError('illegalIntent');
    const by = this.players.find((p) => p.id === byId);
    if (!by || !this.party(by).some((p) => this.isTurnOf(p.id))) throw new ClientError('illegalTurn');
    this.apply(turn);
  }

  leave(byId: string): void {
    const p = this.players.find((q) => q.id === byId);
    if (!p) return;
    if (this.local) return this.close(); // the device leaving is every human leaving: nobody is left to finish the game
    this.drop(p);
    if (this.players.length) this.changed();
  }

  disconnect(playerId: string, socketId: string): void {
    const p = this.players.find((q) => q.id === playerId);
    if (!p || p.socketId !== socketId) return; // an older tab of a player who already came back
    for (const q of this.party(p)) q.connected = false;
    this.handOffHost();
    if (this.running && this.isTurnOf(p.id) && this.deadline !== null) {
      this.pausedMs = Math.max(0, this.deadline - Date.now());
      this.deadline = null;
      clearTimeout(this.turnTimer);
    }
    this.graceTimers.set(p.id, setTimeout(() => {
      this.graceTimers.delete(p.id);
      if (this.local) return this.close();
      this.drop(p);
      this.hooks.onRemoved?.(this, p);
      if (this.players.length) this.changed();
    }, DISCONNECT_GRACE_MS));
    this.changed();
  }

  /** The humans one connection plays for: everyone in Pass and Play, else just that player. */
  private party(p: Player): Player[] {
    return this.local && !p.isComputer ? this.humans() : [p];
  }

  /** Ends a Pass and Play room outright, with no forfeits to record. */
  private close(): void {
    this.dispose();
    this.players.length = 0;
    this.hooks.onEmpty(this);
  }

  view(): RoomView {
    return {
      code: this.code,
      solo: this.solo,
      local: this.local,
      open: this.open,
      hostId: this.hostId,
      players: this.players.map(({ id, name, isComputer, connected, score, wantsRematch }) => ({ id, name, isComputer, connected, score, wantsRematch })),
      options: this.options,
      game: this.game,
      seats: this.seats,
      remainingMs: this.deadline === null ? null : Math.max(0, this.deadline - Date.now()),
      gameNumber: this.gameNumber,
      log: this.log,
    };
  }

  /** Stops every timer; for tests and shutdown. */
  dispose(): void {
    clearTimeout(this.turnTimer);
    for (const t of this.graceTimers.values()) clearTimeout(t);
    this.graceTimers.clear();
  }

  private isTurnOf(id: string): boolean {
    return this.game !== null && this.seats[this.game.turn]?.id === id;
  }

  private resetVotes(): void {
    for (const p of this.players) p.wantsRematch = p.isComputer;
  }

  // Only the host can start, so a lobby never waits for one who is gone or offline: the next human online takes over,
  // and an old host who comes back is an ordinary player. With nobody online the seat of host waits for whoever is first.
  private handOffHost(): void {
    const host = this.players.find((p) => p.id === this.hostId);
    if (host?.connected) return;
    const next = this.humans().find((p) => p.connected) ?? host ?? this.humans()[0];
    this.hostId = next.id;
  }

  /** Everyone else left after the game: a rematch needs new players, and the lobby is where they come in. */
  private backToLobby(): void {
    this.game = null;
    this.seats = [];
    this.log = [];
  }

  // Takes a player out of the room; in a running game their seat forfeits (pawns leave, walls stay).
  private drop(p: Player): void {
    clearTimeout(this.graceTimers.get(p.id));
    this.graceTimers.delete(p.id);
    const i = this.players.indexOf(p);
    if (i < 0) return;
    this.players.splice(i, 1);
    if (this.running) {
      const seat = this.seats.findIndex((s) => s.id === p.id);
      const wasTurn = this.game!.turn === seat;
      if (seat >= 0 && !this.game!.out[seat]) this.record({ type: 'forfeit', seat });
      this.game = forfeit(this.game!, seat);
      this.history.push(positionKey(this.game));
      this.afterTurn(wasTurn);
    }
    if (!this.humans().length) {
      this.dispose();
      this.hooks.onEmpty(this);
      return;
    }
    // They had asked for a rematch and were waiting for the one who just left.
    if (this.game && !this.running && this.players.length === 1 && this.players[0].wantsRematch) this.backToLobby();
    this.resetVotes();
    this.handOffHost();
  }

  private apply(turn: Turn, timedOut = false): void {
    const seat = this.game!.turn;
    const from = this.game!.pawns[seat];
    const next = applyTurn(this.game!, seat, turn);
    if ('error' in next) throw new ClientError('illegalTurn');
    this.game = next;
    this.history.push(positionKey(next));
    const late = timedOut ? { timedOut: true as const } : {};
    this.record(
      turn.type === 'move' ? { type: 'move', seat, from: { ...from! }, to: { x: turn.to.x, y: turn.to.y }, ...late }
      : turn.type === 'wall' ? { type: 'wall', seat, wall: { x: turn.wall.x, y: turn.wall.y, o: turn.wall.o }, ...late }
      : { type: 'pass', seat, ...late },
    );
    this.afterTurn(true);
    this.changed();
  }

  private record(entry: LogEntry): void {
    this.log.push(entry);
    this.say(`${this.log.length} ${this.who(entry.seat)} ${logText(entry)}`);
  }

  private say(line: string): void {
    this.hooks.onLog?.(this, `#${this.gameNumber} ${line}`);
  }

  /** A seat for the server log: its index, name, and whether a computer played it. */
  private who(seat: number): string {
    const s = this.seats[seat];
    return `${seat}:${JSON.stringify(s?.name ?? '?')}${s?.isComputer ? '(cpu)' : ''}`;
  }

  private afterTurn(turnMoved: boolean): void {
    if (this.game!.winner !== null) {
      const winner = this.players.find((p) => p.id === this.seats[this.game!.winner!].id);
      if (winner) winner.score++;
      this.say(`won by ${this.who(this.game!.winner)} after ${this.game!.turns} turns`);
      this.deadline = null;
      this.pausedMs = null;
      clearTimeout(this.turnTimer);
      return;
    }
    if (turnMoved) {
      this.pausedMs = null;
      this.scheduleTurn();
    }
  }

  // Starts whatever the seat to move needs: a computer's delay, a human's clock, or nothing while they're offline.
  private scheduleTurn(): void {
    clearTimeout(this.turnTimer);
    this.deadline = null;
    const game = this.game!;
    const seat = game.turn;
    const player = this.players.find((p) => p.id === this.seats[seat].id);
    const delay = this.config.computerDelayMs ?? 900;
    // The normal strategy also plays a human's turn when their clock runs out.
    const auto = (timedOut = false) => {
      if (this.game === game) this.apply(computerTurn(game, seat, this.config.random), timedOut);
    };
    const level = this.options.difficulty;
    if (player?.isComputer && level && level !== 'normal') {
      // Think while the delay runs; play once both are done.
      let chosen: Turn | null = null;
      let due = false;
      const play = () => {
        if (!chosen || !due || this.game !== game) return;
        try {
          this.apply(chosen);
        } catch (e) {
          console.error('hard computer chose an illegal turn; playing the normal strategy', e);
          auto();
        }
      };
      const think = this.config.think ?? ((g, s, history, level) => hardComputerTurn(g, s, this.config.random, { history, level }));
      const thought = think(game, seat, [...this.history], level);
      if (thought instanceof Promise) {
        thought.then((turn) => { chosen = turn; }, (e) => {
          console.error('hard computer failed; playing the normal strategy', e);
          chosen = computerTurn(game, seat, this.config.random);
        }).then(play);
      } else {
        chosen = thought;
      }
      this.turnTimer = setTimeout(() => { due = true; play(); }, delay);
    } else if (!player || player.isComputer) {
      this.turnTimer = setTimeout(() => auto(), delay);
    } else if (player.connected && !this.local) { // Pass and Play has no clock: the device is being handed round
      const ms = this.pausedMs ?? TURN_TIMEOUT_MS;
      this.pausedMs = null;
      this.deadline = Date.now() + ms;
      this.turnTimer = setTimeout(() => auto(true), ms); // out of time: the computer plays this turn for them
    }
  }
}

/** An entry in the server log, in the engine's 0-based (x,y) and the bench's notation: m4,7 · w3,4h · pass. */
function logText(e: LogEntry): string {
  const late = 'timedOut' in e && e.timedOut ? ' timeout' : '';
  switch (e.type) {
    case 'move': return `m${e.to.x},${e.to.y} from ${e.from.x},${e.from.y}${late}`;
    case 'wall': return `w${e.wall.x},${e.wall.y}${e.wall.o}${late}`;
    case 'pass': return `pass${late}`;
    case 'forfeit': return 'forfeit';
  }
}

/** Where Quick Join sends someone: the waiting room with the most humans, so tables fill sooner, and the oldest of
 *  equals (`rooms` come in the order they were made). `removedFrom`: codes of rooms whose host removed this person. */
export function pickQuickJoinRoom(rooms: Iterable<Room>, removedFrom: ReadonlySet<string> = new Set()): Room | undefined {
  let best: Room | undefined;
  for (const room of rooms) {
    if (!room.waitingForPlayers || removedFrom.has(room.code)) continue;
    if (!best || room.humans().length > best.humans().length) best = room;
  }
  return best;
}
