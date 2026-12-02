import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { commitTextImport } from '../src/textScheduleImport.js';
import { prepareTextImport } from '../src/textSchedule.js';
import { createCourseWriteBatch } from '../src/tuitionStore.js';

const command = { ready: true, yearConfirmed: true, timeZone: 'Asia/Shanghai', profile: { title: 'Daisy', category: 'P', price: 400 },
  rows: [{ id: 'r1', recordId: 'text-test1', date: '2026-12-17', startTime: '18:00', endTime: '20:00', selected: true }] };
function setup({ courses = [], fromCache = false, fail = false, current = () => true, read } = {}) {
  const writes = [], bindings = []; let commits = 0, batches = 0;
  const deps = { userId: 'test-only', isCurrentUser: current,
    readCourses: read || (async () => ({ courses, fromCache })),
    courseRef: id => `artifacts/stable-schedule-private-v999/users/test-only/courses/${id}`,
    normalizeCourse: course => course, tuitionReady: true,
    createBatch: () => { batches++; return { set: (path, data) => writes.push({ path, data }), bindCourse: (...args) => bindings.push(args), commit: async () => { if (fail) throw Error('network failed'); commits++; } }; },
  };
  return { deps, writes, bindings, commits: () => commits, batches: () => batches };
}

test('confirmed append uses fresh server courses and one atomic batch at the original private path', async () => {
  const run = setup();
  const result = await commitTextImport(command, run.deps);
  assert.equal(run.commits(), 1);
  assert.equal(run.writes.length, 1);
  assert.equal(run.writes[0].path, 'artifacts/stable-schedule-private-v999/users/test-only/courses/text-test1');
  assert.equal(result.count, 1);
});

test('a conflict that arrived since preview prevents all writes', async () => {
  const run = setup({ courses: [{ id: 'new', title: 'Other', colIndex: 3, weekId: '2026-12-14', startTime: '19:00', endTime: '21:00' }] });
  await assert.rejects(commitTextImport(command, run.deps), /冲突|重复/);
  assert.equal(run.batches(), 0);
});

test('offline snapshots and identity changes before/after reading cannot construct a batch', async () => {
  for (const args of [{ fromCache: true }, { current: () => false }]) {
    const run = setup(args);
    await assert.rejects(commitTextImport(command, run.deps));
    assert.equal(run.batches(), 0);
  }
  let active = true;
  const run = setup({ current: () => active, read: async () => { active = false; return { courses: [], fromCache: false }; } });
  await assert.rejects(commitTextImport(command, run.deps));
  assert.equal(run.batches(), 0);
});

test('package binding is explicit and shares the course transaction', async () => {
  const run = setup();
  await commitTextImport({ ...command, accountId: 'package-a' }, run.deps);
  assert.deepEqual(run.bindings, [['text-test1', '2026-12-17|18:00', 'package-a']]);
  assert.equal(run.commits(), 1);
  const unavailable = setup(); unavailable.deps.tuitionReady = false;
  await assert.rejects(commitTextImport({ ...command, accountId: 'package-a' }, unavailable.deps));
  assert.equal(unavailable.batches(), 0);
});

test('network failure is returned to the caller, with no automatic second commit', async () => {
  const run = setup({ fail: true });
  await assert.rejects(commitTextImport(command, run.deps), error => error.textImportUncertain && /network failed/.test(error.message));
  assert.equal(run.batches(), 1);
});

test('declining the package impact confirmation is a known cancellation, not an uncertain write', async () => {
  const run = setup(); let transactions = 0;
  run.deps.createBatch = () => createCourseWriteBatch({
    db: {}, appId: 'stable-schedule-private-v999', userId: 'test-only', isCurrentUser: () => true, beforeCourses: [],
    tuitionState: { status: 'ready', accounts: [{ id: 'package-a', studentName: 'Daisy', subject: 'Maths', category: 'P', startsAt: 0 }], bindings: [] },
    sdk: { doc: (...args) => args.slice(1).join('/'), runTransaction: async () => { transactions++; } },
    confirmImpact: () => false,
  });
  await assert.rejects(commitTextImport({ ...command, accountId: 'package-a' }, run.deps), error => {
    assert.match(error.message, /已取消/);
    assert.equal(Boolean(error.textImportUncertain), false, 'draft should remain editable after cancellation');
    return true;
  });
  assert.equal(transactions, 0);
});

test('package validation before starting a transaction leaves the draft editable', async () => {
  const run = setup(); let transactions = 0;
  run.deps.createBatch = () => createCourseWriteBatch({
    db: {}, appId: 'stable-schedule-private-v999', userId: 'test-only', isCurrentUser: () => true, beforeCourses: [],
    tuitionState: { status: 'ready', accounts: [{ id: 'package-a', studentName: 'Daisy', subject: 'Maths', category: 'A', startsAt: 0 }], bindings: [] },
    sdk: { doc: (...args) => args.slice(1).join('/'), runTransaction: async () => { transactions++; } },
  });
  await assert.rejects(commitTextImport({ ...command, accountId: 'package-a' }, run.deps), error => {
    assert.match(error.message, /课程类别/);
    assert.equal(Boolean(error.textImportUncertain), false);
    return true;
  });
  assert.equal(transactions, 0);
});

test('retry after an uncertain save acknowledges matching IDs without another batch', async () => {
  const saved = prepareTextImport(command, []).records;
  const run = setup({ courses: saved });
  const result = await commitTextImport(command, run.deps);
  assert.equal(result.count, 1);
  assert.equal(result.alreadySaved, 1);
  assert.equal(run.batches(), 0);
});

test('App adapter blocks a rapid second save and rechecks the signed-in owner after reading', async () => {
  const source = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const at = source.indexOf('  const handleTextScheduleImport = async');
  assert.ok(at >= 0, 'App must provide the guarded text-import adapter');
  const handler = source.slice(at, source.indexOf('\n  };', at) + 5);
  let finishRead, commits = 0;
  const context = vm.createContext({
    user: { uid: 'test-only' }, canEdit: true, dataState: 'ready', saveInFlightRef: { current: false }, activeUserIdRef: { current: 'test-only' },
    setSyncing() {}, setRestoreError() {}, setViewWeekStart() {}, setScheduleView() {}, tuition: { state: { status: 'ready' } },
    db: {}, FIXED_APP_ID: 'stable-schedule-private-v999', currentWeekId: '2026-12-14', commitTextImport,
    getDocs: () => new Promise(resolve => { finishRead = resolve; }), getCoursesRef: () => ({}),
    normalizeCourseDataset: rows => rows, normalizeCourse: course => course, doc: (...args) => args.at(-1), timeToMinutes: () => 1080,
    courseWriteBatch: () => ({ set() {}, commit: async () => { commits++; } }),
  });
  vm.runInContext(handler + '\nglobalThis.run=handleTextScheduleImport;', context);
  const first = context.run(command);
  await assert.rejects(context.run(command), /保存|添加/);
  context.activeUserIdRef.current = 'another-user';
  finishRead({ metadata: { fromCache: false }, docs: [] });
  await assert.rejects(first, /账号/);
  assert.equal(commits, 0);
  assert.equal(context.saveInFlightRef.current, false);
});
