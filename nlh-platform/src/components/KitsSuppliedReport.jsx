import React, { useState, useEffect } from 'react'
import { sb } from '../supabase'
import { fmtDate } from '../utils'
import { fetchAllRows, todayIso } from '../utils/studentLifecycle'
import { kitsSupplied } from '../utils/kitsSupplied'

function esc(v) {
  const s = v == null ? '' : String(v)
  return (s.includes(',') || s.includes('"') || s.includes('\n')) ? '"' + s.replace(/"/g, '""') + '"' : s
}
function frName(f) { return f ? (f.business_name || f.owner_name || '—') : '—' }
function startOf(f) { return f ? String(f.contract_start || f.created_at || '').slice(0, 10) : '' }

// HO report: how many kits of which course and level were supplied (dispatched) to which franchisee, between two dates.
// The dates are order dates. The default period runs from the start of the franchise (its contract start) to today.
export default function KitsSuppliedReport() {
  const [frs, setFrs] = useState([])
  const [frId, setFrId] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState(todayIso())
  const [orders, setOrders] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(function () {
    sb.from('franchisees').select('id, business_name, owner_name, tier, contract_start, created_at').order('business_name').then(function (r) {
      const list = r.data || []
      setFrs(list)
      setFrom(list.map(startOf).filter(Boolean).sort()[0] || '2020-01-01')
    })
  }, [])

  // choosing a franchisee goes back to that franchise's own start (change the date after if you want a shorter period)
  function pickFranchisee(id) {
    setFrId(id)
    const f = frs.find(function (x) { return x.id === id })
    setFrom(f ? (startOf(f) || '2020-01-01') : (frs.map(startOf).filter(Boolean).sort()[0] || '2020-01-01'))
  }

  useEffect(function () {
    if (!from || !to) return
    let cancelled = false
    setLoading(true); setError('')
    fetchAllRows(function (a, b) {
      let q = sb.from('orders')
        .select('id, status, placer_id, ship_to_franchisee_id, dispatched_at, order_items(sku_id, ordered_qty, skus(level_name, courses(group_name)))')
        .or('kind.is.null,kind.eq.kit').neq('status', 'cancelled')
        .gte('created_at', from).lte('created_at', to + 'T23:59:59.999Z').order('id').range(a, b)
      if (frId) q = q.or('placer_id.eq.' + frId + ',ship_to_franchisee_id.eq.' + frId)
      return q
    }).then(function (rows) { if (!cancelled) { setOrders(rows); setLoading(false) } })
      .catch(function (e) { if (!cancelled) { setError(e.message || 'Could not load'); setLoading(false) } })
    return function () { cancelled = true }
  }, [from, to, frId])

  const byId = {}
  frs.forEach(function (f) { byId[f.id] = f })
  const res = kitsSupplied(orders)
  const rows = res.rows.filter(function (r) { return !frId || r.franchiseeId === frId }).sort(function (a, b) {
    return frName(byId[a.franchiseeId]).localeCompare(frName(byId[b.franchiseeId])) || a.course.localeCompare(b.course) || a.level.localeCompare(b.level, undefined, { numeric: true })
  })
  const totals = rows.reduce(function (t, r) { return { ordered: t.ordered + r.ordered, dispatched: t.dispatched + r.dispatched, pending: t.pending + r.pending } }, { ordered: 0, dispatched: 0, pending: 0 })
  // one subtotal per franchisee
  const groups = []
  rows.forEach(function (r) {
    let g = groups[groups.length - 1]
    if (!g || g.id !== r.franchiseeId) { g = { id: r.franchiseeId, rows: [], ordered: 0, dispatched: 0, pending: 0 }; groups.push(g) }
    g.rows.push(r); g.ordered += r.ordered; g.dispatched += r.dispatched; g.pending += r.pending
  })

  function exportCsv() {
    const head = ['Franchisee', 'Course', 'Level', 'Kits ordered', 'Kits supplied (dispatched)', 'Not yet dispatched']
    const lines = [
      'New Learning Horizons — Kits supplied',
      'Order dates ' + fmtDate(from) + ' to ' + fmtDate(to) + (frId ? ' · ' + frName(byId[frId]) : ' · All franchisees'),
      '',
      head.join(','),
    ].concat(rows.map(function (r) { return [frName(byId[r.franchiseeId]), r.course, r.level, r.ordered, r.dispatched, r.pending].map(esc).join(',') }),
      [['Total', '', '', totals.ordered, totals.dispatched, totals.pending].map(esc).join(',')])
    const blob = new Blob([String.fromCharCode(0xFEFF) + lines.join('\n')], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = 'kits-supplied-' + from + '-to-' + to + '.csv'; a.click()
    URL.revokeObjectURL(url)
  }

  const num = { textAlign: 'right', fontFamily: 'var(--mono)' }
  return (
    <div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 12 }}>
        <label style={{ font: '600 11px var(--font)', color: 'var(--text2)' }}>Franchisee
          <select value={frId} onChange={function (e) { pickFranchisee(e.target.value) }} style={{ display: 'block', marginTop: 4, fontSize: 13, minWidth: 200 }}>
            <option value="">All franchisees</option>
            {frs.map(function (f) { return <option key={f.id} value={f.id}>{frName(f)}{f.tier ? ' (' + f.tier + ')' : ''}</option> })}
          </select>
        </label>
        <label style={{ font: '600 11px var(--font)', color: 'var(--text2)' }}>From
          <input type="date" value={from} max={to} onChange={function (e) { setFrom(e.target.value) }} style={{ display: 'block', marginTop: 4, fontSize: 13 }} />
        </label>
        <label style={{ font: '600 11px var(--font)', color: 'var(--text2)' }}>To
          <input type="date" value={to} min={from} onChange={function (e) { setTo(e.target.value) }} style={{ display: 'block', marginTop: 4, fontSize: 13 }} />
        </label>
        <button className="btn" style={{ fontSize: 12 }} onClick={function () { setFrom(frId ? (startOf(byId[frId]) || '2020-01-01') : (frs.map(startOf).filter(Boolean).sort()[0] || '2020-01-01')); setTo(todayIso()) }}>Whole period</button>
        <button className="btn-p" style={{ fontSize: 12 }} disabled={!rows.length} onClick={exportCsv}>⬇ Export CSV</button>
      </div>
      <div className="hint" style={{ marginBottom: 10 }}>
        Kits on orders placed between these dates. A kit counts as supplied once its order is dispatched; cancelled orders are left out. The period starts at the franchise start by default.
      </div>
      {error && <div className="hint" style={{ color: 'var(--red)' }}>Could not load: {error}</div>}
      {loading ? <div className="loading"><span className="spinner" />Loading…</div> : (
        <div className="card tbl-scroll" style={{ marginBottom: 0 }}>
          <table className="big-tbl">
            <thead>
              <tr><th>Franchisee</th><th>Course</th><th>Level</th><th style={num}>Ordered</th><th style={num}>Supplied</th><th style={num}>Not yet dispatched</th></tr>
            </thead>
            <tbody>
              {groups.length === 0 && <tr><td colSpan={6} className="empty">No kit orders in this period.</td></tr>}
              {groups.map(function (g) {
                return (
                  <React.Fragment key={g.id}>
                    {g.rows.map(function (r, i) {
                      return (
                        <tr key={r.course + r.level}>
                          <td style={{ fontWeight: 600 }}>{i === 0 ? frName(byId[g.id]) : ''}</td>
                          <td>{r.course}</td><td>{r.level}</td>
                          <td style={num}>{r.ordered}</td><td style={{ ...num, color: 'var(--green)', fontWeight: 700 }}>{r.dispatched}</td><td style={{ ...num, color: r.pending ? '#92400E' : 'var(--text3)' }}>{r.pending || '—'}</td>
                        </tr>
                      )
                    })}
                    {!frId && (
                      <tr style={{ background: 'var(--bg3)' }}>
                        <td colSpan={3} style={{ fontWeight: 600, color: 'var(--text2)' }}>{frName(byId[g.id])} — total</td>
                        <td style={{ ...num, fontWeight: 700 }}>{g.ordered}</td><td style={{ ...num, fontWeight: 700 }}>{g.dispatched}</td><td style={{ ...num, fontWeight: 700 }}>{g.pending || '—'}</td>
                      </tr>
                    )}
                  </React.Fragment>
                )
              })}
            </tbody>
            {groups.length > 0 && (
              <tfoot>
                <tr style={{ borderTop: '2px solid var(--border)' }}>
                  <td colSpan={3} style={{ fontWeight: 700 }}>Total</td>
                  <td style={{ ...num, fontWeight: 700 }}>{totals.ordered}</td><td style={{ ...num, fontWeight: 700, color: 'var(--green)' }}>{totals.dispatched}</td><td style={{ ...num, fontWeight: 700 }}>{totals.pending || '—'}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
    </div>
  )
}
