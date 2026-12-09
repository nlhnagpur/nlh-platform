import test from 'node:test'
import assert from 'node:assert/strict'
import { monthStarts, renewalStartsFromInvoices } from '../src/utils/childMonths.js'
import { monthLayout } from '../src/utils/monthCycle.js'

const invoices = [
  { items: [{ enrollment_id: 'e1', kind: 'course' }] },                                              // admission, no period
  { items: [{ enrollment_id: 'e1', cycle: 'renewal', period_start: '2026-10-09' }, { enrollment_id: 'e2', cycle: 'renewal', period_start: '2026-10-09' }] },
  { items: [{ enrollment_id: 'e1', cycle: 'renewal', period_start: '2026-11-19' }] },
]

test('renewal starts come from the invoices of that enrolment only', () => {
  assert.deepEqual(renewalStartsFromInvoices(invoices, 'e1'), ['2026-10-09', '2026-11-19'])
  assert.deepEqual(renewalStartsFromInvoices(invoices, 'e3'), [])
})

test('month starts: enrolment, every renewal and the stored current start, once each, in order', () => {
  assert.deepEqual(monthStarts({ enrolled_at: '2026-09-05', cycle_started_at: '2026-11-19' }, ['2026-10-09', '2026-11-19']), ['2026-09-05', '2026-10-09', '2026-11-19'])
  assert.deepEqual(monthStarts({ enrolled_at: '2026-09-05', cycle_started_at: '2026-11-25' }, ['2026-10-09']), ['2026-09-05', '2026-10-09', '2026-11-25'])
  assert.deepEqual(monthStarts({ enrolled_at: '2026-09-05' }, []), ['2026-09-05'])
})

test('attendance layout follows every renewal start, not just the first and the last', () => {
  const days = []
  for (let d = new Date(2026, 8, 7); d <= new Date(2026, 10, 30); d.setDate(d.getDate() + 1)) {
    if (d.getDay() === 0 || d.getDay() === 6) continue
    days.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'))
  }
  const L = monthLayout(days, '2026-09-07', ['2026-10-09', '2026-11-18'])
  const starts = L.map(function (x) { return x.start })
  assert.equal(starts.includes('2026-10-09'), true)
  assert.equal(starts.includes('2026-11-18'), true)
  assert.equal(L[L.length - 1].start, '2026-11-18')
})
