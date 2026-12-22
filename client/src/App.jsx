import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import Lobby from './components/Lobby.jsx';
import { loadSession, saveSession } from './utils/api.js';

const MeetingRoom = lazy(() => import('./components/MeetingRoom.jsx'));

function getRoomCodeFromUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    return (params.get('room') || '').trim().toUpperCase();
  } catch {
    return '';
  }
}

export default function App() {
  const [inviteCode, setInviteCode] = useState(() => getRoomCodeFromUrl());
  const [session, setSession] = useState(() => {
    const saved = loadSession();
    const urlCode = getRoomCodeFromUrl();
    // If opened via invite link for a different room, show Lobby to authenticate
    if (urlCode && saved?.room?.code && saved.room.code !== urlCode) {
      return null;
    }
    return saved;
  });

  useEffect(() => {
    const onPop = () => setInviteCode(getRoomCodeFromUrl());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const handleEnterRoom = useCallback((authResult) => {
    saveSession(authResult);
    setSession(authResult);
    const nextUrl = `${window.location.pathname}?room=${encodeURIComponent(
      authResult.room.code,
    )}`;
    window.history.replaceState(null, '', nextUrl);
  }, []);

  const handleLeaveRoom = useCallback(() => {
    saveSession(null);
    setSession(null);
    window.history.replaceState(null, '', window.location.pathname);
    setInviteCode('');
  }, []);

  if (session?.token && session?.room?.code) {
    return (
      <ErrorBoundary>
        <Suspense
          fallback={
            <div
              style={{
                height: '100vh',
                display: 'grid',
                placeItems: 'center',
                color: 'var(--ink-secondary)',
                fontSize: 14,
              }}
            >
              正在載入會議同步室...
            </div>
          }
        >
          <MeetingRoom session={session} onLeave={handleLeaveRoom} />
        </Suspense>
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <Lobby initialRoomCode={inviteCode} onEnterRoom={handleEnterRoom} />
    </ErrorBoundary>
  );
}
