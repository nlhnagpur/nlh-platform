import React, { useState } from 'react'
import { createPortal } from 'react-dom'
import { sb, isCurrentPassword } from '../supabase'
import { showToast } from '../utils'
import { useAuth } from '../context/AuthContext'
import ModalHeader from './ModalHeader'

// Settings → Change password, for whoever is signed in.
export default function ChangePasswordDialog({ onClose }) {
  const { currentUser } = useAuth()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [show, setShow] = useState(false)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    if (busy) return
    setErr('')
    if (!current) { setErr('Enter your current password.'); return }
    if (next.length < 6) { setErr('The new password must be at least 6 characters.'); return }
    if (next !== again) { setErr('The two new passwords do not match.'); return }
    if (next === current) { setErr('The new password must be different from the current one.'); return }
    setBusy(true)
    try {
      if (!(await isCurrentPassword(currentUser.email, current))) {
        setErr('The current password is not right. If you have forgotten it, sign out and use "Forgot password?".')
      } else {
        const { error } = await sb.auth.updateUser({ password: next })
        if (error) setErr(error.message)
        else { showToast('Password changed ✓'); onClose(); return }
      }
    } catch (x) { setErr(x.message || 'Could not change the password. Try again.') }
    setBusy(false)
  }

  const field = function (label, value, set, auto) {
    return (
      <label style={{ display: 'block', font: '600 12px var(--font)', color: 'var(--text2)', marginBottom: 12 }}>{label}
        <input className="inp" type={show ? 'text' : 'password'} value={value} autoComplete={auto}
          onChange={function (e) { set(e.target.value) }} style={{ display: 'block', width: '100%', marginTop: 4 }} />
      </label>
    )
  }

  // portal: the sidebar this is opened from is transformed on phones, which would trap a fixed dialog inside it
  return createPortal(
    <div className="modal-bg">
      <form className="modal" onSubmit={submit} style={{ maxWidth: 400 }}>
        <ModalHeader flush title="Change password" subtitle={currentUser && currentUser.email} onClose={onClose} />
        {field('Current password', current, setCurrent, 'current-password')}
        {field('New password (6 characters or more)', next, setNext, 'new-password')}
        {field('New password again', again, setAgain, 'new-password')}
        <label style={{ font: '500 12px var(--font)', color: 'var(--text3)', display: 'flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={show} onChange={function (e) { setShow(e.target.checked) }} /> Show passwords
        </label>
        {err && <div style={{ marginTop: 10, font: '500 12px var(--font)', color: 'var(--red, #dc2626)' }}>{err}</div>}
        <div className="modal-actions">
          <button type="button" className="btn-s" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="btn-p" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</button>
        </div>
      </form>
    </div>,
    document.body
  )
}
