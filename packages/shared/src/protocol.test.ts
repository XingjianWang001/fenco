import { describe, expect, it } from 'vitest';
import { parseClientIntent } from './protocol.ts';

describe('parseClientIntent', () => {
  it('rebuilds a turn from known fields only', () => {
    expect(parseClientIntent({ type: 'playTurn', turn: { move: { pawn: 0, to: { x: 4, y: 6, extra: 1 } }, wall: { x: 1, y: 2, o: 'v', z: 9 } } }))
      .toEqual({ type: 'playTurn', turn: { move: { pawn: 0, to: { x: 4, y: 6 } }, wall: { x: 1, y: 2, o: 'v' } } });
    expect(parseClientIntent({ type: 'playTurn', turn: { move: null, wall: null } }))
      .toEqual({ type: 'playTurn', turn: { move: null, wall: null } });
  });

  it('rejects malformed turns and options', () => {
    expect(parseClientIntent({ type: 'playTurn', turn: { move: { pawn: 2, to: { x: 0, y: 0 } }, wall: null } })).toBeNull();
    expect(parseClientIntent({ type: 'playTurn', turn: { move: null, wall: { x: 0, y: 0, o: 'd' } } })).toBeNull();
    expect(parseClientIntent({ type: 'playTurn', turn: { wall: null } })).toBeNull();
    expect(parseClientIntent({ type: 'startSolo', seats: 5, options: { mode: 'opposite', pawns: 1 } })).toBeNull();
    expect(parseClientIntent({ type: 'setOptions', options: { mode: 'corner', pawns: 1 } })).toBeNull();
    expect(parseClientIntent('createRoom')).toBeNull();
  });
});
