import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { load, save } from './storage.js';

// Vercel serves the socket from /api/socket-io; the other hosts accept any path.
const socket = io({
  path: '/api/socket-io',
  addTrailingSlash: false,
  autoConnect: false,
  transports: ['websocket'],
  reconnectionDelay: 300,
});

function ask(event, data = {}) {
  if (!socket.connected) return Promise.resolve({ error: 'Reconnecting. Try again in a moment.' });
  return new Promise((resolve) =>
    socket.timeout(8000).emit(event, data, (err, res) =>
      resolve(err ? { error: 'The server did not reply. Try again.' } : res)
    )
  );
}

export function useHousie() {
  const [connected, setConnected] = useState(false);
  const [elsewhere, setElsewhere] = useState(false);
  const [resuming, setResuming] = useState(() => Boolean(load('session')));
  const [state, setState] = useState(null);
  const [marks, setMarks] = useState(() => new Set());
  const [toasts, setToasts] = useState([]);
  const ticketsKey = useRef(null);

  const toast = useCallback((text, kind = 'info') => {
    const id = Math.random();
    setToasts((list) => [...list.slice(-2), { id, text, kind }]);
    setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), 4000);
  }, []);

  useEffect(() => {
    const onConnect = async () => {
      setConnected(true);
      ticketsKey.current = null; // take marks from the server once after every (re)connect
      const session = load('session');
      const invited = new URLSearchParams(location.search).get('room')?.toUpperCase();
      if (session && (!invited || invited === session.code)) {
        const res = await ask('resume', session);
        if (res.closed) {
          save('session', null);
          setState(null);
          toast(res.error);
        } else if (res.error) {
          toast(res.error, 'error');
          if (socket.connected) setTimeout(onConnect, 2000); // the room may still be there
        }
      }
      setResuming(false);
    };
    const onDisconnect = (reason) => {
      setConnected(false);
      if (reason === 'io server disconnect') setElsewhere(true);
    };
    const onState = (next) => {
      const key = JSON.stringify(next.you.tickets);
      if (key !== ticketsKey.current) {
        ticketsKey.current = key;
        setMarks(new Set(next.you.marks));
      }
      setState(next);
    };
    const onNotice = (n) => toast(n.text, n.kind);

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('state', onState);
    socket.on('notice', onNotice);
    socket.connect();
    return () => {
      socket.off();
      socket.disconnect();
    };
  }, [toast]);

  // Sends an action and shows the reason if the server refuses it.
  const act = useCallback(
    async (event, data) => {
      const res = await ask(event, data);
      if (res.error) toast(res.error, 'error');
      return res;
    },
    [toast]
  );

  const enter = useCallback(
    async (event, data) => {
      const res = await act(event, data);
      if (res.ok) {
        save('session', { code: res.code, token: res.token });
        save('name', data.name);
        history.replaceState(null, '', `?room=${res.code}`);
      }
      return res;
    },
    [act]
  );

  const leave = useCallback(async () => {
    const res = await act('leave');
    if (res.error) return;
    save('session', null);
    history.replaceState(null, '', location.pathname);
    ticketsKey.current = null;
    setState(null);
  }, [act]);

  const toggleMark = useCallback(
    async (number, on) => {
      const change = (add) =>
        setMarks((old) => {
          const next = new Set(old);
          if (add) next.add(number);
          else next.delete(number);
          return next;
        });
      change(on);
      const res = await act('mark', { number, on });
      if (res.error) change(!on);
    },
    [act]
  );

  return { connected, elsewhere, resuming, state, marks, toasts, act, enter, leave, toggleMark };
}
