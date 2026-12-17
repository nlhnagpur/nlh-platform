import test from 'node:test'
import assert from 'node:assert/strict'
import { monthBlocks, monthPayItems, monthProgress, monthLayout, addMonth, MONTH_SESSIONS } from '../src/utils/monthCycle.js'

const days = function (m, list) { return list.map(function (d) { return '2026-' + m + '-' + String(d).padStart(2, '0') }) }
// Sabahat's Mon–Fri 5–6 batch: every class held since 2 Sep (14 Sep was taken by a substitute)
const all = days('09', [2,3,4,7,8,9,10,11,14,15,16,17,18,19,21,22,23,24,25,28,29,30])
  .concat(days('10', [1,5,6,7,8,12,13,14,15,16,19,20,21,22,23,26,27,28,29,30,31]), days('11', [2, 3, 4]))
const ci = all.filter(function (d) { return d !== '2026-09-14' })

test('a month is 22 classes', () => { assert.equal(MONTH_SESSIONS, 22) })

test('22 classes before the renewal date: extras are free and the next month starts on the renewal date', () => {
  // renewed 9 Oct, Mon–Sat classes: the window runs to 9 Nov; the 22nd class falls before it
  const dates = []
  for (let d = new Date(2026, 9, 9); d < new Date(2026, 10, 20); d.setDate(d.getDate() + 1)) {
    if (d.getDay() === 0) continue
    dates.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'))
  }
  const r = monthBlocks(dates, '2026-10-09')
  assert.equal(r.blocks[0].end, '2026-11-09')
  assert.equal(r.blocks[0].spill, false)
  assert.equal(r.blocks[0].completedOn < '2026-11-09', true)
  assert.equal(r.blocks[0].free.length > 0, true)           // classes after the 22nd and before 9 Nov are free
  assert.equal(r.open.start, '2026-11-09')                 // the next month starts on the renewal date
})

test('22nd class on or after the renewal date: counted on that day, the next class is the 1st of the next month', () => {
  // a Mon–Fri child renewed 9 Oct with 4 holidays: only 18 classes by 8 Nov
  const dates = []
  for (let d = new Date(2026, 9, 9); d < new Date(2026, 10, 25); d.setDate(d.getDate() + 1)) {
    if (d.getDay() === 0 || d.getDay() === 6) continue
    dates.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'))
  }
  const fewer = dates.filter(function (x, i) { return !(i >= 3 && i <= 6) })     // four holidays
  const r = monthBlocks(fewer, '2026-10-09')
  assert.equal(r.blocks[0].spill, true)
  assert.equal(r.blocks[0].completedOn >= '2026-11-09', true)
  const next = new Date(r.blocks[0].completedOn + 'T00:00:00'); next.setDate(next.getDate() + 1)
  assert.equal(r.blocks[1] ? r.blocks[1].start : r.nextAnchor, next.getFullYear() + '-' + String(next.getMonth() + 1).padStart(2, '0') + '-' + String(next.getDate()).padStart(2, '0'))
})

test('addMonth: same date next month, month-end clamps', () => {
  assert.equal(addMonth('2026-10-09'), '2026-11-09')
  assert.equal(addMonth('2026-01-31'), '2026-02-28')
})

test('CI pay: a child month is paid once, in full, in the month its 22nd class is reached — carried days included', () => {
  const sep = monthPayItems({ all, ci, anchor: '2026-09-02', month: '2026-09' })
  assert.equal(sep.items.length, 1)
  assert.equal(sep.items[0].count, 21)              // the 14 Sep class was a substitute's; the 22nd class is 30 Sep
  assert.equal(sep.items[0].total, 22)
  const oct = monthPayItems({ all, ci, anchor: '2026-09-02', month: '2026-10' })
  assert.equal(oct.items.length, 0)                 // the month that began 2 Oct finishes on 3 Nov: nothing is due in October
  assert.equal(oct.open.ciCount > 0, true)          // ...it is "not due yet"
  const nov = monthPayItems({ all, ci, anchor: '2026-09-02', month: '2026-11' })
  assert.equal(nov.items.length, 1)
  assert.equal(nov.items[0].count, 22)              // the whole month, in one payment
  assert.equal(nov.items[0].carried > 0, true)      // including the October days carried forward
  assert.equal(nov.items[0].complete, true)
})

test('CI pay: a 2-hour class counts double', () => {
  const hours = {}
  ci.forEach(function (d) { hours[d] = 2 })
  const sep = monthPayItems({ all, ci, hours, anchor: '2026-09-02', month: '2026-09' })
  assert.equal(sep.items[0].weighted, 42)           // 21 classes × 2 hours
})

test('CI pay: classes after the 22nd (free) are never paid', () => {
  const dates = []
  for (let d = new Date(2026, 9, 1); d < new Date(2026, 10, 1); d.setDate(d.getDate() + 1)) {
    if (d.getDay() === 0) continue
    dates.push('2026-10-' + String(d.getDate()).padStart(2, '0'))
  }
  const r = monthPayItems({ all: dates, ci: dates, anchor: '2026-10-01', month: '2026-10' })
  assert.equal(r.items.reduce(function (t, i) { return t + i.count }, 0), 22)    // 26 classes held, 22 paid
})

test('CI pay: a CI who stops mid-month is paid their share once, when the month completes', () => {
  const ciStops = ci.filter(function (d) { return d <= '2026-10-15' })
  const oct = monthPayItems({ all, ci: ciStops, anchor: '2026-09-02', month: '2026-10', stillTeaching: false })
  assert.equal(oct.items.length, 0)               // the child's month completes on 3 Nov
  const nov = monthPayItems({ all, ci: ciStops, anchor: '2026-09-02', month: '2026-11', stillTeaching: false })
  assert.equal(nov.items.length, 1)
  assert.equal(nov.items[0].to, '2026-10-15')     // only the classes they took
  // a month that will never complete (the child leaves too) is paid pro-rata in the month of the CI's last class
  const left = monthPayItems({ all: ciStops, ci: ciStops, anchor: '2026-09-02', month: '2026-10', stillTeaching: false })
  assert.equal(left.items[left.items.length - 1].to, '2026-10-15')       // the running month is closed at their last class
})

test('student month progress', () => {
  const p = monthProgress(all.filter(function (d) { return d <= '2026-10-16' }), '2026-09-02')
  assert.equal(p.lastCompleted.completedOn, '2026-09-30')
  assert.equal(p.done, 9); assert.equal(p.left, 13); assert.equal(p.openStart, '2026-10-02')   // 1 Oct is free: the 22nd class (30 Sep) came before the renewal date 2 Oct
})

test('month layout: one segment per month, free classes after the 22nd, the running month marked open', () => {
  const dates = []
  for (let d = new Date(2026, 9, 9); d < new Date(2026, 10, 20); d.setDate(d.getDate() + 1)) {
    if (d.getDay() === 0) continue
    dates.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'))
  }
  const L = monthLayout(dates, '2026-10-09', '2026-10-09')
  assert.equal(L.length, 2)
  assert.equal(L[0].counted.length, 22)
  assert.equal(L[0].free.length > 0, true)
  assert.equal(L[0].end, '2026-11-09')
  assert.equal(L[1].start, '2026-11-09'); assert.equal(L[1].open, true)
  // a renewal entered on another date cuts the earlier month off there
  const cut = monthLayout(dates, '2026-10-09', '2026-10-20')
  assert.equal(cut[0].end, '2026-10-20'); assert.equal(cut[0].open, false)
  assert.equal(cut[1].start, '2026-10-20')
})

test('payroll: a renewed child\'s first month is still paid (anchor = course start, cut at the stored renewal)', async function () {
  const { monthPayItems } = await import('../src/utils/monthCycle.js')
  // Mariya: classes 20 Oct–30 Nov (Mon–Fri, 25 Oct and the weekends off), present at all; renewed on 25 Nov
  const days = []
  for (let d = new Date(2026, 9, 20); d <= new Date(2026, 10, 30); d.setDate(d.getDate() + 1)) {
    const w = d.getDay(); if (w === 0 || w === 6) continue
    days.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'))
  }
  const cutDay = days[22]                                               // the day after the child's 22nd class: the renewal
  const run = function (month, anchor, cutAt) { return monthPayItems({ all: days, ci: days, anchor: anchor, cutAt: cutAt, month: month }) }
  const stale = run('2026-10', cutDay, '')                            // how it was: anchored at the renewal, the first month vanished
  assert.equal(stale.items.length, 0)
  const octCount = days.filter(function (d) { return d.startsWith('2026-10') }).length
  const oct = run('2026-10', '2026-10-19', cutDay)
  assert.equal(oct.items.length, 0)                                   // 22nd class is in November: nothing due in October
  const nov = run('2026-11', '2026-10-19', cutDay)
  assert.equal(nov.items.length, 1)
  assert.equal(nov.items[0].count, 22)                                // the first month, in full
  assert.equal(nov.items[0].carried, octCount)                        // with October's days carried forward
  const after = days.filter(function (d) { return d >= cutDay && d.startsWith('2026-11') }).length
  assert.equal(nov.open.ciCount, after)                               // the month started by the renewal is not due yet
})

test('November 2026 regression: Parth 13/22, Ayesha 14/22, Mariya 22/22 (renewal start dates drive the months)', () => {
  const pr = ['2026-09-07','2026-09-08','2026-09-09','2026-09-10','2026-09-12','2026-09-14','2026-09-15','2026-09-16','2026-09-17','2026-09-18','2026-09-19','2026-09-21','2026-09-22','2026-09-23','2026-09-24','2026-09-25','2026-09-26','2026-09-28','2026-09-29','2026-09-30','2026-10-01','2026-10-03','2026-10-05','2026-10-06','2026-10-07','2026-10-08','2026-10-09','2026-10-10','2026-10-12','2026-10-14','2026-10-15','2026-10-16','2026-10-17','2026-10-18','2026-10-19','2026-10-21','2026-10-22','2026-10-23','2026-10-24','2026-10-28','2026-10-29','2026-10-30','2026-10-31','2026-11-02','2026-11-06','2026-11-10','2026-11-16','2026-11-17','2026-11-18','2026-11-19','2026-11-20']
  const pc = pr.filter(function (d) { return d >= '2026-10-21' })
  const p = monthPayItems({ all: pr, ci: pc, anchor: '2026-09-07', cuts: ['2026-10-09', '2026-11-18'], month: '2026-11', stillTeaching: true })
  assert.equal(p.items.length, 1); assert.equal(p.items[0].count, 13); assert.equal(p.items[0].completedOn, '2026-11-17')
  assert.equal(p.open.ciCount, 3)
  const h = ['2026-10-20','2026-10-21','2026-10-22','2026-10-24','2026-10-26','2026-10-27','2026-10-28','2026-10-29','2026-10-30','2026-10-31','2026-11-02','2026-11-03','2026-11-04','2026-11-06','2026-11-13','2026-11-14','2026-11-16','2026-11-17','2026-11-18','2026-11-19','2026-11-20','2026-11-21','2026-11-23','2026-11-24']
  const m = monthPayItems({ all: h, ci: h, anchor: '2026-10-19', cuts: ['2026-11-25'], month: '2026-11', stillTeaching: true })
  assert.equal(m.items.length, 1); assert.equal(m.items[0].count, 22)
})

test('sessions after the 22nd and before the renewal carry into the next month (Mariya/Hammad)', () => {
  const h = ['2026-10-20','2026-10-21','2026-10-22','2026-10-24','2026-10-26','2026-10-27','2026-10-28','2026-10-29','2026-10-30','2026-10-31','2026-11-02','2026-11-03','2026-11-04','2026-11-06','2026-11-13','2026-11-14','2026-11-16','2026-11-17','2026-11-18','2026-11-19','2026-11-20','2026-11-21','2026-11-23','2026-11-24','2026-11-25','2026-11-26','2026-11-28','2026-11-30']
  const run = function (month) { return monthPayItems({ all: h, ci: h, anchor: '2026-10-19', cuts: ['2026-11-25'], month: month, stillTeaching: true }) }
  const nov = run('2026-11')
  assert.equal(nov.items.length, 1); assert.equal(nov.items[0].count, 22)       // paid in full, nothing extra
  assert.equal(nov.open.ciCount, 6)                                              // 23, 24 Nov carried + 25 to 30 Nov: not due yet, all in the next month
})

test('pay window: a block is paid in the run whose window holds its 22nd class; "paid up to" moves the next start', () => {
  // 30 weekday classes from 2 Nov: the 22nd falls on 1 Dec
  const d = []
  for (let x = new Date(2026, 10, 2); d.length < 30; x.setDate(x.getDate() + 1)) {
    if (x.getDay() === 0 || x.getDay() === 6) continue
    d.push(x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'))
  }
  const base = { all: d, ci: d, anchor: '2026-11-02', stillTeaching: true }
  const nov = monthPayItems({ ...base, month: '2026-11', upTo: '2026-11-30' })
  assert.equal(nov.items.length, 0)                                    // not complete by 30 Nov
  assert.equal(nov.open.count, 21)                                     // 21 classes so far, nothing paid
  // pay until 1 Dec (the day the 22nd falls): the block is paid in this run
  const ext = monthPayItems({ ...base, month: '2026-11', upTo: '2026-12-01' })
  assert.equal(ext.items.length, 1); assert.equal(ext.items[0].count, 22)
  // the next run starts the day after, so the same block is not paid again in December
  const dec = monthPayItems({ ...base, month: '2026-12', after: '2026-12-01' })
  assert.equal(dec.items.length, 0)
  // without the stored "paid up to", December would pick it up (the old behaviour)
  assert.equal(monthPayItems({ ...base, month: '2026-12' }).items.length, 1)
})
