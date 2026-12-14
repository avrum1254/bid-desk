'use client';
import { useState } from 'react';

export default function Login() {
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr('');
    const r = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: pw }) });
    if (r.ok) {
      window.location.href = '/';
      return;
    }
    const j = await r.json().catch(() => ({}));
    setErr(j?.error?.message || "That didn't work.");
    setBusy(false);
  }

  return (
    <div className="login">
      <form onSubmit={submit}>
        <div className="mark" aria-hidden="true">BD</div>
        <h1>Bid desk</h1>
        <p className="note">Sign in to review and change your ad bids.</p>
        <label htmlFor="pw">Password</label>
        <input id="pw" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} required />
        <button className="pri" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        {err && <div className="err" role="alert">{err}</div>}
      </form>
    </div>
  );
}
