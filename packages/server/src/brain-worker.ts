// One hard-computer search per message, off the main thread (see brain.ts).
import { parentPort } from 'node:worker_threads';
import { hardComputerTurn, type GameState, type HardLevel } from '@fenco/engine';

parentPort!.on('message', ({ game, seat, history, level }: { game: GameState; seat: number; history: string[]; level: HardLevel }) => {
  parentPort!.postMessage(hardComputerTurn(game, seat, Math.random, { history, level }));
});
