import test from 'node:test'
import assert from 'node:assert/strict'
import { childDateIssues } from '../src/utils/payrollData.js'
import { payrollCheckIssues } from '../src/utils/payrollCheck.js'

test('Ayesha: attendance in the new batch from 20 Oct but the batch says 19 Nov is flagged', () => {
  const r = childDateIssues({
    enrolment: { enrolled_at: '2026-09-05', cycle_started_at: '2026-11-19' },
    memberships: [
      { batch_id: 'k', batch: 'Tution 4.30', assigned_at: '2026-09-08', removed_at: '2026-11-18' },
      { batch_id: 's', batch: 'Tuitions 4 to 5 PM', assigned_at: '2026-11-19', removed_at: null },
    ],
    attended: [{ batch_id: 'k', date: '2026-10-19' }, { batch_id: 's', date: '2026-10-20' }, { batch_id: 's', date: '2026-11-06' }, { batch_id: 's', date: '2026-11-20' }],
    renewals: ['2026-10-09', '2026-11-19'],
  })
  assert.deepEqual(r.map(function (x) { return x.code }), ['attendance_outside_batch'])
  assert.match(r[0].message, /2 time\(s\) in Tuitions 4 to 5 PM \(20-10-2026 to 06-11-2026\)/)
})

test('correct records raise nothing', () => {
  assert.deepEqual(childDateIssues({
    enrolment: { enrolled_at: '2026-09-05', cycle_started_at: '2026-11-19' },
    memberships: [{ batch_id: 'k', batch: 'A', assigned_at: '2026-09-08', removed_at: '2026-10-19' }, { batch_id: 's', batch: 'B', assigned_at: '2026-10-20', removed_at: null }],
    attended: [{ batch_id: 'k', date: '2026-10-19' }, { batch_id: 's', date: '2026-10-20' }],
    renewals: ['2026-10-09', '2026-11-19'],
  }), [])
})

test('overlapping batches and renewal date mismatches are flagged', () => {
  const r = childDateIssues({
    enrolment: { enrolled_at: '2026-09-05', cycle_started_at: '2026-11-25' },
    memberships: [{ batch_id: 'a', batch: 'A', assigned_at: '2026-09-08', removed_at: '2026-11-18' }, { batch_id: 'b', batch: 'B', assigned_at: '2026-10-20', removed_at: null }],
    attended: [],
    renewals: ['2026-08-01', '2026-11-19'],
  })
  assert.deepEqual(r.map(function (x) { return x.code }).sort(), ['overlapping_batches', 'renewal_before_enrolment', 'renewal_mismatch'])
})

test('data issues appear on the payroll check as warnings with what to do', () => {
  const out = payrollCheckIssues({ month: '2026-11', ciName: 'Sneha', dataIssues: [{ name: 'Ayesha (Tuitions)', message: 'x' }] })
  const w = out.find(function (i) { return i.code === 'data_dates' })
  assert.equal(w.severity, 'warn'); assert.match(w.message, /^Ayesha \(Tuitions\): x/); assert.ok(w.action)
})
