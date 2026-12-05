// What a student's total fee is made up of, and which courses a given payment
// settled — built for the payment receipt.
//
// students.fee_total is one running number; it's changed in a few places
// (enrolment, discount edits, monthly renewals, other charges) and the DB logs
// every change to student_fee_events. So the fee is rebuilt from that log,
// which means it ALWAYS adds up to the fee total as at the receipt date:
//
//   opening  = fee_total before the first logged change (or today's total if
//              nothing was ever logged), itemised from the invoices raised
//              up to then (course by course);
//   changes  = every later fee_total event up to the receipt date — a
//              discount/adjustment, a course added later, a monthly renewal.
//
// If invoices don't account for exactly the opening amount, the difference is
// kept as one "other" line rather than hidden.
//
// Payments are held against the student, not a course, so a payment is applied
// to the charges oldest-first (same convention as the course-by-course "paid"
// view in the student profile) — allocateReceipt works out which courses one
// payment settled.

function dayOf(v) { return String(v || '').slice(0, 10) }

function courseLabel(en) {
  const sku = en && en.skus
  return ((sku && sku.courses && sku.courses.group_name) || 'Course') + (sku && sku.level_name ? ' — ' + sku.level_name : '')
}

// An invoice's amounts as first billed. Editing an invoice keeps the original
// on each item (original_amount) so it can still be tied to the fee change
// that raised it; the edit itself is a separate, later fee change.
function origAmt(x) { return Number(x.original_amount != null ? x.original_amount : x.amount) || 0 }
function origTotal(inv) {
  let t = Number(inv.total) || 0
  ;(inv.items || []).forEach(function (x) { if (x && x.original_amount != null) t += Number(x.original_amount) - Number(x.amount) })
  return t
}

// What a ledger/receipt line needs to point at its invoice document.
function invRef(inv) {
  return { id: inv.id || null, invoice_no: inv.invoice_no || null, invoice_date: dayOf(inv.invoice_date || inv.created_at), total: Number(inv.total) || 0 }
}

// The invoice line(s) whose edit produced a fee change of `d` at time `at`:
// [{ inv, item, delta }], or null when no invoice edit explains it.
function invoiceEdit(invoices, at, d) {
  const near = function (t) { return Math.abs(new Date(t) - new Date(at)) < 120000 }
  for (const inv of invoices) {
    const found = []
    ;(inv.items || []).forEach(function (x) {
      if (!x || x.kind !== 'course') return
      const logged = (x.fee_edits || []).find(function (f) { return near(f.at) })
      if (logged) found.push({ inv: inv, item: x, delta: Number(logged.delta) || 0 })
      else if (!x.fee_edits && x.edited_at && near(x.edited_at)) found.push({ inv: inv, item: x, delta: Number(x.amount) - origAmt(x) })
    })
    if (!found.length) continue
    if (found.reduce(function (s, f) { return s + f.delta }, 0) === d) return found
    const one = found.find(function (f) { return f.delta === d })
    if (one) return [one]
  }
  return null
}

// A fee typed up and later typed back down (no invoice or renewal behind
// either change) is a correction, not two entries: both are left out.
function cancelledOut(events, invoices, enrolments) {
  const out = new Set()
  const plain = function (e) {
    const d = Number(e.delta) || 0
    if (invoiceEdit(invoices, e.at, d)) return false
    if (d > 0 && invoices.some(function (i) { return Math.abs(new Date(i.created_at) - new Date(e.at)) < 120000 && origTotal(i) === d })) return false
    return !(d > 0 && enrolments.some(function (en) { return Number(en.fee_amount) === d && en.cycle_started_at }))
  }
  const open = []
  events.forEach(function (e) {
    const d = Number(e.delta) || 0
    if (!d || !plain(e)) return
    const i = open.findIndex(function (o) { return Number(o.delta) === -d })
    if (i < 0) { open.push(e); return }
    out.add(open[i]); out.add(e)
    open.splice(i, 1)
  })
  return out
}

function monthLabel(y, m0) {
  return new Date(y, m0, 1).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })
}

// events: fee_total events drive the ledger; fee_amount events (with their
// enrollment_id) are only used to say WHICH course a discount was for.
export function buildFeeStatement(o) {
  const all = o.events || []
  const events = all
    .filter(function (e) { return e.field === 'fee_total' && e.delta != null })
    .slice().sort(function (a, b) { return new Date(a.at) - new Date(b.at) })
  const courseEdits = all.filter(function (e) { return e.field === 'fee_amount' && e.enrollment_id && e.delta != null })
  const invoices = (o.invoices || []).slice().sort(function (a, b) { return new Date(a.created_at) - new Date(b.created_at) })
  const enrolments = o.enrollments || []
  const asOf = dayOf(o.asOfDate) || dayOf(new Date().toISOString())

  const sumAll = events.reduce(function (s, e) { return s + (Number(e.delta) || 0) }, 0)
  const first = events[0]
  const firstOld = first && first.old_value != null && first.old_value !== '' && !isNaN(Number(first.old_value)) ? Number(first.old_value) : null
  const opening = firstOld != null ? firstOld : (Number(o.feeTotalNow) || 0) - sumAll
  if (!(opening >= 0)) return null

  // Opening lines: invoices in order while they still fit inside the opening
  // amount (so a course invoiced right around the first logged change isn't
  // counted twice — the change itself carries it).
  const lines = []
  let running = 0
  // An invoice that a later logged fee change already carries (same amount,
  // moments apart) is a charge raised AFTER the opening — never part of it.
  const raisedLater = {}
  events.forEach(function (e) {
    const d = Number(e.delta) || 0
    if (d <= 0) return
    const m = invoices.find(function (i) { return Math.abs(new Date(i.created_at) - new Date(e.at)) < 120000 && origTotal(i) === d })
    if (m) raisedLater[m.id] = true
  })
  invoices.forEach(function (inv) {
    if (inv.id && raisedLater[inv.id]) return
    const courses = (inv.items || []).filter(function (i) { return i && i.kind === 'course' })
    // Renewal / next-level invoices are charges raised later, never the opening.
    if (courses.some(function (c) { return c.cycle })) return
    const invSum = courses.reduce(function (s, c) { return s + origAmt(c) }, 0)
    if (!courses.length || running + invSum > opening) return
    courses.forEach(function (c) {
      lines.push({
        kind: 'enrolment', course: c.name || 'Course fee', label: c.name || 'Course fee', amount: origAmt(c),
        date: dayOf(inv.invoice_date || inv.created_at), invoice: invRef(inv),
      })
    })
    running += invSum
  })
  if (running !== opening) {
    lines.push({ kind: 'other', course: null, label: lines.length ? 'Other charges / adjustments' : 'Course fees', amount: opening - running, date: '' })
  }

  // Everything logged after that, up to the receipt date.
  let total = opening
  const upTo = events.filter(function (e) { return dayOf(e.at) <= asOf })
  const undone = cancelledOut(upTo, invoices, enrolments)
  upTo.forEach(function (e) {
    const d = Number(e.delta) || 0
    total += d
    if (undone.has(e)) return
    // A fee changed by editing an invoice is simply the fee: it is folded into
    // that course's own charge, never listed as a separate adjustment.
    const edits = invoiceEdit(invoices, e.at, d)
    if (edits) {
      edits.forEach(function (ed) {
        const mine = lines.filter(function (l) { return l.invoice && l.invoice.id === ed.inv.id && l.kind !== 'discount' })
        const base = mine.find(function (l) { return l.course === ed.item.name }) ||
          (origAmt(ed.item) > 0 ? mine[0] : null)
        if (base) { base.amount += ed.delta; return }
        // a course added to an existing invoice has no earlier charge of its own
        lines.push({
          kind: 'added', course: ed.item.name || null, label: 'Added: ' + (ed.item.name || 'Course'),
          amount: ed.delta, date: dayOf(e.at), invoice: invRef(ed.inv),
        })
      })
      return
    }
    if (d < 0) {
      // Which course was discounted: the course-fee edit made moments earlier.
      const edit = courseEdits.find(function (x) { return Number(x.delta) === d && Math.abs(new Date(x.at) - new Date(e.at)) < 180000 })
      const en = edit && enrolments.find(function (x) { return x.id === edit.enrollment_id })
      lines.push({ kind: 'discount', course: en ? courseLabel(en) : null, label: 'Discount / fee adjustment', amount: d, date: dayOf(e.at) })
      return
    }
    const inv = invoices.find(function (i) { return Math.abs(new Date(i.created_at) - new Date(e.at)) < 120000 && origTotal(i) === d })
    if (inv) {
      const items = (inv.items || []).filter(function (x) { return x && x.kind === 'course' })
      const names = items.map(function (x) { return x.name })
      const first = items[0] || {}
      if (first.cycle === 'renewal') {
        // One invoice may renew several courses — a line per course, each
        // naming the month it covers.
        items.filter(function (x) { return x.cycle === 'renewal' }).forEach(function (x) {
          const ps = dayOf(x.period_start)
          lines.push({
            kind: 'renewal', course: x.name || null, enrollmentId: x.enrollment_id || null,
            label: 'Monthly fee — ' + (x.name || 'Course'), amount: origAmt(x), date: dayOf(e.at), invoice: invRef(inv),
            period: ps ? { y: Number(ps.slice(0, 4)), m: Number(ps.slice(5, 7)) - 1, label: x.period_label || '' } : null,
          })
        })
        return
      }
      lines.push({
        kind: first.cycle === 'next_level' ? 'nextlevel' : 'added', course: names.join(', ') || null,
        label: (first.cycle === 'next_level' ? 'Next level: ' : 'Added: ') + names.join(', '),
        amount: d, date: dayOf(e.at), invoice: invRef(inv),
      })
      return
    }
    // A renewal bumps the total by that course's monthly fee — name the
    // course when exactly one running course has that fee.
    const match = enrolments.filter(function (en) { return Number(en.fee_amount) === d && en.cycle_started_at })
    const en = match.length === 1 ? match[0] : null
    lines.push({
      kind: 'renewal', course: en ? courseLabel(en) : null, enrollmentId: en ? en.id : null,
      label: en ? 'Monthly renewal — ' + courseLabel(en) : 'Monthly renewal / additional fee', amount: d, date: dayOf(e.at),
    })
  })

  return { lines: lines, total: total }
}

// Payments up to and including `current`, oldest first.
export function paymentsUpTo(payments, current) {
  return (payments || [])
    .filter(function (p) { return dayOf(p.paid_at) <= dayOf(current.paid_at) })
    .slice().sort(function (a, b) { return (dayOf(a.paid_at) + (a.created_at || '')).localeCompare(dayOf(b.paid_at) + (b.created_at || '')) })
    .map(function (p) {
      return { date: dayOf(p.paid_at), receipt_no: p.receipt_no, mode: p.mode, amount: Number(p.amount) || 0, current: p.id === current.id }
    })
}

// Charges net of discounts, each with `net` (what is payable) and `remaining`.
function foldCharges(lines) {
  const charges = (lines || [])
    .filter(function (l) { return l.kind !== 'discount' && l.amount > 0 })
    .map(function (l) { return Object.assign({}, l, { remaining: l.amount }) })

  // Fold discounts into charges: the matching course's earliest charge first,
  // else the most recent enrolment charge.
  lines.filter(function (l) { return l.kind === 'discount' }).forEach(function (d) {
    let left = -d.amount
    // An adjustment made on a specific invoice comes off that invoice's charge.
    const onInvoice = d.invoice && d.invoice.id
      ? charges.filter(function (c) { return c.invoice && c.invoice.id === d.invoice.id && (!d.course || c.course === d.course) })
      : []
    const same = onInvoice.length ? onInvoice : (d.course ? charges.filter(function (c) { return c.course === d.course }) : [])
    const pool = same.length ? same : charges.filter(function (c) { return c.kind === 'enrolment' || c.kind === 'added' || c.kind === 'nextlevel' }).slice().reverse()
    pool.forEach(function (c) {
      const take = Math.min(left, c.remaining)
      c.remaining -= take
      left -= take
    })
  })

  // What each charge is for, net of discount, before any payment lands on it.
  charges.forEach(function (c) { c.net = c.remaining })
  return charges
}

// Course-wise picture for the New Receipt screen: for each course (or the
// opening lump of earlier fees) what it costs, what is still due after the
// payments already on file, and how much of `amount` a new receipt would put
// against it — oldest charge first. Built from the same statement as the
// printed receipt, so the screen and the receipt always agree.
//   lines     buildFeeStatement().lines
//   payments  existing payments (amount, paid_at), any order
//   amount    the receipt being entered
// Returns { rows: [{ course, fee, due, applied }], paid, total, balance, advance }
export function receiptPreview(o) {
  const charges = foldCharges(o.lines || [])
  const pays = (o.payments || []).slice().sort(function (a, b) {
    return (dayOf(a.paid_at) + (a.created_at || '')).localeCompare(dayOf(b.paid_at) + (b.created_at || ''))
  })
  let paid = 0
  function apply(amount, onTake) {
    let left = amount
    for (let i = 0; i < charges.length && left > 0; i++) {
      const c = charges[i]
      if (c.remaining <= 0) continue
      const take = Math.min(left, c.remaining)
      c.remaining -= take
      left -= take
      if (onTake) onTake(c, take)
    }
    return left
  }
  pays.forEach(function (p) { const amt = Number(p.amount) || 0; paid += amt; apply(amt) })
  const dueBefore = charges.map(function (c) { return c.remaining })
  const applied = charges.map(function () { return 0 })
  const left = apply(Number(o.amount) || 0, function (c, take) { applied[charges.indexOf(c)] += take })

  const order = []
  const byCourse = {}
  charges.forEach(function (c, i) {
    const key = c.kind === 'other' ? '__other' : (c.course || c.label)
    if (!byCourse[key]) {
      byCourse[key] = { course: c.kind === 'other' ? 'Earlier course fees' : key, fee: 0, due: 0, applied: 0 }
      order.push(key)
    }
    byCourse[key].fee += c.net
    byCourse[key].due += dueBefore[i]
    byCourse[key].applied += applied[i]
  })
  const rows = order.map(function (k) { return byCourse[k] })
  const total = charges.reduce(function (t, c) { return t + c.net }, 0)
  return { rows: rows, paid: paid, total: total, balance: Math.max(0, total - paid), advance: left }
}

// Which courses did the `current` payment settle? One row per course, with the
// month(s) it covered. Discounts are folded into the course's charge (never a
// line of their own), and anything already cleared by earlier payments is not
// shown — only what THIS payment went towards.
//   lines     buildFeeStatement().lines
//   payments  paymentsUpTo(...) — oldest first, `current` flagged
//   enrollments  for the monthly-cycle month labels
// Returns [{ label, sub, amount }] summing to the payment amount.
export function allocateReceipt(o) {
  const lines = o.lines || []
  const enrolments = o.enrollments || []
  const charges = foldCharges(lines)

  // Oldest payment against the oldest charge, and so on. For the receipt's own
  // payment, remember how much of each charge was still outstanding just
  // before it — that's what decides "Part" vs "Balance" below.
  let current = []
  let ci = 0
  ;(o.payments || []).forEach(function (p) {
    if (p.current) charges.forEach(function (c) { c.before = c.remaining })
    let left = p.amount
    const parts = []
    while (left > 0 && ci < charges.length) {
      const c = charges[ci]
      if (c.remaining <= 0) { ci++; continue }
      const take = Math.min(left, c.remaining)
      const outstanding = c.remaining
      c.remaining -= take
      left -= take
      parts.push({ charge: c, amount: take, outstanding: outstanding, after: c.remaining })
      if (c.remaining <= 0) ci++
    }
    if (left > 0) parts.push({ charge: null, amount: left })
    if (p.current) current = parts
  })

  // Month a charge covers: a monthly course's enrolment fee is its first cycle
  // (the enrolment month); the k-th renewal is the k-th cycle after it, or
  // the course's live cycle start for its latest renewal. null for a course
  // that isn't billed monthly (a one-time fee has no month of its own).
  const renewalsOf = function (course) {
    return lines.filter(function (l) { return l.kind === 'renewal' && l.course === course })
  }
  const enrolmentFor = function (course) {
    return enrolments.find(function (en) { return courseLabel(en) === course })
  }
  function periodOf(c) {
    if (c.period && c.period.label) return c.period
    const en = c.course ? enrolmentFor(c.course) : null
    if (!en || !en.cycle_started_at) return null
    const anchor = dayOf(en.enrolled_at) || dayOf(en.cycle_started_at)
    const [ay, am] = anchor.split('-').map(Number)
    let y = ay, m0 = am - 1
    if (c.kind === 'renewal') {
      const rs = renewalsOf(c.course)
      const k = rs.indexOf(lines.find(function (l) { return l.kind === 'renewal' && l.course === c.course && l.date === c.date && l.amount === c.amount })) + 1 || 1
      if (k === rs.length && en.cycle_started_at) {
        const [cy, cm] = dayOf(en.cycle_started_at).split('-').map(Number)
        y = cy; m0 = cm - 1
      } else {
        m0 = am - 1 + k
      }
    }
    const d = new Date(y, m0, 1)
    return { y: d.getFullYear(), m: d.getMonth(), label: monthLabel(y, m0) }
  }

  // "Previous" = its month is before the month of this receipt, or earlier
  // payments had already part-paid it (so this payment is settling the rest).
  const cur = (o.payments || []).find(function (p) { return p.current })
  const monthKey = function (iso) { return Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1 }
  const curMonthKey = cur && cur.date ? monthKey(cur.date) : null
  const money = function (n) { return '₹' + new Intl.NumberFormat('en-IN').format(n) }

  const rows = []
  current.forEach(function (part) {
    const c = part.charge
    const course = c ? (c.course || c.label) : 'Fee paid in advance'
    let row = rows.find(function (r) { return r.course === course })
    if (!row) { row = { course: course, amount: 0, parts: [] }; rows.push(row) }
    row.amount += part.amount
    if (!c) return
    const period = periodOf(c)
    const paidBefore = c.net - part.outstanding
    const clears = part.amount >= part.outstanding
    const chargeKey = period ? period.y * 12 + period.m : (c.date ? monthKey(c.date) : null)
    const previous = paidBefore > 0 || (curMonthKey != null && chargeKey != null && chargeKey < curMonthKey)
    // Part = this payment leaves the fee only partly paid; Balance = it is
    // settling a previous month's (or a part-paid) fee.
    // "Balance ₹x" = settling an earlier month's (or a part-paid) fee;
    // "Part ₹x" = a first part-payment of this month's fee. The amount is what
    // this receipt put against it; what remains is in the summary.
    const amt = money(part.amount)
    const tag = previous ? 'Balance ' + amt : (!clears ? 'Part ' + amt : '')
    row.parts.push({ period: period ? period.label : '', tag: tag, amount: part.amount })
  })

  const outRows = rows.map(function (r) {
    const labelled = r.parts.filter(function (p) { return p.period || p.tag })
    const sub = labelled.length === 0 ? ''
      : r.parts.length === 1 ? [r.parts[0].period, r.parts[0].tag].filter(Boolean).join(' · ')
      : r.parts.map(function (p) { return [p.period || 'Fee', p.tag || money(p.amount)].join(' · ') }).join('  +  ')
    return { label: r.course, sub: sub, amount: r.amount }
  })

  // Summary for just the courses printed above, so it reconciles with the
  // lines: fee for those courses, what earlier payments had already covered,
  // and what is still due on them. Anything owed on courses NOT on this
  // receipt is reported separately rather than mixed in.
  const shown = new Set(rows.map(function (r) { return r.course }))
  let total = 0, earlier = 0, balance = 0, otherBalance = 0
  charges.forEach(function (c) {
    if (shown.has(c.course || c.label)) {
      total += c.net
      earlier += c.net - (c.before != null ? c.before : c.net)
      balance += c.remaining
    } else {
      otherBalance += c.remaining
    }
  })
  return { rows: outRows, summary: { total: total, earlier: earlier, balance: balance, otherBalance: otherBalance } }
}
