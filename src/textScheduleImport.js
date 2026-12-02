import { prepareTextImport } from './textSchedule.js';
import { occurrenceDate } from './timeZones.js';

// This is the only write path. Parsing and availability inspection never call it.
export async function commitTextImport(command, { userId, isCurrentUser, readCourses, createBatch, courseRef, normalizeCourse, tuitionReady }) {
  const guard = () => { if (!userId || !isCurrentUser()) throw Error('账号已改变，已取消本次添加。'); };
  guard();
  if (command.accountId && !tuitionReady) throw Error('课时包尚未联网确认，请稍后重试。');
  const snapshot = await readCourses();
  guard();
  if (snapshot.fromCache !== false) throw Error('无法确认云端最新课表，未添加任何课程。');
  const plan = prepareTextImport(command, snapshot.courses);
  const records = plan.records.map(course => normalizeCourse(course));
  if (records.length) {
    const batch = createBatch();
    for (const course of records) {
      batch.set(courseRef(course.id), course);
      if (command.accountId) batch.bindCourse(course.id, `${occurrenceDate(course.weekId, course.colIndex)}|${course.startTime}`, command.accountId);
    }
    guard();
    try { await batch.commit(); }
    catch (error) { if (batch.transactionStarted !== false) error.textImportUncertain = true; throw error; }
    guard();
  }
  return { count: records.length + plan.alreadySaved.length, added: records.length, alreadySaved: plan.alreadySaved.length, firstRecord: records[0] || plan.alreadySaved[0] };
}
