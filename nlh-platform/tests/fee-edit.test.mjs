import test from 'node:test'
import assert from 'node:assert/strict'
import { buildFeeStatement } from '../src/utils/feeStatement.js'

function invoice(item) {
  return { id: 'i1', invoice_no: 'SINV-1', created_at: '2026-11-24T05:00:00Z', total: item.amount, items: [Object.assign({ kind: 'course', name: 'Phonics — Level 2' }, item)] }
}
function ev(at, from, to) { return { field: 'fee_total', at: at, old_value: String(from), delta: to - from } }

test('a fee changed on the invoice shows as the final fee, with no adjustment line', function () {
  const s = buildFeeStatement({
    feeTotalNow: 4000,
    invoices: [invoice({ amount: 4000, original_amount: 3500, edited_at: '2026-11-24T06:00:00Z' })],
    events: [ev('2026-11-24T06:00:01Z', 3500, 4000)],
  })
  assert.deepEqual(s.lines.map(function (l) { return [l.kind, l.amount] }), [['enrolment', 4000]])
  assert.equal(s.total, 4000)
})

test('a second correction folds in too', function () {
  const s = buildFeeStatement({
    feeTotalNow: 3000,
    invoices: [invoice({ amount: 3000, original_amount: 3500, edited_at: '2026-11-25T06:00:00Z', fee_edits: [{ at: '2026-11-24T06:00:00Z', delta: 500 }, { at: '2026-11-25T06:00:00Z', delta: -1000 }] })],
    events: [ev('2026-11-24T06:00:01Z', 3500, 4000), ev('2026-11-25T06:00:01Z', 4000, 3000)],
  })
  assert.deepEqual(s.lines.map(function (l) { return l.amount }), [3000])
})

test('SINV-2026-0037: typed up, edited on the invoice, typed back: one line at the final fee', function () {
  const s = buildFeeStatement({
    feeTotalNow: 4000,
    enrollments: [{ id: 'e1', fee_amount: 4000, cycle_started_at: '2026-11-24' }],
    invoices: [invoice({ amount: 4000, original_amount: 3500, edited_at: '2026-12-04T11:27:18Z' })],
    events: [ev('2026-12-03T10:14:15Z', 3500, 4000), ev('2026-12-04T11:27:19Z', 4000, 4500), ev('2026-12-05T08:15:04Z', 4500, 4000)],
  })
  assert.deepEqual(s.lines.map(function (l) { return l.amount }), [4000])
  assert.equal(s.total, 4000)
})
