import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceHistory, historyShortcut } from '../src/scheduleHistory.js';
import { stageCourseUndo } from '../src/courseReceipts.js';

test('add, edit, undo twice, redo twice, then branch from an undo', () => {
  let history = { undo: [], redo: [] };
  let row = null;
  const save = (after, direction) => {
    history = advanceHistory(history, { courseChanges: [{ id: 'a', before: row, after }], bindingReceipts: [] }, direction);
    row = after;
  };
  const replay = direction => {
    let pending;
    stageCourseUndo({
      set: (_, value) => { pending = value; }, delete: () => { pending = null; },
      expectUndo() {}, restoreBindings() {},
    }, history[direction].at(-1), row ? [row] : [], [], id => id);
    save(pending, direction);
  };
  const first = { id: 'a', duration: 60 }, last = { id: 'a', duration: 90 };
  save(first); save(last);
  replay('undo'); assert.deepEqual(row, first);
  replay('undo'); assert.equal(row, null);
  replay('redo'); assert.deepEqual(row, first);
  row = { ...first, duration: 30 };
  assert.throws(() => replay('redo'), /后续修改/);
  assert.equal(history.redo.length, 1);
  row = first;
  replay('redo'); assert.deepEqual(row, last);
  replay('undo'); save({ ...first, duration: 120 });
  assert.equal(history.redo.length, 0);
  replay('undo'); assert.deepEqual(row, first);
});

test('shortcuts leave native editing, composition and repeated keys alone', () => {
  const cmd = { metaKey: true, key: 'z' };
  assert.equal(historyShortcut(cmd), 'undo');
  assert.equal(historyShortcut({ ...cmd, key: 'Z', shiftKey: true }), 'redo');
  assert.equal(historyShortcut({ ctrlKey: true, key: 'z', shiftKey: true }), 'redo');
  for (const extra of [{ isComposing: true }, { repeat: true }, { defaultPrevented: true },
    { target: { isContentEditable: true } }, { target: { closest: selector => selector.includes('textarea') } }]) {
    assert.equal(historyShortcut({ ...cmd, ...extra }), null);
  }
});
