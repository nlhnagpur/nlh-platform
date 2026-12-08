import test from 'node:test'
import assert from 'node:assert/strict'
import { certCourses } from '../src/utils/certOrder.js'

function en(id, level, completed) { return { id: id, completed_at: completed, skus: { level_name: level, courses: { group_name: 'Phonics' } } } }

test('certificates list completed courses only, earliest level first', function () {
  const list = certCourses([en('l4', 'Level 4', null), en('l3', 'Level 3', '2026-12-01'), en('l2', 'Level 2', '2026-10-08')])
  assert.deepEqual(list.map(function (e) { return e.id }), ['l2', 'l3'])
})
