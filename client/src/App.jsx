import { useEffect } from 'react';
import { useHousie } from './useHousie.js';
import { unlockVoice } from './voice.js';
import Home from './Home.jsx';
import Lobby from './Lobby.jsx';
import Game from './Game.jsx';

export default function App() {
  const game = useHousie();
  const { state, connected, elsewhere, resuming, toasts } = game;

  useEffect(() => {
    window.addEventListener('pointerup', unlockVoice, { once: true });
    return () => window.removeEventListener('pointerup', unlockVoice);
  }, []);

  let screen;
  if (elsewhere) {
    screen = (
      <main className="home">
        <h1>Playing in another tab</h1>
        <p className="lead">This room is open somewhere else on this phone.</p>
        <button className="btn primary" onClick={() => location.reload()}>Play here instead</button>
      </main>
    );
  } else if (state) {
    screen = state.status === 'playing' ? <Game {...game} /> : <Lobby {...game} />;
  } else if (resuming) {
    screen = <main className="home"><p className="lead">Getting you back to your room…</p></main>;
  } else {
    screen = <Home {...game} />;
  }

  return (
    <>
      {!connected && !elsewhere && <div className="offline" role="status">Connecting…</div>}
      {screen}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>
        ))}
      </div>
    </>
  );
}
