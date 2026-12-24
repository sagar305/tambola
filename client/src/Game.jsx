import { useEffect, useMemo, useRef, useState } from 'react';
import { VOICES, callNumber, hindiVoiceMissing, hindiWord } from './voice.js';
import { load, save } from './storage.js';

const PAPERS = ['pink', 'green', 'blue'];

function Ticket({ rows, marks, onMark, paper, number }) {
  return (
    <div className={`ticket ${paper}`} role="group" aria-label={`Ticket ${number}`}>
      {rows.flatMap((row, r) =>
        row.map((n, c) =>
          n === null ? (
            <span key={`${r}-${c}`} className="cell blank" />
          ) : (
            <button
              key={`${r}-${c}`}
              className="cell"
              aria-pressed={marks.has(n)}
              onClick={() => onMark(n, !marks.has(n))}
            >
              {n}
            </button>
          )
        )
      )}
    </div>
  );
}

// Shrinks until the next number. Restarts only on a new call or a resume, not on every update.
function Countdown({ state }) {
  const key = `${state.called.length}-${state.paused}`;
  const { from, ms } = useMemo(
    () => ({ ms: state.msToNext ?? 0, from: Math.min(1, (state.msToNext ?? 0) / (state.speed * 1000)) }),
    [key] // eslint-disable-line react-hooks/exhaustive-deps
  );
  if (state.paused) return <p className="paused">Paused by the host</p>;
  return (
    <div className="countdown" aria-hidden="true">
      <i key={key} style={{ '--from': from, animationDuration: `${ms}ms` }} />
    </div>
  );
}

function useWakeLock() {
  useEffect(() => {
    let lock;
    const request = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        lock = await navigator.wakeLock?.request('screen');
      } catch {
        /* low battery or unsupported: the screen may dim */
      }
    };
    request();
    document.addEventListener('visibilitychange', request);
    return () => {
      document.removeEventListener('visibilitychange', request);
      lock?.release();
    };
  }, []);
}

export default function Game({ state, marks, act, leave, toggleMark }) {
  const { you, called } = state;
  const [voice, setVoice] = useState(() => load('voice') ?? 'both');
  const [noHindi, setNoHindi] = useState(hindiVoiceMissing);
  const spoken = useRef(called.length);
  const last = called.at(-1);
  useWakeLock();

  useEffect(() => {
    if (called.length > spoken.current) callNumber(last, voice);
    spoken.current = called.length;
    setNoHindi(hindiVoiceMissing());
  }, [called.length, last, voice]);

  useEffect(() => () => window.speechSynthesis?.cancel(), []);

  const pickVoice = (id) => {
    setVoice(id);
    save('voice', id);
    window.speechSynthesis?.cancel();
  };

  return (
    <main className="game">
      <header>
        <span className="room">Room {state.code}</span>
        <select aria-label="Caller voice" value={voice} onChange={(e) => pickVoice(e.target.value)}>
          {VOICES.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
        </select>
      </header>

      <section className="caller">
        <div className="coin" key={called.length} aria-live="assertive">{last ?? '–'}</div>
        <div className="said">
          <p className="word" lang={last ? 'hi' : 'en'}>{last ? hindiWord(last) : 'Get ready'}</p>
          <p className="recent">
            {called.length > 1 ? (
              <>Before: {called.slice(-5, -1).reverse().join(', ')}</>
            ) : 'Tap a number on your ticket when it’s called'}
          </p>
          <Countdown state={state} />
        </div>
      </section>
      {noHindi && (voice === 'both' || voice === 'hi') && (
        <p className="hint">This phone has no Hindi voice installed, so Hindi calls may stay silent.</p>
      )}

      {you.tickets.length ? (
        <>
          <section className="tickets">
            {you.tickets.map((t, i) => (
              <Ticket key={i} number={i + 1} rows={t} marks={marks} onMark={toggleMark} paper={PAPERS[i]} />
            ))}
          </section>
          <section className="claims" aria-label="Claim a prize">
            {state.prizes.map((p) => {
              const mine = p.winners.some((w) => w.id === you.id);
              const names = p.winners.map((w) => (w.id === you.id ? 'You' : w.name)).join(' & ');
              return (
                <button
                  key={p.id}
                  className={`claim ${mine ? 'mine' : ''}`}
                  disabled={!p.open || mine}
                  onClick={() => act('claim', { prize: p.id })}
                >
                  <b>{p.label}</b>
                  <span>{names || (p.coins ? `${p.coins} coins` : 'Claim')}</span>
                </button>
              );
            })}
          </section>
        </>
      ) : (
        <p className="waiting">This game had already started. You get a ticket in the next one.</p>
      )}

      <details className="board">
        <summary>All called numbers ({called.length} of 90)</summary>
        <div>
          {Array.from({ length: 90 }, (_, i) => i + 1).map((n) => (
            <span key={n} className={called.includes(n) ? 'on' : ''}>{n}</span>
          ))}
        </div>
      </details>

      {you.host && (
        <section className="host" aria-label="Host controls">
          <button className="btn" onClick={() => act('pause', { paused: !state.paused })}>
            {state.paused ? 'Resume' : 'Pause'}
          </button>
          <select
            aria-label="Calling speed"
            value={state.speed}
            onChange={(e) => act('options', { speed: Number(e.target.value) })}
          >
            {[6, 8, 10, 15].map((s) => <option key={s} value={s}>Every {s}s</option>)}
          </select>
          <button className="btn" onClick={() => window.confirm('End this game for everyone?') && act('end')}>
            End game
          </button>
        </section>
      )}
      <button
        className="link"
        onClick={() => window.confirm('Leave the room? You will lose your tickets.') && leave()}
      >
        Leave room
      </button>
    </main>
  );
}
