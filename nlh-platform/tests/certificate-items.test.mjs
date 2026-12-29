import { test } from 'node:test'
import assert from 'node:assert/strict'
import { orderItemGroups } from '../src/utils/certificateItems.js'

const sku = (id, course, level) => ({ id, level_name: level, courses: { group_name: course } })
const skus = [sku('s1', 'Abacus', 'Sub Jr'), sku('s2', 'Abacus', 'Jr Level 1')]
const items = [{ id: 'c1', name: 'Certificate — Abacus Sub Jr' }, { id: 'c2', name: 'Certificate — Abacus Jr Level 1' }, { id: 'b', name: 'Bag' }]

test('each certificate sits beside its level, under the course', () => {
  const r = orderItemGroups(skus, skus, items)
  assert.deepEqual(r.groups[0].options.map(o => o.value), ['sku:s1', 'item:c1', 'sku:s2', 'item:c2'])
  assert.deepEqual(r.rest.map(i => i.id), ['b'])
})

test('certificates show for every level even when a school has rates for only some kits', () => {
  const r = orderItemGroups([skus[0]], skus, items)
  assert.deepEqual(r.groups[0].options.map(o => o.value), ['sku:s1', 'item:c1', 'item:c2'])
})

test('without items (franchise logins) only kits are listed', () => {
  const r = orderItemGroups([skus[1]], skus, [])
  assert.deepEqual(r.groups[0].options.map(o => o.value), ['sku:s2'])
})
