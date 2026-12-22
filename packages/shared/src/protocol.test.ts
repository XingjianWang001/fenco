import { describe, expect, it } from 'vitest';
import { parseClientIntent } from './protocol.ts';

describe('parseClientIntent', () => {
  it('rebuilds a turn from known fields only', () => {
    expect(parseClientIntent({ type: 'playTurn', turn: { type: 'move', to: { x: 4, y: 6, extra: 1 }, wall: 'x' } }))
      .toEqual({ type: 'playTurn', turn: { type: 'move', to: { x: 4, y: 6 } } });
    expect(parseClientIntent({ type: 'playTurn', turn: { type: 'wall', wall: { x: 1, y: 2, o: 'v', z: 9 } } }))
      .toEqual({ type: 'playTurn', turn: { type: 'wall', wall: { x: 1, y: 2, o: 'v' } } });
    expect(parseClientIntent({ type: 'playTurn', turn: { type: 'pass' } }))
      .toEqual({ type: 'playTurn', turn: { type: 'pass' } });
    expect(parseClientIntent({ type: 'setOptions', options: { mode: 'center', pawns: 2 } }))
      .toEqual({ type: 'setOptions', options: { mode: 'center' } });
  });

  it('accepts every computer level and rejects unknown values', () => {
    for (const difficulty of ['normal', 'hard', 'expert', 'alan', 'grace', 'ada']) {
      const intent = { type: 'startSolo', seats: 2, options: { mode: 'opposite', difficulty } };
      expect(parseClientIntent(intent)).toEqual(intent);
    }
    expect(parseClientIntent({ type: 'setOptions', options: { mode: 'center', difficulty: 'master' } })).toBeNull();
  });

  it('rejects malformed turns and options', () => {
    expect(parseClientIntent({ type: 'playTurn', turn: { type: 'move', to: { x: -1, y: 0 } } })).toBeNull();
    expect(parseClientIntent({ type: 'playTurn', turn: { type: 'wall', wall: { x: 0, y: 0, o: 'd' } } })).toBeNull();
    expect(parseClientIntent({ type: 'playTurn', turn: { move: null, wall: null } })).toBeNull();
    expect(parseClientIntent({ type: 'startSolo', seats: 5, options: { mode: 'opposite' } })).toBeNull();
    expect(parseClientIntent({ type: 'setOptions', options: { mode: 'corner' } })).toBeNull();
    expect(parseClientIntent('createRoom')).toBeNull();
  });

  it('takes a yes or no for opening a room', () => {
    expect(parseClientIntent({ type: 'setRoomOpen', open: false })).toEqual({ type: 'setRoomOpen', open: false });
    expect(parseClientIntent({ type: 'setRoomOpen', open: 'yes' })).toBeNull();
    expect(parseClientIntent({ type: 'setRoomOpen' })).toBeNull();
  });

  it('takes a Pass and Play start with two to four seats and at least two humans', () => {
    const intent = { type: 'startLocal', humans: [true, false, true], options: { mode: 'center' } };
    expect(parseClientIntent(intent)).toEqual(intent);
    expect(parseClientIntent({ ...intent, humans: [true, false] })).toBeNull();
    expect(parseClientIntent({ ...intent, humans: [true, true, true, true, true] })).toBeNull();
    expect(parseClientIntent({ ...intent, humans: [true, 1] })).toBeNull();
    expect(parseClientIntent({ ...intent, humans: 'yes' })).toBeNull();
  });
});
