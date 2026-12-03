import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectTextSchedule, prepareTextImport } from '../src/textSchedule.js';

const profile = { title: 'Timezone fixture', category: 'P', price: 400 };
const booking = (weekId, colIndex, startTime, endTime) => ({ id: 'beijing-booking', title: 'Beijing fixture', weekId, colIndex, startTime, endTime, isFixed: false });
const fixtures = [
  { name: 'London winter overlaps the Beijing evening, not the same wall clock', zone: 'Europe/London', date: '2026-12-17', start: '10:00', end: '12:00',
    course: booking('2026-12-14', 3, '18:30', '20:30'), want: ['2026-12-17', '18:00', '20:00', 90] },
  { name: 'matching wall clocks in different timezones are not a conflict', zone: 'Europe/London', date: '2026-12-17', start: '10:00', end: '12:00',
    course: booking('2026-12-14', 3, '10:00', '12:00'), want: ['2026-12-17', '18:00', '20:00', 0] },
  { name: 'London evening checks Friday morning in Beijing after conversion', zone: 'Europe/London', date: '2026-12-17', start: '18:00', end: '19:30',
    course: booking('2026-12-14', 4, '02:30', '03:30'), want: ['2026-12-18', '02:00', '03:30', 60] },
  { name: 'Los Angeles evening checks the following Beijing date', zone: 'America/Los_Angeles', date: '2026-12-17', start: '18:00', end: '19:30',
    course: booking('2026-12-14', 4, '10:30', '11:30'), want: ['2026-12-18', '10:00', '11:30', 60] },
  { name: 'Bangkok uses UTC+7 rather than the Beijing UTC+8 wall clock', zone: 'Asia/Bangkok', date: '2026-12-17', start: '18:00', end: '19:30',
    course: booking('2026-12-14', 3, '19:30', '20:30'), want: ['2026-12-17', '19:00', '20:30', 60] },
  { name: 'London summer offset is derived from the selected date', zone: 'Europe/London', date: '2026-07-17', start: '10:00', end: '12:00',
    course: booking('2026-07-13', 4, '17:30', '18:30'), want: ['2026-07-17', '17:00', '19:00', 60] },
];

for (const fixture of fixtures) test(fixture.name, () => {
  const rows = [{ id: 'row', recordId: 'text-timezone-regression', date: fixture.date, startTime: fixture.start, endTime: fixture.end, selected: true }];
  const options = { courses: [fixture.course], timeZone: fixture.zone, profile, ready: true, yearConfirmed: true };
  const [result] = inspectTextSchedule(rows, options);
  assert.deepEqual([result.beijing.date, result.beijing.startTime, result.beijingEnd.time,
    result.conflicts.reduce((sum, hit) => sum + hit.overlapMinutes, 0)], fixture.want);
  assert.equal(result.status, fixture.want[3] > 0 ? 'conflict' : 'free');
  if (fixture.want[3] > 0) assert.throws(() => prepareTextImport({ ...options, rows }, [fixture.course]), /冲突/);
  else assert.doesNotThrow(() => prepareTextImport({ ...options, rows }, [fixture.course]));
  const [record] = prepareTextImport({ ...options, rows }, []).records;
  assert.equal(record.weekId, fixture.course.weekId);
  assert.equal(record.colIndex, fixture.course.colIndex);
  assert.equal(record.startTime, fixture.want[1]);
  assert.equal(record.endTime, fixture.want[2]);
  assert.equal(record.studentTimeZone, fixture.zone);
});
