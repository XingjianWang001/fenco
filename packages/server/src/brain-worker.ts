// One hard-computer search per message, off the main thread (see brain.ts).
import { parentPort } from 'node:worker_threads';
import { hardComputerTurn, type GameState } from '@fenco/engine';

parentPort!.on('message', ({ game, seat, history }: { game: GameState; seat: number; history: string[] }) => {
  parentPort!.postMessage(hardComputerTurn(game, seat, Math.random, { history }));
});
