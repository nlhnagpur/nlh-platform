// Dates that CI payroll relies on, checked for each child before the number is trusted. Pure functions.
// Wrong dates here give wrong pay, so the record is fixed at its source (batch move, renewal invoice, attendance), never on the pay sheet.
//   enrolment:   { enrolled_at, cycle_started_at }
//   memberships: [{ batch_id, batch, assigned_at, removed_at }]   every batch the enrolment was on
//   attended:    [{ batch_id, date }]                              each session the child was marked present in
//   renewals:    ['YYYY-MM-DD']                                    renewal start dates recorded on invoices
// Returns [{ code, message }]
const d10 = function (v) { return v ? String(v).slice(0, 10) : '' }
const fmt = function (iso) { return iso ? iso.slice(8, 10) + '-' + iso.slice(5, 7) + '-' + iso.slice(0, 4) : '' }

export function childDateIssues(input) {
  const out = []
  const en = input.enrolment || {}
  const mem = (input.memberships || []).map(function (m) { return { id: m.batch_id, name: m.batch || 'a batch', from: d10(m.assigned_at), to: d10(m.removed_at) } })

  // 1. marked present in a batch outside the dates the child was on it
  const bad = {}
  ;(input.attended || []).forEach(function (a) {
    const d = d10(a.date)
    const ms = mem.filter(function (m) { return m.id === a.batch_id })
    const ok = ms.some(function (m) { return (!m.from || d >= m.from) && (!m.to || d <= m.to) })
    if (ok) return
    const m = ms[0]
    const k = a.batch_id
    ;(bad[k] = bad[k] || { name: m ? m.name : 'a batch', m: m, dates: [] }).dates.push(d)
  })
  Object.keys(bad).forEach(function (k) {
    const b = bad[k]
    b.dates.sort()
    const span = fmt(b.dates[0]) + (b.dates.length > 1 ? ' to ' + fmt(b.dates[b.dates.length - 1]) : '')
    out.push({
      code: 'attendance_outside_batch',
      message: b.m
        ? 'Marked present ' + b.dates.length + ' time(s) in ' + b.name + ' (' + span + ') but the batch record says they were on it ' + (b.m.from ? 'from ' + fmt(b.m.from) : '') + (b.m.to ? ' to ' + fmt(b.m.to) : '') + '. Correct the batch assigned / removed dates.'
        : 'Marked present ' + b.dates.length + ' time(s) in ' + b.name + ' (' + span + ') but they are not on that batch.',
    })
  })

  // 2. two batches at the same time
  for (let i = 0; i < mem.length; i++) {
    for (let j = i + 1; j < mem.length; j++) {
      const a = mem[i], b = mem[j]
      const lo = a.from > b.from ? a.from : b.from
      const hiA = a.to || '9999-12-31', hiB = b.to || '9999-12-31'
      const hi = hiA < hiB ? hiA : hiB
      if (lo && lo < hi) out.push({ code: 'overlapping_batches', message: 'On ' + a.name + ' and ' + b.name + ' at the same time (' + fmt(lo) + (hi < '9999' ? ' to ' + fmt(hi) : ' onward') + '). Set the removed date on the earlier batch.' })
    }
  }

  // 3. renewal dates
  const rs = Array.from(new Set((input.renewals || []).map(d10).filter(Boolean))).sort()
  const cyc = d10(en.cycle_started_at), enr = d10(en.enrolled_at)
  if (rs.length && cyc && rs[rs.length - 1] !== cyc) {
    out.push({ code: 'renewal_mismatch', message: 'The latest renewal invoice starts ' + fmt(rs[rs.length - 1]) + ' but the enrolment\'s current month starts ' + fmt(cyc) + '. One of them is wrong.' })
  }
  if (rs.length && enr && rs[0] < enr) {
    out.push({ code: 'renewal_before_enrolment', message: 'A renewal starts ' + fmt(rs[0]) + ', before the enrolment date ' + fmt(enr) + '.' })
  }
  return out
}
