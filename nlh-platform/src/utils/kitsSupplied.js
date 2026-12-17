// Kits supplied to each franchisee, by course and level.
//   orders: [{ id, status, placer_id, ship_to_franchisee_id, dispatched_at, order_items: [{ sku_id, ordered_qty, skus: { level_name, courses: { group_name } } }] }]
// A kit counts as supplied when its order has been dispatched; a cancelled order never counts. The franchisee is who the order
// was shipped to, else who placed it.
// Returns { rows: [{ franchiseeId, course, level, ordered, dispatched, pending }], totals: { ordered, dispatched, pending } }
export function kitsSupplied(orders) {
  const map = {}
  ;(orders || []).forEach(function (o) {
    if (!o || o.status === 'cancelled') return
    const fr = o.ship_to_franchisee_id || o.placer_id || ''
    const sent = !!o.dispatched_at
    ;(o.order_items || []).forEach(function (it) {
      if (!it || !it.sku_id) return
      const qty = Number(it.ordered_qty) || 0
      if (qty <= 0) return
      const course = (it.skus && it.skus.courses && it.skus.courses.group_name) || '—'
      const level = (it.skus && it.skus.level_name) || '—'
      const k = fr + '|' + course + '|' + level
      const r = map[k] || (map[k] = { franchiseeId: fr, course: course, level: level, ordered: 0, dispatched: 0, pending: 0 })
      r.ordered += qty
      if (sent) r.dispatched += qty; else r.pending += qty
    })
  })
  const rows = Object.keys(map).map(function (k) { return map[k] })
  const totals = rows.reduce(function (t, r) { return { ordered: t.ordered + r.ordered, dispatched: t.dispatched + r.dispatched, pending: t.pending + r.pending } }, { ordered: 0, dispatched: 0, pending: 0 })
  return { rows: rows, totals: totals }
}
