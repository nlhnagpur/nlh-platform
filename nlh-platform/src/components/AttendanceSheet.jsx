import React, { useState, useEffect } from 'react'
import { sb } from '../supabase'
import { fmtDate, showToast } from '../utils'
import { fetchAllRows, cycleDows, isFinishedLevelRecord } from '../utils/studentLifecycle'
import ModalHeader from './ModalHeader'
import { monthLayout } from '../utils/monthCycle'
import { monthStarts, renewalStartsFromInvoices } from '../utils/childMonths'

// Monthly attendance sheet, in two flavours:
//   mode="student"    one student: every course/class they were due to attend in
//                     the month, day by day, and which classes they attended.
//   mode="instructor" one CI: every class they actually took in the month
//                     (session.instructor_id, so substitute cover is counted
//                     for whoever covered), with the students in each batch.
// Cell codes: P present · A absent · N not marked (attendance never recorded)
// · H holiday · blank no class. S = sessions held, so S = P + A + N.

const DOW2 = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']
const TONE = {
  P: { color: '#166534', bg: '#dcfce7' },
  A: { color: '#991b1b', bg: '#fee2e2' },
  N: { color: '#1e40af', bg: '#dbeafe' },    // no class for the student
  NC: { color: '#1e40af', bg: '#dbeafe' },
  U: { color: '#92400e', bg: '#fef3c7' },    // class held, not marked
  H: { color: '#6b7280', bg: '#f3f4f6' },
}

function pad(n) { return String(n).padStart(2, '0') }
function thisMonth() { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) }
function shiftMonth(ym, by) {
  const [y, m] = ym.split('-').map(Number)
  const d = new Date(y, m - 1 + by, 1)
  return d.getFullYear() + '-' + pad(d.getMonth() + 1)
}
function monthBounds(ym) {
  const [y, m] = ym.split('-').map(Number)
  const days = new Date(y, m, 0).getDate()
  return { start: ym + '-01', end: ym + '-' + pad(days), days: days, y: y, m: m }
}
function monthLabel(ym) {
  const [y, m] = ym.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
}
function dowOf(iso) { return new Date(iso + 'T00:00:00').getDay() }
function dayNum(iso) { return Number(iso.slice(8, 10)) }
function courseLabel(sku) { return (sku && sku.courses && sku.courses.group_name ? sku.courses.group_name : 'Course') + (sku && sku.level_name ? ' — ' + sku.level_name : '') }

// Was this enrolment in the batch on that date? (assigned_at / removed_at bound it.)
function memberOn(bs, dateIso) {
  const from = bs.assigned_at ? String(bs.assigned_at).slice(0, 10) : '0000-00-00'
  const to = bs.removed_at ? String(bs.removed_at).slice(0, 10) : '9999-12-31'
  return dateIso >= from && dateIso <= to
}

// A Sunday class for a student whose class days don't include Sunday.
function offDay(dateIso, en, scheduleDays) {
  return dowOf(dateIso) === 0 && !cycleDows(en && en.cycle_days, scheduleDays).has(0)
}

// S sessions held for the student = P + A + U. N (no class for the student)
// and H (holiday) aren't classes, so they're outside S.
function tally(cells) {
  const t = { S: 0, P: 0, A: 0, N: 0, U: 0 }
  cells.forEach(function (c) {
    // A Sunday class is only counted for a student who has Sunday as a class
    // day (c.off otherwise) — it's still shown on the sheet.
    if (!c || c.code === 'H') return
    if (c.code === 'N') { t.N++; return }
    if (c.off) return
    t.S++
    t[c.code]++
  })
  return t
}

// { 'enrollment_id:YYYY-MM-DD': true } — days a student has no class.
async function fetchNoClass(enrolmentIds, start, end) {
  const set = new Set()
  if (!enrolmentIds || !enrolmentIds.length) return set
  const rows = await fetchAllRows(function (from, to) {
    return sb.from('student_no_class').select('id, enrollment_id, class_date')
      .in('enrollment_id', enrolmentIds).gte('class_date', start).lte('class_date', end).order('id').range(from, to)
  })
  rows.forEach(function (r) { set.add(r.enrollment_id + ':' + String(r.class_date).slice(0, 10)) })
  return set
}

// Attendance rows for a set of sessions, chunked (URL length) and paged (1000-row cap).
async function fetchAttendance(sessionIds, enrolmentIds) {
  const map = new Map()   // `${session_id}:${enrollment_id}` -> attended
  for (let i = 0; i < sessionIds.length; i += 80) {
    const chunk = sessionIds.slice(i, i + 80)
    const rows = await fetchAllRows(function (from, to) {
      let q = sb.from('session_attendance').select('id, session_id, enrollment_id, attended').in('session_id', chunk)
      if (enrolmentIds) q = q.in('enrollment_id', enrolmentIds)
      return q.order('id').range(from, to)
    })
    rows.forEach(function (r) { map.set(r.session_id + ':' + r.enrollment_id, !!r.attended) })
  }
  return map
}

async function loadStudentSheet(student, ym) {
  const b = monthBounds(ym)
  const enrs = student.enrollments || []
  const enrIds = enrs.map(function (e) { return e.id })
  if (!enrIds.length) return { rows: [], attended: [] }
  const { data: bsRows, error } = await sb.from('batch_students')
    .select('enrollment_id, batch_id, assigned_at, removed_at, batches(name, schedule_days)').in('enrollment_id', enrIds)
  if (error) throw error
  const batchIds = Array.from(new Set((bsRows || []).map(function (r) { return r.batch_id }).filter(Boolean)))
  // A renewal month can start before this calendar month, so the classes are read from the earliest month start.
  const histStart = enrs.filter(function (e) { return e.cycle_started_at }).reduce(function (m, e) {
    const a = String(e.enrolled_at || e.cycle_started_at).slice(0, 10)
    return a < m ? a : m
  }, b.start)
  const sessions = batchIds.length ? await fetchAllRows(function (from, to) {
    return sb.from('batch_sessions').select('id, batch_id, session_date, is_holiday, is_substitute, instructors(full_name)')
      .in('batch_id', batchIds).gte('session_date', histStart).lte('session_date', b.end).order('id').range(from, to)
  }) : []
  const att = await fetchAttendance(sessions.map(function (s) { return s.id }), enrIds)
  const noClass = await fetchNoClass(enrIds, histStart, b.end)
  const { data: invRows } = await sb.from('student_invoices').select('items').eq('student_id', student.id)

  const attended = []
  const shortD = function (iso) { return new Date(iso + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) }
  const dayOf = function (v) { return v ? String(v).slice(0, 10) : '' }
  const groupOf = function (en) { return (en.skus && en.skus.courses && en.skus.courses.group_name) || '' }

  // ── 1. each enrolment's own classes ──
  const built = {}
  enrs.forEach(function (en) {
    const cells = {}      // calendar-month cells, by day
    const held = {}       // every class day of the course so far (date -> counts as a class), for the renewal months
    const doneOn = dayOf(en.completed_at)     // a finished level takes no classes after the day it was completed
    ;(bsRows || []).filter(function (m) { return m.enrollment_id === en.id }).forEach(function (m) {
      sessions.filter(function (s) { return s.batch_id === m.batch_id && memberOn(m, s.session_date) && (!doneOn || s.session_date <= doneOn) }).forEach(function (s) {
        let code
        if (s.is_holiday) code = 'H'
        else if (noClass.has(en.id + ':' + s.session_date)) code = 'N'
        else { const a = att.get(s.id + ':' + en.id); code = a === true ? 'P' : a === false ? 'A' : 'U' }
        const off = offDay(s.session_date, en, m.batches && m.batches.schedule_days)
        if (code === 'P' && !off) held[s.session_date] = true     // the month is counted by attended sessions
        if (s.session_date < b.start || s.session_date > b.end) return
        const day = dayNum(s.session_date)
        if (!cells[day] || cells[day].code === 'H') {
          cells[day] = { code: code, date: s.session_date, off: off, batch: m.batches && m.batches.name, ci: s.instructors && s.instructors.full_name, sub: !!s.is_substitute }
        }
      })
    })
    // A no-class day shows even when no class was held that day.
    ;(bsRows || []).filter(function (m) { return m.enrollment_id === en.id }).forEach(function (m) {
      noClass.forEach(function (key) {
        if (!key.startsWith(en.id + ':')) return
        const date = key.slice(en.id.length + 1)
        if (date < b.start || date > b.end || !memberOn(m, date) || (doneOn && date > doneOn)) return
        const day = dayNum(date)
        if (!cells[day] || cells[day].code === 'U' || cells[day].code === 'A' || cells[day].code === 'P') {
          cells[day] = { code: 'N', date: date, off: false, batch: m.batches && m.batches.name }
        }
      })
    })
    built[en.id] = { en: en, cells: cells, held: held }
  })

  // ── 2. a level finished in place: its classes go to its own line, the rest to the level that is running ──
  // When a child is moved up a level the attendance stays on the running enrolment and the finished level is a record with
  // no classes of its own. Classes up to that level's completion date belong to it; later months show only the running level.
  enrs.filter(function (en) { return !en.completed_at && en.status !== 'dropped' }).forEach(function (live) {
    const records = enrs.filter(function (rec) {
      return rec.id !== live.id && groupOf(rec) === groupOf(live) && isFinishedLevelRecord(rec) && !Object.keys(built[rec.id].cells).length
    }).sort(function (x, y) { return dayOf(x.completed_at).localeCompare(dayOf(y.completed_at)) })
    records.forEach(function (rec) {
      const cut = dayOf(rec.completed_at)
      Object.keys(built[live.id].cells).forEach(function (day) {
        const c = built[live.id].cells[day]
        if (c.date <= cut) { built[rec.id].cells[day] = c; delete built[live.id].cells[day] }
      })
    })
  })

  // ── 3. the lines ──
  const rows = []
  enrs.forEach(function (en) {
    const cells = built[en.id].cells
    const held = built[en.id].held
    Object.values(cells).filter(function (c) { return c.code === 'P' }).forEach(function (c) {
      attended.push({ date: c.date, course: courseLabel(en.skus), batch: c.batch, ci: c.ci, sub: c.sub })
    })
    if (!Object.keys(cells).length) return

    // A monthly course is shown one line per renewal month (22 classes counted; extras up to the renewal date are free),
    // so a new month is easy to tell from the one before it.
    if (en.cycle_started_at && !en.completed_at) {
      const anchor = dayOf(en.cycle_started_at)
      const first = dayOf(en.enrolled_at || en.cycle_started_at)
      const segs = monthLayout(Object.keys(held).sort(), first < anchor ? first : anchor, monthStarts(en, renewalStartsFromInvoices(invRows, en.id)))
      segs.forEach(function (seg) {
        const end = seg.end || '9999-12-31'
        const segCells = {}
        Object.values(cells).forEach(function (c) {
          if (c.date >= seg.start && c.date < end) segCells[dayNum(c.date)] = Object.assign({}, c, { free: !!(seg.completedOn && c.date > seg.completedOn) })
        })
        const list = Object.values(segCells)
        if (!list.length) return
        const nFree = list.filter(function (c) { return c.free }).length
        const span = shortD(seg.start) + (seg.completedOn ? ' – 22nd present ' + shortD(seg.completedOn) : seg.open ? ' – running, ' + seg.counted.length + ' of 22 present' : ' – cut off')
        rows.push({ id: en.id + ':' + seg.start, label: courseLabel(en.skus) + ' · month from ' + span + (nFree ? ' · +' + nFree + ' free' : ''), cells: segCells, totals: tally(list.filter(function (c) { return !c.free })), monthStart: seg.start })
      })
      return
    }
    rows.push({ id: en.id, label: courseLabel(en.skus) + (en.completed_at ? ' · completed ' + shortD(dayOf(en.completed_at)) : ''), cells: cells, totals: tally(Object.values(cells)) })
  })
  attended.sort(function (a, c) { return a.date < c.date ? -1 : 1 })
  return { rows: rows, attended: attended }
}

async function loadInstructorSheet(instructor, ym) {
  const b = monthBounds(ym)
  const sessions = await fetchAllRows(function (from, to) {
    return sb.from('batch_sessions')
      .select('id, batch_id, session_date, is_holiday, is_substitute, batches(name, schedule_days, skus(level_name, courses(group_name)))')
      .eq('instructor_id', instructor.id).eq('is_holiday', false)
      .gte('session_date', b.start).lte('session_date', b.end).order('session_date').order('id').range(from, to)
  })
  if (!sessions.length) return { batches: [], sessionsTaught: 0, substitutes: 0, studentsTaught: 0 }
  const batchIds = Array.from(new Set(sessions.map(function (s) { return s.batch_id })))
  const { data: bsRows, error } = await sb.from('batch_students')
    .select('enrollment_id, batch_id, assigned_at, removed_at, enrollments(id, student_id, cycle_days, students(full_name), skus(level_name, courses(group_name)))')
    .in('batch_id', batchIds)
  if (error) throw error
  const att = await fetchAttendance(sessions.map(function (s) { return s.id }), null)
  const noClass = await fetchNoClass((bsRows || []).map(function (r) { return r.enrollment_id }), b.start, b.end)

  const taught = new Set()
  const batches = batchIds.map(function (bid) {
    const bsess = sessions.filter(function (s) { return s.batch_id === bid })
    const members = {}   // enrollment_id -> { en, memberships[] }
    ;(bsRows || []).filter(function (r) { return r.batch_id === bid }).forEach(function (r) {
      if (!r.enrollments) return
      ;(members[r.enrollment_id] = members[r.enrollment_id] || { en: r.enrollments, ms: [] }).ms.push(r)
    })
    const students = Object.values(members).map(function (m) {
      const cells = {}
      bsess.forEach(function (s) {
        if (!m.ms.some(function (x) { return memberOn(x, s.session_date) })) return
        const a = att.get(s.id + ':' + m.en.id)
        const none = noClass.has(m.en.id + ':' + s.session_date)
        cells[s.id] = { code: none ? 'N' : a === true ? 'P' : a === false ? 'A' : 'U', date: s.session_date, off: offDay(s.session_date, m.en, s.batches && s.batches.schedule_days) }
      })
      const totals = tally(Object.values(cells))
      // "Taught" = present at least once, Sunday classes included — the CI did teach them.
      if (Object.values(cells).some(function (c) { return c.code === 'P' })) taught.add(m.en.student_id)
      return { id: m.en.id, name: (m.en.students && m.en.students.full_name) || 'Student', course: courseLabel(m.en.skus), cells: cells, totals: totals }
    }).filter(function (s) { return Object.keys(s.cells).length > 0 })
      .sort(function (a, c) { return a.name.localeCompare(c.name) })
    const first = bsess[0]
    return {
      id: bid, name: (first.batches && first.batches.name) || 'Batch',
      course: first.batches ? courseLabel(first.batches.skus) : '',
      sessions: bsess, students: students,
    }
  })
  return {
    batches: batches, sessionsTaught: sessions.length,
    substitutes: sessions.filter(function (s) { return s.is_substitute }).length,
    studentsTaught: taught.size,
  }
}

function Cell({ c }) {
  if (!c) return <td style={{ width: 24, minWidth: 24, border: '1px solid #e5e7eb' }}></td>
  const t = TONE[c.code]
  const tip = c.code === 'H' ? 'Holiday' : { P: 'Present', A: 'Absent', N: 'No class for the student', U: 'Not marked' }[c.code]
  const isSun = !!c.off
  const free = !!c.free
  return (
    <td title={tip + (c.date ? ' · ' + fmtDate(c.date) : '') + (c.ci ? ' · ' + c.ci + (c.sub ? ' (substitute)' : '') : '') + (isSun && c.code !== 'H' ? ' · Sunday is not a class day for this student — not counted in S/P/A/N' : '')}
      style={{ width: 24, minWidth: 24, textAlign: 'center', font: '700 11px var(--mono)', color: t.color, background: t.bg, border: '1px solid #e5e7eb', opacity: isSun && c.code !== 'H' ? 0.45 : (free ? 0.6 : 1), outline: free ? '1px dashed #6b7280' : undefined, outlineOffset: -2 }}>
      {c.code === 'U' ? '' : c.code}
    </td>
  )
}

function TotalsCells({ t }) {
  const base = { textAlign: 'center', font: '700 11px var(--mono)', border: '1px solid #e5e7eb', minWidth: 30, padding: '4px 4px' }
  return (
    <>
      <td style={Object.assign({}, base, { background: '#f9fafb' })}>{t.S}</td>
      <td style={Object.assign({}, base, { color: TONE.P.color })}>{t.P}</td>
      <td style={Object.assign({}, base, { color: TONE.A.color })}>{t.A}</td>
      <td style={Object.assign({}, base, { color: t.N > 0 ? TONE.NC.color : '#9ca3af', background: t.N > 0 ? TONE.NC.bg : undefined })}>{t.N}</td>
      <td style={Object.assign({}, base, { color: t.U > 0 ? TONE.U.color : '#9ca3af', background: t.U > 0 ? TONE.U.bg : undefined })}>{t.U}</td>
    </>
  )
}

function TotalsHead() {
  const th = { textAlign: 'center', font: '700 10px var(--mono)', border: '1px solid #e5e7eb', padding: '4px 4px', background: '#f3f4f6' }
  return (
    <>
      <th style={th} title="Sessions held">S</th>
      <th style={Object.assign({}, th, { color: TONE.P.color })} title="Present">P</th>
      <th style={Object.assign({}, th, { color: TONE.A.color })} title="Absent">A</th>
      <th style={Object.assign({}, th, { color: TONE.NC.color })} title="No class for the student">N</th>
      <th style={Object.assign({}, th, { color: TONE.U.color })} title="Class held but attendance not marked">?</th>
    </>
  )
}

function csvEscape(v) {
  if (v == null || v === '') return ''
  const s = String(v)
  return (s.includes(',') || s.includes('"') || s.includes('\n')) ? '"' + s.replace(/"/g, '""') + '"' : s
}

export default function AttendanceSheet({ mode, student, instructor, onClose }) {
  const [ym, setYm] = useState(thisMonth())
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState(null)
  const b = monthBounds(ym)
  const isStudent = mode === 'student'
  const subjectName = isStudent ? student.full_name : instructor.full_name

  useEffect(function () {
    let cancelled = false
    setLoading(true)
    const run = isStudent ? loadStudentSheet(student, ym) : loadInstructorSheet(instructor, ym)
    run.then(function (res) { if (!cancelled) { setData(res); setLoading(false) } })
      .catch(function (err) { if (!cancelled) { setLoading(false); showToast('Could not load attendance: ' + err.message, 'err') } })
    return function () { cancelled = true }
  }, [ym])   // eslint-disable-line react-hooks/exhaustive-deps

  const dayCols = []
  for (let d = 1; d <= b.days; d++) dayCols.push(d)

  function exportCSV() {
    if (!data) return
    const out = []
    out.push(['New Learning Horizons — Monthly Attendance Sheet'])
    out.push([(isStudent ? 'Student: ' : 'CI: ') + subjectName, 'Month: ' + monthLabel(ym)])
    out.push(['P present · A absent · N no class for the student · H holiday · ? class held, not marked · S sessions held'])
    out.push([])
    if (isStudent) {
      out.push(['Course'].concat(dayCols.map(String), ['S', 'P', 'A', 'N', '?']))
      data.rows.forEach(function (r) {
        out.push([r.label].concat(dayCols.map(function (d) { return r.cells[d] ? (r.cells[d].code === 'U' ? '?' : r.cells[d].code) : '' }), [r.totals.S, r.totals.P, r.totals.A, r.totals.N, r.totals.U]))
      })
      out.push([])
      out.push(['Classes attended'])
      out.push(['Date', 'Course', 'Batch', 'Taken by'])
      data.attended.forEach(function (a) { out.push([a.date, a.course, a.batch || '', (a.ci || '') + (a.sub ? ' (substitute)' : '')]) })
    } else {
      out.push(['Classes taught: ' + data.sessionsTaught, 'As substitute: ' + data.substitutes, 'Students taught: ' + data.studentsTaught])
      data.batches.forEach(function (bt) {
        out.push([])
        out.push([bt.name + ' — ' + bt.course])
        out.push(['Student', 'Course'].concat(bt.sessions.map(function (s) { return s.session_date }), ['S', 'P', 'A', 'N', '?']))
        bt.students.forEach(function (st) {
          out.push([st.name, st.course].concat(bt.sessions.map(function (s) { return st.cells[s.id] ? (st.cells[s.id].code === 'U' ? '?' : st.cells[s.id].code) : '' }), [st.totals.S, st.totals.P, st.totals.A, st.totals.N, st.totals.U]))
        })
      })
    }
    const csv = out.map(function (r) { return r.map(csvEscape).join(',') }).join('\n')
    const blob = new Blob([String.fromCharCode(0xFEFF) + csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'attendance-' + (isStudent ? 'student' : 'ci') + '-' + subjectName.replace(/[^a-z0-9]+/gi, '-').toLowerCase() + '-' + ym + '.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

  function printSheet() {
    const node = document.getElementById('att-sheet')
    if (!node) return
    const win = window.open('', '_blank', 'width=1100,height=800')
    win.document.write('<!DOCTYPE html><html><head><meta charset="utf-8"><title>Attendance — ' + subjectName + ' — ' + monthLabel(ym) + '</title>'
      + '<style>*{box-sizing:border-box}body{font-family:"DM Sans",system-ui,sans-serif;padding:18px;color:#111;-webkit-print-color-adjust:exact;print-color-adjust:exact}'
      + 'table{border-collapse:collapse;margin-bottom:14px}th,td{border:1px solid #d1d5db;padding:3px 5px;font-size:11px}'
      + 'h2{font-size:15px;margin:0 0 2px}.np{margin-bottom:12px}@page{size:A4 landscape;margin:10mm}@media print{.np{display:none}}</style></head><body>'
      + '<div class="np"><button onclick="window.print()" style="background:#534AB7;color:#fff;border:none;padding:8px 16px;border-radius:6px;cursor:pointer;font:600 13px sans-serif">Print / Save PDF</button></div>'
      + '<h2>New Learning Horizons — Monthly Attendance Sheet</h2>'
      + '<div style="margin-bottom:10px;font-size:12px">' + (isStudent ? 'Student: ' : 'CI: ') + '<b>' + subjectName + '</b> · ' + monthLabel(ym) + '</div>'
      + node.innerHTML + '</body></html>')
    win.document.close()
  }

  const thDay = function (d) {
    const w = dowOf(b.y + '-' + pad(b.m) + '-' + pad(d))
    return (
      <th key={d} style={{ width: 24, minWidth: 24, textAlign: 'center', font: '600 9px var(--mono)', border: '1px solid #e5e7eb', padding: '2px 0', background: w === 0 || w === 6 ? '#eef2ff' : '#f3f4f6' }}>
        <div>{d}</div><div style={{ color: '#6b7280' }}>{DOW2[w]}</div>
      </th>
    )
  }

  return (
    <div className="modal-bg" onClick={function (e) { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal" style={{ maxWidth: 1560, width: '98vw', display: 'flex', flexDirection: 'column', maxHeight: '94vh' }}>
        <ModalHeader flush title={'Attendance sheet — ' + subjectName} subtitle={isStudent ? 'Which classes this student was due to attend, and attended' : 'Which classes this CI took, and which students were taught'} onClose={onClose} />
        <div style={{ padding: '4px 20px 12px', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn-s" onClick={function () { setYm(shiftMonth(ym, -1)) }}>‹</button>
          <input type="month" value={ym} onChange={function (e) { if (e.target.value) setYm(e.target.value) }} style={{ fontSize: 13 }} />
          <button className="btn-s" onClick={function () { setYm(shiftMonth(ym, 1)) }}>›</button>
          <span style={{ font: '600 13px var(--font)', color: 'var(--text2)', marginLeft: 4 }}>{monthLabel(ym)}</span>
          <span style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
            <button className="btn-s" onClick={exportCSV} disabled={!data || loading}>⬇ CSV</button>
            <button className="btn-s" onClick={printSheet} disabled={!data || loading}>🖨 Print / PDF</button>
          </span>
        </div>
        <div style={{ padding: '0 20px 6px', font: '500 11px var(--font)', color: 'var(--text3)' }}>
          <b style={{ color: TONE.P.color }}>P</b> present · <b style={{ color: TONE.A.color }}>A</b> absent · <b style={{ color: TONE.NC.color }}>N</b> no class for the student that day · <b>H</b> holiday · <span style={{ background: TONE.U.bg, padding: '0 6px', borderRadius: 3 }}>&nbsp;</span> / <b style={{ color: TONE.U.color }}>?</b> class held, attendance not marked · blank no class scheduled · <b>S</b> sessions held (S = P + A + ?). Sunday classes are shown faded and not counted in S / P / A / N, unless Sunday is one of the student's class days. Monthly courses show one line per renewal month — a month is 22 sessions ATTENDED, so absences extend it; a dashed cell is after the 22nd present session and before the renewal date.
        </div>
        <div style={{ padding: '8px 20px 18px', overflow: 'auto', flex: 1 }}>
          {loading && <div className="loading"><span className="spinner" />Loading attendance…</div>}
          {!loading && data && (
            <div id="att-sheet">
              {isStudent && (
                data.rows.length === 0
                  ? <div className="empty">No classes scheduled for this student in {monthLabel(ym)}.</div>
                  : (
                    <>
                      <table style={{ borderCollapse: 'collapse' }}>
                        <thead>
                          <tr>
                            <th style={{ textAlign: 'left', font: '700 10px var(--mono)', border: '1px solid #e5e7eb', padding: '4px 8px', background: '#f3f4f6', minWidth: 230, maxWidth: 300, position: 'sticky', left: 0, zIndex: 2 }}>COURSE</th>
                            {dayCols.map(thDay)}
                            <TotalsHead />
                          </tr>
                        </thead>
                        <tbody>
                          {data.rows.map(function (r) {
                            return (
                              <tr key={r.id}>
                                <td style={{ font: '600 12px var(--font)', border: '1px solid #e5e7eb', padding: '4px 8px', whiteSpace: 'normal', minWidth: 230, maxWidth: 300, background: '#fff', position: 'sticky', left: 0, zIndex: 1 }}>{r.label}</td>
                                {dayCols.map(function (d) { return <Cell key={d} c={r.cells[d]} /> })}
                                <TotalsCells t={r.totals} />
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                      <div style={{ font: '700 11px var(--mono)', color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.05em', margin: '14px 0 6px' }}>
                        Classes attended in {monthLabel(ym)} ({data.attended.length})
                      </div>
                      {data.attended.length === 0
                        ? <div className="hint">No classes marked present this month.</div>
                        : (
                          <table style={{ borderCollapse: 'collapse', fontSize: 12 }}>
                            <thead><tr>{['Date', 'Course', 'Batch', 'Taken by'].map(function (h) {
                              return <th key={h} style={{ textAlign: 'left', font: '700 10px var(--mono)', border: '1px solid #e5e7eb', padding: '4px 10px', background: '#f3f4f6' }}>{h.toUpperCase()}</th>
                            })}</tr></thead>
                            <tbody>
                              {data.attended.map(function (a, i) {
                                return (
                                  <tr key={i}>
                                    <td style={{ border: '1px solid #e5e7eb', padding: '3px 10px', whiteSpace: 'nowrap' }}>{fmtDate(a.date)} · {DOW2[dowOf(a.date)]}</td>
                                    <td style={{ border: '1px solid #e5e7eb', padding: '3px 10px' }}>{a.course}</td>
                                    <td style={{ border: '1px solid #e5e7eb', padding: '3px 10px' }}>{a.batch || '—'}</td>
                                    <td style={{ border: '1px solid #e5e7eb', padding: '3px 10px' }}>{a.ci || '—'}{a.sub ? ' (substitute)' : ''}</td>
                                  </tr>
                                )
                              })}
                            </tbody>
                          </table>
                        )}
                    </>
                  )
              )}

              {!isStudent && (
                data.batches.length === 0
                  ? <div className="empty">{subjectName} took no classes in {monthLabel(ym)}.</div>
                  : (
                    <>
                      <div style={{ font: '600 13px var(--font)', marginBottom: 12 }}>
                        {data.sessionsTaught} class{data.sessionsTaught === 1 ? '' : 'es'} taught
                        {data.substitutes > 0 ? ' (' + data.substitutes + ' as substitute)' : ''}
                        {' · '}{data.studentsTaught} student{data.studentsTaught === 1 ? '' : 's'} taught
                      </div>
                      {data.batches.map(function (bt) {
                        return (
                          <div key={bt.id} style={{ marginBottom: 18 }}>
                            <div style={{ font: '700 12px var(--font)', marginBottom: 6 }}>
                              {bt.name} <span style={{ color: 'var(--text3)', fontWeight: 500 }}>· {bt.course} · {bt.sessions.length} class{bt.sessions.length === 1 ? '' : 'es'} taught</span>
                            </div>
                            <table style={{ borderCollapse: 'collapse' }}>
                              <thead>
                                <tr>
                                  <th style={{ textAlign: 'left', font: '700 10px var(--mono)', border: '1px solid #e5e7eb', padding: '4px 8px', background: '#f3f4f6', minWidth: 170 }}>STUDENT</th>
                                  {bt.sessions.map(function (s) {
                                    return (
                                      <th key={s.id} title={fmtDate(s.session_date) + (s.is_substitute ? ' · substitute' : '')}
                                        style={{ width: 24, minWidth: 24, textAlign: 'center', font: '600 9px var(--mono)', border: '1px solid #e5e7eb', padding: '2px 0', background: s.is_substitute ? '#fef9c3' : '#f3f4f6' }}>
                                        <div>{dayNum(s.session_date)}</div><div style={{ color: '#6b7280' }}>{DOW2[dowOf(s.session_date)]}</div>
                                      </th>
                                    )
                                  })}
                                  <TotalsHead />
                                </tr>
                              </thead>
                              <tbody>
                                {bt.students.map(function (st) {
                                  return (
                                    <tr key={st.id}>
                                      <td style={{ font: '600 12px var(--font)', border: '1px solid #e5e7eb', padding: '4px 8px', whiteSpace: 'nowrap' }}>{st.name}</td>
                                      {bt.sessions.map(function (s) { return <Cell key={s.id} c={st.cells[s.id]} /> })}
                                      <TotalsCells t={st.totals} />
                                    </tr>
                                  )
                                })}
                              </tbody>
                            </table>
                          </div>
                        )
                      })}
                    </>
                  )
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
