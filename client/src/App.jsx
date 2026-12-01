import { useCallback, useEffect, useState } from 'react';
import Lobby from './components/Lobby.jsx';
import MeetingRoom from './components/MeetingRoom.jsx';
import { loadSession, saveSession } from './utils/api.js';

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
    return <MeetingRoom session={session} onLeave={handleLeaveRoom} />;
  }

  return <Lobby initialRoomCode={inviteCode} onEnterRoom={handleEnterRoom} />;
}
