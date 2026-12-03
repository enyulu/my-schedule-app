import { BEIJING_ZONE, beijingPlacement, resolveWallTime, shiftDate, zonedParts } from './timeZones.js';

const pad = value => String(value).padStart(2, '0');
const datePattern = /(?<![\d:])(?:(\d{4})\s*[年/.-]\s*)?(\d{1,2})\s*[月/.-]\s*(\d{1,2})\s*日?(?![\d:]|\s*(?:小时|课时|hours?\b|h\b))/i;
const clock = '(?:(?:上午|下午|晚上|早上|中午|凌晨)\\s*)?\\d{1,2}(?::\\d{2}|点(?:半|\\d{1,2}分?)?)?\\s*(?:am|pm)?';
const rangePattern = new RegExp(`(?<!\\d)(${clock})\\s*[-—–−~～至到]\\s*(${clock})(?!\\d)`, 'gi');
const englishDatePattern = /(?<![\d:])\b(\d{1,2})(?:st|nd|rd|th)?\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{4})\b/gi;
const monthNames = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const validDate = date => /^\d{4}-\d{2}-\d{2}$/.test(date || '') && Number(date.slice(0, 4)) >= 1900
  && Number(date.slice(0, 4)) <= 2100 && shiftDate(date, 0) === date;
const validWeek = date => validDate(date) && new Date(`${date}T00:00:00Z`).getUTCDay() === 1;
const minuteOf = time => /^([01]\d|2[0-3]):[0-5]\d$/.test(time || '') ? Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) : NaN;
const periodOf = text => text.match(/上午|下午|晚上|早上|中午|凌晨|am|pm/i)?.[0].toLowerCase() || '';
const parseClock = (text, inherited = '') => {
  const match = text.match(/(\d{1,2})(?::(\d{2})|点(半|\d{1,2})?分?)?/);
  if (!match) return '';
  let hour = Number(match[1]);
  const minute = match[3] === '半' ? 30 : Number(match[2] || match[3] || 0);
  const period = periodOf(text) || inherited;
  if (['下午', '晚上', 'pm'].includes(period) && hour < 12) hour += 12;
  if (['上午', '凌晨', '早上', 'am'].includes(period) && hour === 12) hour = 0;
  if (period === '中午' && hour < 11) hour += 12;
  return hour <= 23 && minute <= 59 ? `${pad(hour)}:${pad(minute)}` : '';
};

/** Conservative extraction: uncertain lines stay editable, never become hidden writes. */
export function parseScheduleText(text, { year } = {}) {
  if (typeof text !== 'string' || text.length > 12000) throw Error('文字最多12000字，请分批粘贴。');
  const lines = text.normalize('NFKC').split(/\r?\n|[;；]/).map(line => line.trim()).filter(Boolean);
  const rows = [], notices = [];
  let currentYear = Number(year), lastMonth = null;
  for (let index = 0; index < lines.length; index++) {
    let source = lines[index].replace(/^\s*(?:[•*]|\d+[、)]|\d+\.\s)\s*/, '');
    const dateMatch = source.match(datePattern);
    if (!dateMatch && !/\d|星期|周[一二三四五六日天]|下周|明天|今天/.test(source)) {
      notices.push(`未作为课程导入：${source}`); continue;
    }
    const row = { id: `line-${index + 1}`, source, date: '', startTime: '', endTime: '', selected: true, choices: [], reviewed: false, overnight: false };
    let rest = source;
    if (dateMatch) {
      const [, explicit, monthText, dayText] = dateMatch, month = Number(monthText);
      if (explicit) currentYear = Number(explicit);
      else if (lastMonth >= 10 && month <= 2) currentYear += 1;
      row.yearMissing = !explicit;
      row.date = Number.isInteger(currentYear) ? `${currentYear}-${pad(month)}-${pad(Number(dayText))}` : '';
      lastMonth = month;
      rest = source.slice((dateMatch.index || 0) + dateMatch[0].length);
      // A date on its own may be followed by its time range on the next line.
      if (!/\d/.test(rest) && lines[index + 1] && !datePattern.test(lines[index + 1]) && /\d/.test(lines[index + 1])) {
        rest += ` ${lines[++index]}`; source += `\n${lines[index]}`; row.source = source;
      }
    }
    const weekday = source.match(/(?:星期|周|礼拜)([一二三四五六日天1-7])/);
    row.multipleDates = Boolean(dateMatch && datePattern.test(rest));
    // Bilingual date labels are not time alternatives. Retain their dates for
    // comparison at review time, including after the user edits the chosen date.
    rest = rest.replace(englishDatePattern, (_, day, month, annotationYear) => {
      (row.annotationDates ||= []).push(`${annotationYear}-${pad(monthNames.indexOf(month.slice(0, 3).toLowerCase()) + 1)}-${pad(Number(day))}`);
      return ' ';
    });
    row.weekday = weekday ? /[1-7]/.test(weekday[1]) ? Number(weekday[1]) - 1 : '一二三四五六日'.indexOf(weekday[1].replace('天', '日')) : null;
    const duration = rest.match(/(\d+(?:\.\d+)?)\s*(小时|课时|分钟|hours?\b|hrs?\b|min(?:utes?)?\b)/i);
    row.statedMinutes = duration ? Math.round(Number(duration[1]) * (/分钟|^min/i.test(duration[2]) ? 1 : 60)) : null;
    const matches = [...rest.matchAll(rangePattern)];
    row.choices = matches.map(match => ({ startTime: parseClock(match[1], periodOf(match[2])), endTime: parseClock(match[2], periodOf(match[1])) }));
    row.inferredPeriod = matches.some(match => Boolean(periodOf(match[1])) !== Boolean(periodOf(match[2])));
    const unconsumed = rest.replace(rangePattern, ' ');
    row.extraTimes = matches.length > 0 && /\d{1,2}(?::\d{2}|点|\s*[ap]m\b)|(?:或(?:者)?|\/)\s*\d/i.test(unconsumed);
    if (row.choices.length === 1) Object.assign(row, row.choices[0]);
    else if (!row.choices.length) {
      const single = rest.match(/(?:(?:上午|下午|晚上|早上|中午|凌晨)\s*)?\d{1,2}(?::\d{2}|点(?:半|\d{1,2}分?)?)(?:\s*[ap]m)?/i);
      if (single && row.statedMinutes > 0 && row.statedMinutes < 1440) {
        row.startTime = parseClock(single[0]);
        const end = minuteOf(row.startTime) + row.statedMinutes;
        if (Number.isFinite(end)) row.endTime = `${pad(Math.floor(end / 60) % 24)}:${pad(end % 60)}`;
        row.inferredEnd = true;
      }
    }
    rows.push(row);
    if (rows.length > 50) throw Error('每批最多50堂课，请拆分后识别。');
  }
  return { rows, notices };
}

const cancelled = course => course.cancelled || course.canceled || course.isCancelled || course.isCanceled || course.isSuspended
  || ['cancelled', 'canceled', 'suspended', '取消', '已取消', '停课'].includes(String(course.status || '').trim().toLowerCase());
const identity = course => {
  for (const key of ['studentId', 'studentName', 'student']) if (course?.[key]) return `${key}:${course[key]}`;
  return '';
};
const sameLearner = (a, b) => a?.title?.trim() && a.title.trim() === b.title?.trim() && identity(a) === identity(b);
const overlap = (a, b) => Math.max(0, Math.min(a.endsAt, b.endsAt) - Math.max(a.startsAt, b.startsAt)) / 60000;

function resolveRow(row, { timeZone, yearConfirmed }) {
  const result = { ...row, errors: [], warnings: [], conflicts: [], status: 'unresolved' };
  if (!validDate(row.date)) result.errors.push('请选择有效的完整日期（包括年份）。');
  if (row.multipleDates) result.errors.push('同一行有多个日期，请在原文中拆成每行一堂后重新识别。');
  if (row.yearMissing && !yearConfirmed) result.errors.push('原文没有年份，请先确认参考年份及跨年日期。');
  if (!Number.isFinite(minuteOf(row.startTime)) || !Number.isFinite(minuteOf(row.endTime))) result.errors.push('请补充或选择有效的开始、结束时间。');
  if (!timeZone) result.errors.push('请选择原文时间所属的时区。');
  if (row.startTime === row.endTime && row.startTime) result.errors.push('开始与结束时间不能相同。');
  if (row.endTime < row.startTime && !row.overnight) result.errors.push('结束时间早于开始时间；请明确确认是跨日课程。');
  if (result.errors.length) return result;
  const endDate = row.overnight ? shiftDate(row.date, 1) : row.date;
  const start = resolveWallTime(row.date, row.startTime, timeZone), end = resolveWallTime(endDate, row.endTime, timeZone);
  if (start.status !== 'valid' || end.status !== 'valid') { result.errors.push('该时区时间无效，或处在夏令时缺失／重复时段，请核对具体时间。'); return result; }
  const startsAt = start.instants[0], endsAt = end.instants[0], minutes = (endsAt - startsAt) / 60000;
  if (minutes <= 0 || minutes > 1440) { result.errors.push('课程时长必须大于0且不超过24小时。'); return result; }
  Object.assign(result, { startsAt, endsAt, minutes, beijing: beijingPlacement(startsAt), beijingEnd: zonedParts(endsAt, BEIJING_ZONE) });
  const weekday = (new Date(`${row.date}T00:00:00Z`).getUTCDay() + 6) % 7;
  if (row.weekday !== null && row.weekday !== undefined && row.weekday !== weekday) result.warnings.push('原文星期与日期不一致，请以核对后的日期为准。');
  if (row.statedMinutes !== null && row.statedMinutes !== undefined && row.statedMinutes !== minutes) result.warnings.push(`原文时长${row.statedMinutes}分钟，与起止时间计算的${minutes}分钟不一致。`);
  if (row.choices?.length > 1) result.warnings.push('原文有多组时间，请确认已选择正确的一组，并核对输入时区。');
  if (row.inferredEnd) result.warnings.push('结束时间按文字时长推算，请核对。');
  if (row.inferredPeriod) result.warnings.push('部分时间的上午／下午按上下文补全，请核对起止时间。');
  if (row.extraTimes) result.warnings.push('原文还包含其他时间或备选时间，请编辑为确定的起止时间后确认。');
  if (row.annotationDates?.some(date => !validDate(date) || date !== row.date)) result.warnings.push('原文英文日期与当前上课日期不一致，请核对日期。');
  if (result.warnings.length && !row.reviewed) result.errors.push('请核对本行提示，并勾选“按本行编辑结果使用”。');
  return result;
}

function busyOccurrences(course, date, cache) {
  const cacheKey = `${course.id}|${date}`;
  if (cache.has(cacheKey)) return cache.get(cacheKey);
  const result = { occurrences: [], warnings: [] };
  cache.set(cacheKey, result);
  if (cancelled(course)) return result;
  const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  if (Number(course.colIndex ?? course.weekday) !== weekday) return result;
  const week = shiftDate(date, -weekday);
  if (course.isFixed) {
    if (course.baseWeekId && !validWeek(course.baseWeekId) || course.endWeekId && !validWeek(course.endWeekId)
      || course.baseWeekId && course.endWeekId && course.endWeekId < course.baseWeekId) {
      result.warnings.push(`固定课程“${course.title || course.id}”的起止周无效，无法确认空档。`); return result;
    }
    if (course.baseWeekId && week < course.baseWeekId || course.endWeekId && week >= course.endWeekId || course.excludedWeeks?.includes(week)) return result;
    if (course.isBiweekly) {
      if (!validWeek(course.baseWeekId)) { result.warnings.push(`隔周课程“${course.title}”缺少有效起始周，无法确认空档。`); return result; }
      const weeks = Math.round((new Date(`${week}T00:00:00Z`) - new Date(`${course.baseWeekId}T00:00:00Z`)) / 604800000);
      if (weeks % 2 !== 0) return result;
    }
  } else {
    if (!validWeek(course.weekId)) { result.warnings.push(`临时课程“${course.title || course.id}”的日期无效，无法确认空档。`); return result; }
    if (course.weekId !== week) return result;
  }
  const startMinutes = minuteOf(course.startTime), endMinutes = minuteOf(course.endTime);
  const minutes = (endMinutes - startMinutes + 1440) % 1440 || (Number(course.duration) === 1440 ? 1440 : 0);
  if (!Number.isFinite(minutes) || !minutes) { result.warnings.push(`课程“${course.title || course.id}”的时间无效，无法确认空档。`); return result; }
  const resolved = resolveWallTime(date, course.startTime, BEIJING_ZONE);
  if (resolved.status !== 'valid') { result.warnings.push('已有课程的日期或时间无法核对。'); return result; }
  result.occurrences.push({ courseId: course.id, title: course.title || course.name, date, startsAt: resolved.instants[0], endsAt: resolved.instants[0] + minutes * 60000, course });
  return result;
}

/** No I/O: availability is calculated from a supplied, server-confirmed snapshot. */
export function inspectTextSchedule(rows, options) {
  const results = rows.map(item => resolveRow(item, options)), cache = new Map();
  for (const item of results) {
    if (!options.ready) item.errors.push('课表尚未联网确认，不能据缓存判断可安排。');
    if (item.beijing) {
      const endDate = item.beijingEnd.date;
      for (let date = shiftDate(item.beijing.date, -1); date <= endDate; date = shiftDate(date, 1)) {
        for (const course of options.courses || []) {
          const existing = busyOccurrences(course, date, cache);
          item.errors.push(...existing.warnings);
          for (const booked of existing.occurrences) {
            const overlapMinutes = overlap(item, booked);
            if (overlapMinutes > 0) item.conflicts.push({ ...booked, kind: 'existing', overlapMinutes,
              duplicate: item.startsAt === booked.startsAt && item.endsAt === booked.endsAt && sameLearner(options.profile, course) });
          }
        }
      }
      for (const other of results) {
        // Exclusion controls the write plan, not visibility of its reason.
        // Selected rows ignore excluded peers; excluded rows still explain all
        // competing candidates so "only free" never erases their diagnostics.
        // App applies confirmed imports to courses before onImport resolves.
        if (other === item || other.imported || !other.beijing || item.selected !== false && other.selected === false) continue;
        const overlapMinutes = overlap(item, other);
        if (overlapMinutes > 0) item.conflicts.push({ kind: 'batch', title: `本批第${results.indexOf(other) + 1}堂`, date: other.beijing.date,
          startsAt: other.startsAt, endsAt: other.endsAt, overlapMinutes, candidateSelected: other.selected !== false,
          duplicate: item.startsAt === other.startsAt && item.endsAt === other.endsAt });
      }
    }
    item.errors = [...new Set(item.errors)];
    item.status = item.errors.length ? 'unresolved' : item.conflicts.some(hit => hit.duplicate) ? 'duplicate' : item.conflicts.length ? 'conflict' : 'free';
  }
  return results;
}

const importFields = ['title', 'startTime', 'endTime', 'duration', 'weekId', 'colIndex', 'price', 'category', 'notes', 'studentTimeZone', 'studentId', 'studentName', 'student', 'subject'];
const sameImportedRecord = (a, b) => !b.isFixed && importFields.every(key => (a[key] ?? '') === (b[key] ?? ''));

/** Pure append plan; retries identify already-written rows, never overwrite them. */
export function prepareTextImport(command, courses) {
  const { rows, profile, timeZone, yearConfirmed, ready } = command;
  if (!ready) throw Error('请先联网确认课表后再添加。');
  if (!Array.isArray(rows) || rows.length > 50) throw Error('每批最多50堂课。');
  const selected = rows.filter(item => item.selected !== false);
  if (!selected.length) throw Error('请先勾选需要添加的课程。');
  const title = String(profile?.title || '').trim(), category = profile?.category, price = Number(profile?.price);
  if (!title || !['A', 'B', 'P'].includes(category) || profile?.price === '' || profile?.price == null || !Number.isFinite(price) || price < 0) throw Error('添加前请确认课程名称、A/B/P类别及有效的每小时单价。');
  const source = profile.sourceCourseId ? courses.find(course => course.id === profile.sourceCourseId) : null;
  if (profile.sourceCourseId && !source) throw Error('所选历史课程已不存在，请重新选择学员资料。');
  const baseOptions = { courses: [], profile: { ...source, title }, timeZone, yearConfirmed, ready };
  const resolved = inspectTextSchedule(selected, baseOptions);
  if (resolved.some(item => item.errors.length)) throw Error('仍有日期、时区或识别内容待确认，请先核对。');
  const planned = resolved.map(item => {
    if (!/^[\w-]{1,100}$/.test(item.recordId || '')) throw Error('导入编号无效，请重新识别文字。');
    const record = { id: item.recordId, name: title, title, startTime: item.beijing.startTime, endTime: item.beijingEnd.time, duration: item.minutes,
      colIndex: item.beijing.colIndex, weekday: item.beijing.colIndex, weekId: item.beijing.weekId, isFixed: false, isBiweekly: false, recurrence: 'temp', excludedWeeks: [],
      price, value: price, category, tag: category, notes: String(profile.notes || ''), studentTimeZone: timeZone,
      lessonTrackingEnabled: Boolean(source?.lessonTrackingEnabled), lessonTrackingAnchors: structuredClone(source?.lessonTrackingAnchors || []), lessonCycleStarts: [...(source?.lessonCycleStarts || [])] };
    for (const key of ['studentId', 'studentName', 'student', 'subject']) if (typeof source?.[key] === 'string' && source[key]) record[key] = source[key];
    return { item, record };
  });
  if (new Set(planned.map(entry => entry.record.id)).size !== planned.length) throw Error('本批导入编号重复，请重新识别。');
  const alreadySaved = [], remaining = [];
  for (const entry of planned) {
    const previous = courses.find(course => course.id === entry.record.id);
    if (!previous) remaining.push(entry);
    else if (sameImportedRecord(entry.record, previous)) alreadySaved.push(entry.record);
    else throw Error('本次编号对应的课程已有不同内容，未覆盖；请先核对课表。');
  }
  const finalCheck = inspectTextSchedule(remaining.map(entry => entry.item), { ...baseOptions, courses });
  if (finalCheck.some(item => item.status !== 'free')) throw Error('勾选课程存在冲突、重复或无法确认的空档，请重新检查。');
  return { records: remaining.map(entry => entry.record), alreadySaved };
}
