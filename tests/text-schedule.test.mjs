import test from 'node:test';
import assert from 'node:assert/strict';
import { parseScheduleText, inspectTextSchedule, prepareTextImport } from '../src/textSchedule.js';

const options = { courses: [], timeZone: 'Asia/Shanghai', yearConfirmed: true, ready: true, profile: { title: 'Daisy', category: 'P', price: 400 } };
const row = (date = '2026-12-17', startTime = '18:00', endTime = '20:00', extra = {}) => ({ id: 'r1', recordId: 'text-test1', source: '', date, startTime, endTime, selected: true, ...extra });
const existing = extra => ({ id: 'course1', title: 'Other', startTime: '18:30', endTime: '20:30', colIndex: 3, weekId: '2026-12-14', isFixed: false, ...extra });
const inspect = (rows, more = {}) => inspectTextSchedule(rows, { ...options, ...more });

test('eight sample dates roll into January and total 13.5 real hours after confirmation', () => {
  const text = '12月17日 周四 18:00—20:00 2小时\n12月20日 周日 18:00—19:30 1.5小时\n12月23日 周三 18:00—19:30\n12月24日 周四 18:00—20:00\n12月27日 周日 18:00—19:30\n12月30日 周三 18:00—19:30\n12月31日 周四 18:00—20:00\n1月3日 周日 18:00—19:30';
  const parsed = parseScheduleText(text, { year: 2026 });
  assert.equal(parsed.rows.length, 8);
  assert.equal(parsed.rows[7].date, '2027-01-03');
  assert.equal(inspect(parsed.rows, { yearConfirmed: false })[0].status, 'unresolved');
  const result = inspect(parsed.rows);
  assert.ok(result.every(item => item.status === 'free'));
  assert.equal(result.reduce((sum, item) => sum + item.minutes, 0), 810);
});

test('explicit ISO/slash dates, Chinese meridiem and fullwidth clocks are recognized', () => {
  const parsed = parseScheduleText('2026-12-17 １８：００～２０：００\n2026/12/20 下午6点到7点半\n12/23 10am-11:30am', { year: 2026 });
  assert.deepEqual(parsed.rows.map(item => [item.date, item.startTime, item.endTime]), [
    ['2026-12-17', '18:00', '20:00'], ['2026-12-20', '18:00', '19:30'], ['2026-12-23', '10:00', '11:30'],
  ]);
});

test('invalid dates and relative dates stay unresolved rather than disappearing', () => {
  const parsed = parseScheduleText('2026-02-30 18:00-20:00\n下周三晚上6点到8点');
  assert.equal(parsed.rows.length, 2);
  assert.ok(inspect(parsed.rows).every(item => item.status === 'unresolved'));
});

test('multiple time columns cannot silently create two courses or choose the first timezone', () => {
  const parsed = parseScheduleText('12月17日 周四 英国10:00-12:00 新加坡18:00-20:00 2小时', { year: 2026 });
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].choices.length, 2);
  assert.equal(inspect(parsed.rows)[0].status, 'unresolved');
});

test('a trailing or shared meridiem is never silently certified as a fourteen-hour lesson', () => {
  const parsed = parseScheduleText('2026-12-17 6:00-8:00pm');
  assert.equal(parsed.rows[0].startTime, '18:00');
  assert.equal(parsed.rows[0].endTime, '20:00');
  assert.equal(inspect(parsed.rows)[0].status, 'unresolved');
  assert.equal(inspect([{ ...parsed.rows[0], reviewed: true }])[0].minutes, 120);
});

test('trailing alternative clocks are retained as uncertainty, not silently discarded', () => {
  for (const suffix of ['或12:00', '/12:00', '或者下午1点', '或12']) {
    const parsed = parseScheduleText(`2026-12-17 10:00-11:00${suffix}`);
    assert.equal(inspect(parsed.rows)[0].status, 'unresolved', suffix);
    assert.ok(inspect(parsed.rows)[0].warnings.some(message => /其他时间/.test(message)));
    assert.equal(inspect([{ ...parsed.rows[0], reviewed: true }])[0].status, 'free');
  }
});

test('duration-only inferred end and weekday mismatch require deliberate row review', () => {
  const parsed = parseScheduleText('12月17日 周日 18:00 上1.5小时', { year: 2026 });
  assert.equal(parsed.rows[0].endTime, '19:30');
  assert.equal(inspect(parsed.rows)[0].status, 'unresolved');
  assert.equal(inspect([{ ...parsed.rows[0], reviewed: true }])[0].status, 'free');
});

test('source timezone is mandatory; Singapore is not converted twice', () => {
  assert.equal(inspect([row()], { timeZone: '' })[0].status, 'unresolved');
  assert.equal(inspect([row()], { timeZone: 'Asia/Singapore' })[0].beijing.startTime, '18:00');
  assert.equal(inspect([row('2026-12-17', '10:00', '12:00')], { timeZone: 'Europe/London' })[0].beijing.startTime, '18:00');
  assert.equal(inspect([row('2026-07-17', '10:00', '12:00')], { timeZone: 'Europe/London' })[0].beijing.startTime, '17:00');
});

test('date rollover and DST gaps/folds are not silently normalized', () => {
  const west = inspect([row('2026-12-17', '18:00', '20:00')], { timeZone: 'America/Los_Angeles' })[0];
  assert.equal(west.beijing.date, '2026-12-18');
  assert.equal(west.beijing.startTime, '10:00');
  assert.equal(inspect([row('2026-03-08', '02:30', '03:30')], { timeZone: 'America/Los_Angeles' })[0].status, 'unresolved');
  assert.equal(inspect([row('2026-11-01', '01:30', '02:30')], { timeZone: 'America/Los_Angeles' })[0].status, 'unresolved');
});

test('overnight is explicit and duration is based on actual instants', () => {
  assert.equal(inspect([row('2026-12-17', '23:00', '00:30')])[0].status, 'unresolved');
  const result = inspect([row('2026-12-17', '23:00', '00:30', { overnight: true })])[0];
  assert.equal(result.status, 'free');
  assert.equal(result.minutes, 90);
  assert.equal(inspect([row('2026-12-17', '18:00', '18:00')])[0].status, 'unresolved');
});

test('overlap reports the other course and exact overlap; touching endpoints are free', () => {
  const hit = inspect([row()], { courses: [existing({})] })[0];
  assert.equal(hit.status, 'conflict');
  assert.equal(hit.conflicts[0].title, 'Other');
  assert.equal(hit.conflicts[0].overlapMinutes, 90);
  assert.equal(inspect([row()], { courses: [existing({ startTime: '20:00', endTime: '21:00' })] })[0].status, 'free');
});

test('candidates conflict with each other, but unselected candidates do not block import', () => {
  const a = row(), b = row('2026-12-17', '19:00', '21:00', { id: 'r2', recordId: 'text-test2' });
  assert.ok(inspect([a, b]).every(item => item.status === 'conflict'));
  assert.equal(inspect([a, { ...b, selected: false }])[0].status, 'free');
});

test('same learner/time duplicate is distinct from another learner conflict', () => {
  const a = existing({ title: 'Daisy', startTime: '18:00', endTime: '20:00' });
  assert.equal(inspect([row()], { courses: [a] })[0].status, 'duplicate');
  assert.equal(inspect([row()], { courses: [{ ...a, studentId: 'other' }], profile: { title: 'Daisy', studentId: 'mine' } })[0].status, 'conflict');
});

test('weekly, biweekly, cancelled single weeks and recurrence end boundaries match the timetable', () => {
  const fixed = existing({ isFixed: true, baseWeekId: '2026-12-07', isBiweekly: true });
  assert.equal(inspect([row()], { courses: [fixed] })[0].status, 'free');
  assert.equal(inspect([row('2026-12-24')], { courses: [fixed] })[0].status, 'conflict');
  assert.equal(inspect([row('2026-12-24')], { courses: [{ ...fixed, excludedWeeks: ['2026-12-21'] }] })[0].status, 'free');
  assert.equal(inspect([row('2026-12-24')], { courses: [{ ...fixed, endWeekId: '2026-12-21' }] })[0].status, 'free');
});

test('cancelled/suspended records free time; pending and not-yet-completed bookings are still busy', () => {
  for (const flags of [{ cancelled: true }, { status: '已取消' }, { isSuspended: true }]) assert.equal(inspect([row()], { courses: [existing(flags)] })[0].status, 'free');
  for (const flags of [{ completed: false }, { status: 'pending' }, { status: '未完成' }]) assert.equal(inspect([row()], { courses: [existing(flags)] })[0].status, 'conflict');
});

test('previous-day overnight bookings conflict across midnight', () => {
  const night = existing({ colIndex: 2, startTime: '23:30', endTime: '01:00' });
  assert.equal(inspect([row('2026-12-17', '00:30', '01:30')], { courses: [night] })[0].conflicts[0].overlapMinutes, 30);
});

test('unknown biweekly phase and offline cache cannot certify availability', () => {
  assert.equal(inspect([row()], { ready: false })[0].status, 'unresolved');
  const unknown = existing({ isFixed: true, isBiweekly: true });
  assert.equal(inspect([row()], { courses: [unknown] })[0].status, 'unresolved');
});

test('invalid recurrence dates cannot disappear behind lexical filters and certify free time', () => {
  for (const flags of [
    { isFixed: true, isBiweekly: true, baseWeekId: 'not-a-date' },
    { isFixed: true, isBiweekly: true, baseWeekId: '2026-99-99' },
    { isFixed: true, baseWeekId: '2026-12-08' },
    { isFixed: true, endWeekId: '2000-99-99' },
    { isFixed: true, baseWeekId: '2026-12-14', endWeekId: '2026-12-07' },
    { weekId: 'not-a-date' }, { weekId: '2026-12-17' },
  ]) assert.equal(inspect([row()], { courses: [existing(flags)] })[0].status, 'unresolved', JSON.stringify(flags));
});

test('prepare builds dated temporary courses with safe explicit rate/identity and no mutation', () => {
  const source = existing({ id: 'source', startTime: '09:00', endTime: '10:00', studentId: 'student-a', studentTimeZone: 'Europe/London', isFixed: true, lessonTrackingEnabled: true, lessonTrackingAnchors: [] });
  const courses = [source], snapshot = structuredClone(courses);
  const result = prepareTextImport({ ...options, rows: [row()], profile: { ...options.profile, sourceCourseId: 'source' } }, courses);
  assert.equal(result.records[0].weekId, '2026-12-14');
  assert.equal(result.records[0].colIndex, 3);
  assert.equal(result.records[0].isFixed, false);
  assert.equal(result.records[0].price, 400);
  assert.equal(result.records[0].duration, 120);
  assert.equal(result.records[0].studentId, 'student-a');
  assert.deepEqual(courses, snapshot);
});

test('prepare rejects unresolved, conflicting, missing profile and empty selections before save', () => {
  for (const command of [
    { ...options, rows: [row()], timeZone: '' }, { ...options, rows: [row()], profile: { title: 'Daisy', price: 400 } },
    { ...options, rows: [row()], profile: { ...options.profile, price: '' } }, { ...options, rows: [{ ...row(), selected: false }] },
  ]) assert.throws(() => prepareTextImport(command, []));
  assert.throws(() => prepareTextImport({ ...options, rows: [row()] }, [existing({})]));
});

test('uncertain-save retries reuse matching IDs, never overwrite changed records or duplicate courses', () => {
  const command = { ...options, rows: [row()] };
  const saved = prepareTextImport(command, []).records;
  const retry = prepareTextImport(command, saved);
  assert.equal(retry.records.length, 0);
  assert.equal(retry.alreadySaved.length, 1);
  assert.throws(() => prepareTextImport(command, [{ ...saved[0], price: 999 }]));
});

test('bounds and unrecognized numerical lines are explicit, not silent truncation', () => {
  assert.throws(() => parseScheduleText('a'.repeat(12001)));
  assert.throws(() => parseScheduleText(Array(51).fill('12/17 18:00-20:00').join('\n'), { year: 2026 }));
  assert.equal(parseScheduleText('学员：Daisy\n下周三 18:00-20:00').rows.length, 1);
});
