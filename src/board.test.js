import assert from 'node:assert/strict';
import test from 'node:test';
import { createBoard } from './board.js';
import { widenBoard } from './storage.js';

const stroke = (user, name, seq, extra = {}) => ({
  id: `${user}:${name}`, userId: user, seq, color: 'ink', tool: 'pen', size: 0.01, points: [[0.1, 0.2]], complete: true, ...extra
});
const ids = (board) => board.visible().map((item) => item.id);

test('boards converge whatever order they merge in', () => {
  const a = createBoard();
  const b = createBoard();
  a.addStroke(stroke('a', '1', 1));
  a.addStroke(stroke('a', '2', 3));
  b.addStroke(stroke('b', '1', 2));
  const before = a.snapshot();
  a.merge(b.snapshot());
  b.merge(before);
  assert.deepEqual(ids(a), ['a:1', 'b:1', 'a:2']);
  assert.deepEqual(ids(b), ids(a));
});

test('clear survives a stale peer but keeps strokes it never saw', () => {
  const live = createBoard();
  const stale = createBoard();
  live.addStroke(stroke('a', '1', 1));
  stale.merge(live.snapshot());
  stale.addStroke(stroke('b', 'new', 2));
  live.clear('a:clear');
  const cleared = live.snapshot();
  live.merge(stale.snapshot());
  stale.merge(cleared);
  assert.deepEqual(ids(live), ['b:new']);
  assert.deepEqual(ids(stale), ['b:new']);
});

test('undo clear restores strokes, keeps newer ones, and stays undone', () => {
  const board = createBoard();
  board.addStroke(stroke('a', '1', 1));
  const clear = board.clear('a:clear');
  assert.deepEqual(ids(board), []);
  board.addStroke(stroke('b', '1', board.nextSeq()));
  const late = createBoard();
  late.merge(board.snapshot());
  const undone = late.undoClear();
  board.addClear(undone);
  assert.deepEqual(ids(board), ['a:1', 'b:1']);
  assert.deepEqual(ids(late), ids(board));
  board.addClear(clear);
  assert.deepEqual(ids(board), ['a:1', 'b:1']);
  assert.equal(board.canUndoClear(), false);
});

test('deleted strokes never return, and old clears become permanent', () => {
  const board = createBoard();
  board.addStroke(stroke('a', 'gone', 1));
  const stale = board.snapshot();
  board.deleteStroke('a:gone');
  board.merge(stale);
  assert.deepEqual(ids(board), []);
  for (let index = 0; index < 5; index += 1) {
    board.addStroke(stroke('a', `s${index}`, board.nextSeq()));
    board.clear(`a:c${index}`);
  }
  let undone = 0;
  while (board.undoClear()) undone += 1;
  assert.equal(undone, 3);
  assert.deepEqual(ids(board), ['a:s2', 'a:s3', 'a:s4']);
});

test('4:3 boards keep their proportions on the 16:9 board', () => {
  const square = stroke('a', '1', 1, { points: [[0, 0], [0.3, 0.4], [1, 1]] });
  const [{ points }] = widenBoard({ strokes: [square], deleted: [], clears: [] }).strokes;
  assert.ok(Math.abs((points[1][0] - points[0][0]) * (16 / 9) - 0.3 * (4 / 3)) < 1e-9);
  assert.deepEqual([points[0][0], points[2][0]], [0.125, 0.875]);
  assert.deepEqual(points.map((point) => point[1]), [0, 0.4, 1]);
});

test('invalid input is rejected', () => {
  const board = createBoard();
  board.addStroke(stroke('a', '1', 1, { color: 'red' }));
  board.addStroke(stroke('a', '2', 1, { points: [[2, 0]] }));
  board.addStroke(stroke('a', '3', 1, { userId: 'b' }));
  board.addStroke(stroke('a', '4', -1));
  board.merge({ strokes: 'x', deleted: 4, clears: [null] });
  assert.deepEqual(ids(board), []);
  board.addStroke(stroke('a', '5', 1));
  assert.equal(board.addPoints('a:5', 'b', [[0, 0]]).length, 0);
});
