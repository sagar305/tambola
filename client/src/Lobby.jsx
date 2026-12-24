import { useEffect, useState } from 'react';

const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);

// "localhost" only works on this computer, so swap in its Wi-Fi address for the invite.
function useShareOrigin() {
  const [origin, setOrigin] = useState(location.origin);
  useEffect(() => {
    if (!isLocal) return;
    fetch('/lan')
      .then((r) => r.json())
      .then(({ address }) => address && setOrigin(`http://${address}:${location.port}`))
      .catch(() => {});
  }, []);
  return origin;
}

const signed = (n) => (n > 0 ? `+${n}` : String(n).replace('-', '−'));

function PriceInput({ price, onSave }) {
  const [draft, setDraft] = useState(String(price));
  const save = () => {
    const n = Math.min(1000, Number(draft) || 0);
    setDraft(String(n));
    if (n !== price) onSave(n);
  };
  return (
    <input
      id="price"
      inputMode="numeric"
      value={draft}
      onChange={(e) => setDraft(e.target.value.replace(/\D/g, '').slice(0, 4))}
      onBlur={save}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  );
}

const Choice = ({ label, value, options, onPick, disabled }) => (
  <fieldset className="choice" disabled={disabled}>
    <legend>{label}</legend>
    <div>
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => onPick(v)}>{text}</button>
      ))}
    </div>
  </fieldset>
);

export default function Lobby({ state, act, leave }) {
  const { you, players, code } = state;
  const origin = useShareOrigin();
  const link = `${origin}/?room=${code}`;
  const text = `Join my Housie game! Room code ${code}\n${link}`;
  const host = players.find((p) => p.host);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      document.getElementById('copy').textContent = 'Copied';
    } catch {
      window.prompt('Copy this link', link);
    }
  };

  return (
    <main className="lobby">
      {state.status === 'ended' && (
        <section className="slip results">
          <h2>Results</h2>
          <dl>
            {state.prizes.map((p) => (
              <div key={p.id} className={p.id.startsWith('full') ? 'grand' : ''}>
                <dt>{p.label}</dt>
                <dd>{p.winners.map((w) => (w.id === you.id ? 'You' : w.name)).join(' & ') || 'Nobody'}{p.coins > 0 && ` · ${p.coins}`}</dd>
              </div>
            ))}
          </dl>
          {state.pool > 0 && (
            <>
              <h2>Coin scores</h2>
              <ol className="scores">
                {[...players].sort((a, b) => b.score - a.score).map((p) => (
                  <li key={p.id}>
                    <span>{p.id === you.id ? 'You' : p.name}</span>
                    <span>{signed(p.change)} this game</span>
                    <b>{signed(p.score)}</b>
                  </li>
                ))}
              </ol>
            </>
          )}
        </section>
      )}

      <section className="room-code">
        <p>Room code</p>
        <strong>{code}</strong>
        <div className="row">
          <a className="btn" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">
            Invite on WhatsApp
          </a>
          <button id="copy" className="btn" onClick={copy}>Copy link</button>
        </div>
        {isLocal && origin !== location.origin && (
          <p className="lan">Friends on this Wi-Fi can open <b>{origin.replace('http://', '')}</b></p>
        )}
      </section>

      <section>
        <h2>{players.length === 1 ? '1 player' : `${players.length} players`}</h2>
        <ul className="players">
          {players.map((p) => (
            <li key={p.id} className={p.online ? '' : 'away'}>
              {p.name}
              {p.id === you.id && ' (you)'}
              {p.host && <em>Host</em>}
              {!p.online && <em>Away</em>}
            </li>
          ))}
        </ul>
      </section>

      <Choice
        label="Tickets per player"
        value={state.ticketsEach}
        options={[1, 2, 3].map((n) => [n, n])}
        onPick={(ticketsEach) => act('options', { ticketsEach })}
        disabled={!you.host}
      />
      <Choice
        label="Next number every"
        value={state.speed}
        options={[6, 8, 10, 15].map((n) => [n, `${n}s`])}
        onPick={(speed) => act('options', { speed })}
        disabled={!you.host}
      />

      <section className="coins-setup">
        <label htmlFor="price">Coins per ticket</label>
        {you.host ? (
          <PriceInput key={state.price} price={state.price} onSave={(price) => act('options', { price })} />
        ) : (
          <b>{state.price || 'Off'}</b>
        )}
        <p>Play coins for scoring only. {you.host && 'Set 0 to turn them off.'}</p>
        {state.nextPool > 0 && (
          <dl>
            {state.prizes.map((p) => (
              <div key={p.id}><dt>{p.label} <small>{p.share}%</small></dt><dd>{p.nextCoins}</dd></div>
            ))}
            <div className="total"><dt>Pool</dt><dd>{state.nextPool}</dd></div>
          </dl>
        )}
      </section>

      {you.host ? (
        <button className="btn primary big" onClick={() => act('start')}>
          {state.status === 'ended' ? 'Play again' : 'Start game'}
        </button>
      ) : (
        <p className="waiting">Waiting for {host?.name ?? 'the host'} to start.</p>
      )}
      <button className="link" onClick={leave}>Leave room</button>
    </main>
  );
}
