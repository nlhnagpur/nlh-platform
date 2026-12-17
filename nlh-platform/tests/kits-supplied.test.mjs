import test from 'node:test'
import assert from 'node:assert/strict'
import { kitsSupplied } from '../src/utils/kitsSupplied.js'

const it = function (level, qty, course) { return { sku_id: 's' + level, ordered_qty: qty, skus: { level_name: level, courses: { group_name: course || 'ACEM Abacus' } } } }

test('kits are counted per franchisee, course and level; dispatched vs pending', () => {
  const r = kitsSupplied([
    { id: 1, status: 'closed', placer_id: 'A', dispatched_at: '2026-10-01', order_items: [it('Jr Level 1', 2), it('Sub Jr', 1)] },
    { id: 2, status: 'invoiced', placer_id: 'A', dispatched_at: null, order_items: [it('Jr Level 1', 3)] },
    { id: 3, status: 'closed', placer_id: 'B', dispatched_at: '2026-10-05', order_items: [it('Jr Level 1', 1)] },
  ])
  const a = r.rows.find(function (x) { return x.franchiseeId === 'A' && x.level === 'Jr Level 1' })
  assert.deepEqual([a.ordered, a.dispatched, a.pending], [5, 2, 3])
  assert.deepEqual(r.totals, { ordered: 7, dispatched: 4, pending: 3 })
})

test('cancelled orders and non-kit lines are ignored; ship-to wins over the placer', () => {
  const r = kitsSupplied([
    { id: 1, status: 'cancelled', placer_id: 'A', dispatched_at: '2026-10-01', order_items: [it('Sub Jr', 4)] },
    { id: 2, status: 'closed', placer_id: 'A', ship_to_franchisee_id: 'C', dispatched_at: '2026-10-02', order_items: [it('Sub Jr', 1), { sku_id: null, ordered_qty: 9 }] },
  ])
  assert.equal(r.rows.length, 1)
  assert.equal(r.rows[0].franchiseeId, 'C'); assert.equal(r.rows[0].dispatched, 1)
})
