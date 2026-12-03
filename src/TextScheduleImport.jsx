import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, CheckCheck, FileText, LoaderCircle, ShieldCheck, Trash2, X } from 'lucide-react';
import { inspectTextSchedule, parseScheduleText } from './textSchedule.js';
import { BEIJING_ZONE, TIME_ZONES, formatOffset, zoneLabel, zonedParts } from './timeZones.js';
import { TimePicker } from './TimeZoneAssistant.jsx';

const field = 'w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-bold text-slate-700 outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-50 disabled:bg-slate-50';
const label = 'block text-xs font-bold text-slate-500 space-y-1.5 min-w-0';
const hours = minutes => new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(minutes / 60);
const statuses = {
  free: { text: '可安排', style: 'text-emerald-700 bg-emerald-50 border-emerald-100' },
  conflict: { text: '时间冲突', style: 'text-rose-700 bg-rose-50 border-rose-100' },
  duplicate: { text: '重复课程', style: 'text-amber-800 bg-amber-50 border-amber-100' },
  unresolved: { text: '待确认', style: 'text-slate-600 bg-slate-100 border-slate-200' },
};
const example = '12月17日 周四 18:00—20:00\n12月20日 周日 18:00—19:30\n12月23日 周三 18:00—19:30\n12月24日 周四 18:00—20:00\n12月27日 周日 18:00—19:30\n12月30日 周三 18:00—19:30\n12月31日 周四 18:00—20:00\n1月3日 周日 18:00—19:30';

function TimeRangeCard({ title, name, start, end, beijing = false }) {
  const offset = start.offsetMinutes === end.offsetMinutes ? formatOffset(start.offsetMinutes)
    : `${formatOffset(start.offsetMinutes)} → ${formatOffset(end.offsetMinutes)}`;
  return <div role="group" aria-label={name} className={`min-w-0 rounded-xl border p-3 ${beijing ? 'border-indigo-100 bg-indigo-50/80 text-indigo-800' : 'border-slate-200 bg-slate-50 text-slate-700'}`}>
    <div className="flex flex-wrap items-center justify-between gap-1.5"><h4 className="text-xs font-black">{title}</h4><span className="text-[10px] font-bold rounded-md bg-white/80 px-1.5 py-0.5">{offset}</span></div>
    <dl className="mt-2 grid grid-cols-[2em_minmax(0,1fr)] gap-x-2 gap-y-1.5 text-xs leading-relaxed">
      <dt className="opacity-60">开始</dt><dd className="min-w-0 font-bold tabular-nums">{start.date} <span className="opacity-60 font-medium">{start.weekday}</span> <span className="whitespace-nowrap">{start.time}</span></dd>
      <dt className="opacity-60">结束</dt><dd className="min-w-0 font-bold tabular-nums">{end.date} <span className="opacity-60 font-medium">{end.weekday}</span> <span className="whitespace-nowrap">{end.time}</span></dd>
    </dl>
  </div>;
}

function LessonTimeComparison({ item, timeZone, index }) {
  // A saved lesson keeps its confirmed display even if the remaining draft
  // changes timezone. This snapshot is UI-only and never enters a course record.
  const range = item.importedTime || { startsAt: item.startsAt, endsAt: item.endsAt, timeZone };
  const start = zonedParts(range.startsAt, range.timeZone), end = zonedParts(range.endsAt, range.timeZone);
  const beijingStart = zonedParts(range.startsAt, BEIJING_ZONE), beijingEnd = zonedParts(range.endsAt, BEIJING_ZONE);
  if (!start || !end || !beijingStart || !beijingEnd) return null;
  const dateChanged = start.date !== beijingStart.date || end.date !== beijingEnd.date;
  return <section role="region" aria-label={`第${index + 1}堂时区对照`} className="space-y-2">
    <div className="grid sm:grid-cols-2 gap-2.5">
      <TimeRangeCard title={`原文时间 · ${zoneLabel(range.timeZone)}`} name="原文时区时间" start={start} end={end} />
      <TimeRangeCard title="课表 · 北京时间" name="北京时间" start={beijingStart} end={beijingEnd} beijing />
    </div>
    <p className="flex flex-wrap items-center gap-1.5 text-[11px] leading-relaxed text-indigo-700"><ShieldCheck size={13} aria-hidden="true" />冲突检查与入表均以北京时间为准 · 本节{hours((range.endsAt - range.startsAt) / 60000)}课时{dateChanged && <span className="rounded-md bg-amber-50 border border-amber-100 text-amber-700 px-1.5 py-0.5">换算后日期不同，请核对</span>}</p>
  </section>;
}

function ConflictTimeNotice({ hit }) {
  const start = zonedParts(hit.startsAt, BEIJING_ZONE), end = zonedParts(hit.endsAt, BEIJING_ZONE);
  if (!start || !end) return null;
  return <div role="note" aria-label="冲突课程时间" className="p-3 rounded-xl bg-rose-50 text-rose-700 text-xs leading-relaxed space-y-1">
    <p className="font-bold">{hit.duplicate ? '重复：' : '冲突：'}{hit.title}{hit.kind === 'batch' && hit.candidateSelected === false && '（未选中的候选课）'}</p>
    <p className="text-[11px] font-bold">北京时间（{formatOffset(start.offsetMinutes)}）</p>
    <p className="tabular-nums">开始：{start.date} {start.time}<br />结束：{end.date} {end.time}</p>
    <p>重叠{hit.overlapMinutes}分钟</p>
  </div>;
}

export default function TextScheduleImport({ courses, ready, accounts, tuitionReady, onImport, onClose }) {
  const [text, setText] = useState(''), [rows, setRows] = useState([]), [notices, setNotices] = useState([]);
  const [year, setYear] = useState(() => zonedParts(Date.now(), BEIJING_ZONE).date.slice(0, 4));
  const [yearConfirmed, setYearConfirmed] = useState(false), [timeZone, setTimeZone] = useState('');
  const [parsed, setParsed] = useState({ text: '', year: '' }), [hasChecked, setHasChecked] = useState(false);
  const [profile, setProfile] = useState({ sourceCourseId: '', title: '', category: '', price: '', notes: '' });
  const [accountId, setAccountId] = useState(''), [error, setError] = useState(''), [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false), [retry, setRetry] = useState(false);
  const busyRef = useRef(false), retryRef = useRef(null), mounted = useRef(true), dialogRef = useRef(null), closeRef = useRef(null);
  const profiles = useMemo(() => {
    const choices = new Map();
    [...courses].sort((a, b) => (b.baseWeekId || b.weekId || '').localeCompare(a.baseWeekId || a.weekId || '')).forEach(course => {
      const key = JSON.stringify([course.title, course.studentId || course.studentName || course.student || '', course.category ?? course.tag]);
      if (!choices.has(key)) choices.set(key, course);
    });
    return [...choices.values()].sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
  }, [courses]);
  const source = courses.find(course => course.id === profile.sourceCourseId);
  const currentProfile = useMemo(() => ({ ...source, ...profile }), [source, profile]);
  const results = useMemo(() => inspectTextSchedule(rows, { courses, timeZone, yearConfirmed, ready, profile: currentProfile }), [rows, courses, timeZone, yearConfirmed, ready, currentProfile]);
  const parsedCurrent = text === parsed.text && year === parsed.year;
  const checked = parsedCurrent && hasChecked && rows.length > 0;
  const selected = results.filter(row => row.selected !== false && !row.imported);
  const excluded = results.filter(row => row.selected === false && !row.imported);
  const selectionReady = selected.length > 0 && selected.every(row => row.status === 'free');
  const profileReady = profile.title.trim() && ['A', 'B', 'P'].includes(profile.category) && profile.price !== '' && Number.isFinite(Number(profile.price)) && Number(profile.price) >= 0;
  const locked = busy || retry;
  const addDisabledReason = !rows.length ? '请先识别排课文字。' : !parsedCurrent ? '原文或参考年份已更改，请重新识别，再检查空档。'
    : !ready ? '课表尚未联网确认，暂不能添加。' : !checked ? '请先点击“仅检查空档”，再选择要添加的课程。'
    : !selected.length ? '当前没有勾选课程；未选入的课程仍保留在列表中。'
    : !selectionReady ? '勾选中还有冲突、重复或待确认课程；请核对，或点击“只选可安排”。'
    : !profileReady ? '添加前请补全学员／课程名称、课程类别和有效单价。'
    : accountId && !tuitionReady ? '课时包尚未联网确认，请稍后重试。' : '';

  const requestClose = () => {
    if (busyRef.current) return;
    if ((text.trim() && !success || retryRef.current) && !window.confirm(retryRef.current ? '本次添加结果尚未确认，建议先重试或核对课表。确定关闭？' : '文字和检查结果尚未添加，确定关闭？')) return;
    onClose();
  };
  useEffect(() => {
    mounted.current = true;
    const previous = document.activeElement;
    closeRef.current?.focus();
    const key = event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeRef.current?.click(); }
      if (event.key !== 'Tab') return;
      const elements = [...dialogRef.current.querySelectorAll('button, input, select, textarea')].filter(el => !el.disabled && el.getClientRects().length);
      const first = elements[0], last = elements.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    window.addEventListener('keydown', key, true);
    return () => { mounted.current = false; window.removeEventListener('keydown', key, true); if (previous?.isConnected) previous.focus(); };
  }, []);

  const updateRow = (id, patch) => { setRows(previous => previous.map(row => row.id === id ? { ...row, ...patch } : row)); setError(''); };
  const parse = () => {
    if (locked) return;
    if (rows.some(row => row.imported) && !window.confirm('将重新识别原文；已添加的课程不会被删除。确定继续？')) return;
    try {
      const result = parseScheduleText(text, { year: Number(year) });
      setRows(result.rows.map(row => ({ ...row, recordId: `text-${crypto.randomUUID()}` })));
      setNotices(result.notices); setParsed({ text, year }); setHasChecked(false); setSuccess(''); setError(result.rows.length ? '' : '未识别到日期和时间，请参考示例，每行填写一堂课。');
    } catch (failure) { setError(failure.message); }
  };
  const check = () => {
    setError('');
    if (!parsedCurrent || !rows.length) { setError('请先识别当前文字，再检查空档。'); return; }
    setHasChecked(true); setSuccess('');
  };
  const selectProfile = id => {
    const course = courses.find(item => item.id === id);
    setProfile(previous => ({ ...previous, sourceCourseId: id, title: course?.title || '', category: course?.category ?? course?.tag ?? '', price: course ? String(course.price ?? course.value ?? '') : '' }));
    setAccountId(''); setError('');
  };
  const submit = async () => {
    if (busyRef.current) return;
    let command = retryRef.current;
    if (!command) {
      if (!checked || !selectionReady || !profileReady || !ready) { setError('请先核对资料并仅勾选可安排的课程，完成检查后再添加。'); return; }
      if (!window.confirm(`确认添加 ${selected.length} 堂临时课程，共 ${hours(selected.reduce((sum, row) => sum + row.minutes, 0))} 课时？\n保存前会再次读取云端课表检查，不覆盖已有课程。${accountId ? '\n这些课程将关联所选课时包。' : ''}`)) return;
      command = structuredClone({ rows: rows.filter(row => !row.imported), profile, accountId, timeZone, yearConfirmed, ready });
      retryRef.current = command;
    }
    busyRef.current = true; setBusy(true); setError('');
    try {
      const result = await onImport(command);
      if (!mounted.current) return;
      const ids = new Set(command.rows.filter(row => row.selected !== false).map(row => row.recordId));
      const confirmedTimes = new Map(results.map(row => [row.recordId, { startsAt: row.startsAt, endsAt: row.endsAt, timeZone: command.timeZone }]));
      setRows(previous => previous.map(row => ids.has(row.recordId) ? { ...row, imported: true, importedTime: confirmedTimes.get(row.recordId), selected: false } : row));
      retryRef.current = null; setRetry(false);
      setSuccess(`已确认 ${result.count} 堂课程：新增 ${result.added} 堂${result.alreadySaved ? `，此前已保存 ${result.alreadySaved} 堂，未重复添加` : ''}。可关闭查看课表。`);
    } catch (failure) {
      if (mounted.current) {
        const uncertain = Boolean(failure.textImportUncertain);
        if (!uncertain) retryRef.current = null;
        setRetry(uncertain);
        setError(uncertain ? `添加尚未确认：${failure.message}。原文与编号已保留，重试不会覆盖或重复添加已确认的课程。` : `未添加：${failure.message} 请核对后再试；检查结果会随修改自动更新。`);
      }
    } finally { busyRef.current = false; if (mounted.current) setBusy(false); }
  };

  return <div className="fixed inset-0 z-[95] bg-slate-900/50 backdrop-blur-sm p-2 sm:p-6 flex items-center justify-center" onMouseDown={event => { if (event.target === event.currentTarget) requestClose(); }}>
    <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="text-schedule-title" className="w-full max-w-5xl max-h-[94dvh] rounded-2xl sm:rounded-[28px] bg-slate-50 shadow-2xl overflow-hidden flex flex-col">
      <header className="shrink-0 px-4 sm:px-6 py-4 border-b border-indigo-100 bg-gradient-to-r from-indigo-50 via-white to-sky-50 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0"><span className="p-2.5 rounded-2xl bg-white text-indigo-600 border border-indigo-100"><FileText size={23} /></span><div><h2 id="text-schedule-title" className="text-lg font-black text-slate-800">文字排课 · 检查空档</h2><p className="text-xs text-slate-500 mt-1">先识别和核对，再检查；只有确认添加才会保存。</p></div></div>
        <button ref={closeRef} type="button" aria-label="关闭文字排课" disabled={busy} onClick={requestClose} className="shrink-0 flex items-center gap-1 p-2 rounded-xl hover:bg-white text-slate-500 disabled:opacity-40"><X size={19} /><span className="hidden sm:inline text-sm">关闭</span></button>
      </header>
      <div className="overflow-y-auto p-4 sm:p-6 space-y-4">
        <div className="grid lg:grid-cols-2 gap-4">
          <fieldset disabled={locked} className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-black text-slate-700">① 粘贴排课文字</h3><button type="button" onClick={() => { setText(example); setSuccess(''); }} className="text-xs font-bold text-indigo-600 hover:underline">填入示例</button></div>
            <textarea aria-label="排课文字" maxLength={12000} rows={7} value={text} onChange={event => { setText(event.target.value); setSuccess(''); }} placeholder={'每行一堂课，例如：\n2026年12月17日 18:00—20:00\n12/20 下午6点到7点半\n\n仅写“下周三”时，请在识别后补全日期。'} className={`${field} resize-y leading-relaxed font-medium`} />
            <div className="grid grid-cols-[100px_1fr] gap-3 items-end"><label className={label}>参考年份<input aria-label="参考年份" type="number" min="1900" max="2100" value={year} onChange={event => { setYear(event.target.value); setYearConfirmed(false); }} className={field} /></label><button type="button" onClick={parse} className="py-2.5 px-4 rounded-xl bg-indigo-600 text-white text-sm font-black hover:bg-indigo-700">识别文字</button></div>
            <p className="text-[11px] leading-relaxed text-slate-400">支持明确日期和起止时间；不调用外部 AI、不上传原文。识别不完整的行会保留供修改。每批最多50堂。</p>
          </fieldset>
          <fieldset disabled={locked} className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-black text-slate-700">② 确认时间与学员资料</h3>
            <label className={label}>原文时间所属时区<select aria-label="原文时区" value={timeZone} onChange={event => setTimeZone(event.target.value)} className={field}><option value="">请选择，避免时区换错</option>{TIME_ZONES.map(zone => <option key={zone.id} value={zone.id}>{zone.label}</option>)}</select></label>
            <label className="flex items-start gap-2 text-xs leading-relaxed text-slate-600"><input type="checkbox" checked={yearConfirmed} onChange={event => setYearConfirmed(event.target.checked)} className="mt-0.5 accent-indigo-600" />我已确认无年份日期使用的参考年份，并核对12月到1月的跨年日期。</label>
            <label className={label}>已有课程资料（可选）<select aria-label="已有课程资料" value={profile.sourceCourseId} onChange={event => selectProfile(event.target.value)} className={field}><option value="">不带入／新增学员课程</option>{profiles.map(course => <option key={course.id} value={course.id}>{course.title} · {course.category || course.tag || '未分类'}类 · ¥{course.price ?? course.value}/小时{course.studentId ? ` · ${course.studentId}` : ''}</option>)}</select></label>
            <div className="grid grid-cols-2 gap-3"><label className={`${label} col-span-2`}>学员／课程名称<input aria-label="学员课程名称" value={profile.title} onChange={event => setProfile({ ...profile, title: event.target.value })} className={field} placeholder="仅检查空档可以先不填" /></label><label className={label}>课程类别<select aria-label="导入课程类别" value={profile.category} onChange={event => setProfile({ ...profile, category: event.target.value })} className={field}><option value="">添加前请选择</option>{['A', 'B', 'P'].map(tag => <option key={tag} value={tag}>{tag}类</option>)}</select></label><label className={label}>单价／小时<input aria-label="导入单价" type="number" min="0" step="0.01" value={profile.price} onChange={event => setProfile({ ...profile, price: event.target.value })} className={field} placeholder="添加前确认" /></label></div>
            <label className={label}>关联课时包<select aria-label="导入课时包" value={accountId} disabled={!tuitionReady} onChange={event => setAccountId(event.target.value)} className={field}><option value="">不关联课时包</option>{accounts.map(account => <option key={account.id} value={account.id}>{account.studentName} · {account.subject} · {account.category}类</option>)}</select></label>
            <p className="text-[11px] text-slate-400">检查空档不要求填写名称、单价或课时包；添加时会作为指定日期的临时课保存。</p>
          </fieldset>
        </div>

        {rows.length > 0 && <section className="space-y-3" aria-label="识别结果">
          <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-black text-slate-800 text-sm">③ 核对每堂课</h3><p className="text-xs text-slate-500 mt-1">{rows.length}堂识别结果 · {selected.length}堂已勾选{excluded.length > 0 && ` · ${excluded.length}堂未选入`}{checked && ` · 共${hours(selected.reduce((sum, row) => sum + (row.minutes || 0), 0))}课时`}</p></div><button type="button" disabled={!checked || locked} onClick={() => setRows(previous => previous.map(row => ({ ...row, selected: !row.imported && results.find(item => item.id === row.id)?.status === 'free' })))} className="px-3 py-2 rounded-xl text-xs font-bold border border-emerald-100 text-emerald-700 bg-emerald-50 disabled:opacity-40">只选可安排</button></div>
          <p className="text-xs leading-relaxed text-slate-500">全部课程都会保留显示；“只选可安排”只改变勾选，不隐藏冲突课程。未选入的课程不会保存，可调整时间后重新检查。</p>
          {!checked && <p className="text-xs p-3 rounded-xl bg-indigo-50 text-indigo-700">首次核对后，点击底部“仅检查空档”；之后删除或修改候选课程会自动更新结果。此步骤不会保存课程。</p>}
          {checked && <p className="text-xs text-indigo-700 bg-indigo-50 rounded-xl p-3">自动检查已开启：删除、勾选、修改时间或时区，以及已同步的课表变化都会自动更新结果，无需再次点击。冲突统一按北京时间判断。</p>}
          {checked && <div aria-live="polite" className="flex flex-wrap gap-2">{Object.entries(statuses).map(([key, value]) => <span key={key} className={`px-3 py-1.5 rounded-full border text-xs font-bold ${value.style}`}>{value.text} {results.filter(row => !row.imported && row.status === key).length}</span>)}</div>}
          {results.map((item, index) => <article key={item.id} className={`rounded-2xl border bg-white p-3 sm:p-4 space-y-3 ${checked ? statuses[item.status].style.split(' ').at(-1) : 'border-slate-200'}`}>
            <div className="flex flex-wrap items-center justify-between gap-2"><label className="flex items-center gap-2 text-sm font-black text-slate-700"><input type="checkbox" checked={item.selected !== false} disabled={locked || item.imported} onChange={event => updateRow(item.id, { selected: event.target.checked })} className="accent-indigo-600 w-4 h-4" />第{index + 1}堂{item.imported && <span className="text-emerald-600 text-xs">已添加</span>}</label><div className="flex flex-wrap items-center gap-2">{!item.imported && item.selected === false && <span className="text-[11px] font-bold rounded-full px-2.5 py-1 border border-amber-200 bg-amber-50 text-amber-800">未选入本次添加</span>}{checked && !item.imported && <span className={`text-xs font-bold rounded-full px-2.5 py-1 border ${statuses[item.status].style}`}>{statuses[item.status].text}</span>}<button type="button" aria-label={`移除第${index + 1}堂候选`} disabled={locked || item.imported} onClick={() => setRows(previous => previous.filter(row => row.id !== item.id))} className="text-slate-400 p-2 rounded-lg hover:text-red-500 hover:bg-red-50 disabled:opacity-30"><Trash2 size={15} /></button></div></div>
            <p className="text-[11px] text-slate-400 whitespace-pre-wrap break-words">原文：{item.source}</p>
            <fieldset aria-label={`第${index + 1}堂原文日期与时间`} disabled={locked || item.imported} className="min-w-0 space-y-2">
              <p className="text-[11px] font-bold text-slate-500">填写原文时区的日期与时间 · {zoneLabel(item.importedTime?.timeZone || timeZone) || '请先选择原文时区'}</p>
              {item.choices?.length > 1 && <label className={label}>选择原文中的一组时间<select aria-label={`第${index + 1}堂时间列`} defaultValue="" onChange={event => { const choice = item.choices[Number(event.target.value)]; if (choice) updateRow(item.id, choice); }} className={field}><option value="" disabled>原文有多组时间，请选择并核对时区</option>{item.choices.map((choice, at) => <option value={at} key={at}>{choice.startTime}—{choice.endTime}</option>)}</select></label>}
              <div className="grid sm:grid-cols-3 gap-3"><label className={label}>上课日期（原文时区）<input aria-label={`第${index + 1}堂日期`} type="date" value={item.date} onChange={event => updateRow(item.id, { date: event.target.value, yearMissing: false })} className={field} /></label><TimePicker label={`第${index + 1}堂开始时间`} value={item.startTime} onChange={value => updateRow(item.id, { startTime: value })} /><TimePicker label={`第${index + 1}堂结束时间`} value={item.endTime} onChange={value => updateRow(item.id, { endTime: value })} /></div>
              <label className="inline-flex items-center gap-2 text-xs text-slate-500"><input type="checkbox" checked={item.overnight} onChange={event => updateRow(item.id, { overnight: event.target.checked })} className="accent-indigo-600" />结束于原文时区的次日（跨日课程才勾选）</label>
              {item.warnings.length > 0 && <div className="p-3 rounded-xl bg-amber-50 text-amber-800 text-xs space-y-2">{item.warnings.map(warning => <p key={warning}>{warning}</p>)}<label className="flex items-center gap-2 font-bold"><input type="checkbox" checked={item.reviewed} onChange={event => updateRow(item.id, { reviewed: event.target.checked })} className="accent-amber-600" />已核对，按本行编辑结果使用</label></div>}
            </fieldset>
            <LessonTimeComparison item={item} timeZone={timeZone} index={index} />
            {checked && !item.imported && <><div className="space-y-1">{item.errors.map(message => <p key={message} className="text-xs text-amber-800 flex items-start gap-1.5"><AlertTriangle size={13} className="shrink-0 mt-0.5" />{message}</p>)}</div>{item.conflicts.map((hit, at) => <ConflictTimeNotice key={at} hit={hit} />)}</>}
          </article>)}
        </section>}
        {notices.length > 0 && <details className="text-xs text-slate-500 rounded-xl border border-slate-200 p-3"><summary className="cursor-pointer font-bold">未作为课程识别的内容（{notices.length}条）</summary><div className="mt-2 space-y-1">{notices.map((notice, index) => <p key={index} className="break-words">{notice}</p>)}</div></details>}
        {!ready && <p role="status" className="p-3 rounded-xl bg-amber-50 text-amber-800 text-xs">当前课表尚未联网确认。可以整理文字，但暂不能确认可安排或添加课程。</p>}
        {error && <p role="alert" className="p-3 rounded-xl bg-red-50 text-red-700 text-sm leading-relaxed">{error}</p>}
        {success && <p role="status" className="p-3 rounded-xl bg-emerald-50 text-emerald-700 text-sm font-bold">{success}</p>}
      </div>
      <footer className="shrink-0 bg-white border-t border-slate-200 p-3 sm:px-6 sm:py-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0"><p className="text-[11px] text-slate-400 flex items-center gap-1.5"><ShieldCheck size={15} />检查不保存；添加不覆盖已有课程。</p>{!busy && !retry && addDisabledReason && <p id="text-schedule-disabled-reason" aria-live="polite" className="text-xs text-indigo-700 mt-1 leading-relaxed">{addDisabledReason}</p>}</div>
        <div className="flex flex-wrap justify-end gap-2 w-full sm:w-auto"><button type="button" disabled={locked || !rows.length} onClick={check} className="flex-1 sm:flex-none px-4 py-2.5 rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-700 font-black text-sm disabled:opacity-40 flex items-center justify-center gap-1.5"><CheckCheck size={17} />仅检查空档</button><button type="button" disabled={busy || !retry && (!checked || !selectionReady || !profileReady || !ready || accountId && !tuitionReady)} onClick={submit} className="flex-1 sm:flex-none px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-sm disabled:opacity-35 flex items-center justify-center gap-1.5">{busy ? <LoaderCircle className="animate-spin" size={17} /> : <Check size={17} />}{busy ? '核验并保存中…' : retry ? '重试本次添加' : `确认添加${selected.length ? `（${selected.length}堂）` : ''}`}</button></div>
      </footer>
    </section>
  </div>;
}
