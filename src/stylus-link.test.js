import assert from 'node:assert/strict';
import test from 'node:test';
import { createPadSecret, isValidPadSecret, readPadCommand, readPadMessage } from './stylus-link.js';

test('pad secrets are random and recognised', () => {
  const secret = createPadSecret();
  assert.ok(isValidPadSecret(secret));
  assert.notEqual(secret, createPadSecret());
  assert.ok(!isValidPadSecret(''));
  assert.ok(!isValidPadSecret('123-456-AB'));
});

test('valid pad input is kept and anything else is dropped', () => {
  assert.deepEqual(readPadMessage({ type: 'down', point: [0, 1], extra: 1 }), { type: 'down', point: [0, 1] });
  assert.deepEqual(readPadMessage({ type: 'move', points: [[0.1, 0.2]] }), { type: 'move', points: [[0.1, 0.2]] });
  assert.deepEqual(readPadMessage({ type: 'up' }), { type: 'up' });
  for (const bad of [
    null,
    'up',
    { type: 'clear' },
    { type: 'down' },
    { type: 'hover', point: [2, 0] },
    { type: 'move', points: [] },
    { type: 'move', points: [[0, 0], [0, 'x']] },
    { type: 'move', points: Array(201).fill([0, 0]) }
  ]) assert.equal(readPadMessage(bad), null);
});

test('valid toolbar commands are kept and anything else is dropped', () => {
  assert.deepEqual(readPadCommand({ name: 'undo', value: 1 }), { name: 'undo' });
  assert.deepEqual(readPadCommand({ name: 'color', value: 'ink' }), { name: 'color', value: 'ink' });
  assert.deepEqual(readPadCommand({ name: 'size', value: 12 }), { name: 'size', value: 12 });
  assert.deepEqual(readPadCommand({ name: 'eraser', value: false }), { name: 'eraser', value: false });
  for (const bad of [
    null,
    { name: 'leave' },
    { name: 'color', value: 'red;' },
    { name: 'size', value: '12' },
    { name: 'eraser' }
  ]) assert.equal(readPadCommand(bad), null);
});
