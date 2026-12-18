import test from 'node:test';
import assert from 'node:assert/strict';
import { studentArchive, studentNameLists } from '../src/studentArchive.js';

test('archive hides every matching suggestion without changing past or future courses', () => {
  const courses = [
    { title: 'Ann', date: '2025-01-01', value: 300, duration: 90 },
    { title: 'Ann', isFixed: true, value: 400, duration: 60 },
    { title: 'Anna' }, { title: 'Bo' }
  ];
  const original = structuredClone(courses);
  assert.deepEqual(studentNameLists(courses, ['Ann'], 'AN'), {
    active: ['Anna', 'Bo'], suggestions: ['Anna']
  });
  assert.deepEqual(studentNameLists(courses, []).suggestions, ['Ann', 'Anna', 'Bo']);
  assert.deepEqual(courses, original);
});

test('archive and restore only update the current user’s name list, never courses or backups', async () => {
  const writes = [];
  const api = {
    doc: (_, ...parts) => parts.join('/'),
    arrayUnion: add => ({ add }), arrayRemove: remove => ({ remove }),
    setDoc: async (...args) => { writes.push(args); },
    onSnapshot: (_, receive) => { receive({ data: () => undefined }); }
  };
  const first = studentArchive({}, 'app', 'one', api);
  first.listen(names => assert.deepEqual(names, []));
  await first.setArchived('Ann', true);
  await first.setArchived('Ann', false);
  await studentArchive({}, 'app', 'two', api).setArchived('Bo', true);
  const path = 'artifacts/app/users/one/app_state/archived_student_names';
  assert.deepEqual(writes, [
    [path, { names: { add: 'Ann' } }, { merge: true }],
    [path, { names: { remove: 'Ann' } }, { merge: true }],
    [path.replace('/one/', '/two/'), { names: { add: 'Bo' } }, { merge: true }]
  ]);
  api.setDoc = async () => { throw Error('permission denied'); };
  await assert.rejects(studentArchive({}, 'app', 'one', api).setArchived('Ann', true), /permission denied/);
});
