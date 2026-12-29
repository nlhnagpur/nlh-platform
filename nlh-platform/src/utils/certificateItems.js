// Certificates are inventory items named "Certificate — <course> <level>". The order form lists each one under its course,
// next to the kit of that level. Anything that does not match a level stays in the individual items list.
export function orderItemGroups(kitSkus, allSkus, items) {
  const byName = new Map((items || []).map(function (it) { return [it.name, it] }))
  const kits = new Set((kitSkus || []).map(function (s) { return s.id }))
  const used = new Set()
  const groups = []
  const byCourse = {}
  ;(allSkus || []).forEach(function (s) {
    const course = (s.courses && s.courses.group_name) || 'Other'
    const cert = byName.get('Certificate — ' + course + ' ' + s.level_name)
    if (!kits.has(s.id) && !cert) return
    if (!byCourse[course]) { byCourse[course] = { course: course, options: [] }; groups.push(byCourse[course]) }
    if (kits.has(s.id)) byCourse[course].options.push({ value: 'sku:' + s.id, label: s.level_name })
    if (cert) {
      used.add(cert.id)
      byCourse[course].options.push({ value: 'item:' + cert.id, label: cert.name + (cert.sell_price ? ' — ₹' + cert.sell_price : '') })
    }
  })
  return { groups: groups, rest: (items || []).filter(function (it) { return !used.has(it.id) }) }
}
