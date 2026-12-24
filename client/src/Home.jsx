import { useState } from 'react';
import { load } from './storage.js';

export default function Home({ enter, connected }) {
  const [name, setName] = useState(() => load('name') ?? '');
  const [code, setCode] = useState(
    () => new URLSearchParams(location.search).get('room')?.toUpperCase().slice(0, 4) ?? ''
  );
  const [busy, setBusy] = useState(false);
  const [invited] = useState(Boolean(code));

  const go = async (event, data) => {
    setBusy(true);
    await enter(event, { name, ...data });
    setBusy(false);
  };
  const ready = connected && !busy && name.trim();

  return (
    <main className="home">
      <div className="coins" aria-hidden="true">
        <span>7</span><span>42</span><span>90</span>
      </div>
      <h1>Housie</h1>
      <p className="lead">
        {invited ? `You’re invited to room ${code}. Add your name to join.` : 'Tambola night with friends, each on their own phone.'}
      </p>

      <form
        className="slip"
        onSubmit={(e) => {
          e.preventDefault();
          if (code.length === 4) go('join', { code });
        }}
      >
        <label>
          Your name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={16} autoComplete="given-name" />
        </label>
        <label>
          Room code
          <input
            className="code-input"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))}
            maxLength={4}
            autoComplete="off"
            autoCapitalize="characters"
            placeholder="ABCD"
          />
        </label>
        <button className="btn primary" disabled={!ready || code.length !== 4}>Join room</button>
        <button type="button" className="btn" disabled={!ready} onClick={() => go('create')}>Create a new room</button>
      </form>
    </main>
  );
}
