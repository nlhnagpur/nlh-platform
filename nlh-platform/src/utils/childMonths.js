// One place that says when each of a child's 22-session months starts. Used by the attendance sheet, CI payroll and the data check,
// so they cannot disagree. A month starts on the enrolment date and again on every renewal start date recorded on the invoices;
// the enrolment's stored current-month start is included so a renewal entered only there is not lost.
const d10 = function (v) { return v ? String(v).slice(0, 10) : '' }

// Renewal start dates for one enrolment, from student invoices ([{ items: [...] }]).
export function renewalStartsFromInvoices(invoices, enrollmentId) {
  const out = []
  ;(invoices || []).forEach(function (inv) {
    ;(inv.items || []).forEach(function (it) {
      if (it && it.enrollment_id === enrollmentId && it.cycle === 'renewal' && it.period_start) out.push(d10(it.period_start))
    })
  })
  return out
}

// Sorted, de-duplicated start dates: [enrolment, ...renewals]. `enrolment` = { enrolled_at, cycle_started_at }.
export function monthStarts(enrolment, renewals) {
  const en = enrolment || {}
  const first = d10(en.enrolled_at) || d10(en.cycle_started_at)
  const all = [first].concat(renewals || [], [d10(en.cycle_started_at)]).map(d10).filter(function (d) { return d && d >= first })
  return Array.from(new Set(all)).sort()
}
