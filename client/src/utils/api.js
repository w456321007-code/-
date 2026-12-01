const SESSION_KEY = 'docmeet_active_session_v1';
const AI_CONFIG_KEY = 'docmeet_ai_config_v1';

export function saveSession(session) {
  if (!session) {
    sessionStorage.removeItem(SESSION_KEY);
    return;
  }
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function loadSession() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveAiConfig(config) {
  sessionStorage.setItem(AI_CONFIG_KEY, JSON.stringify(config));
}

export function loadAiConfig() {
  try {
    const raw = sessionStorage.getItem(AI_CONFIG_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  return { provider: 'builtin', geminiKey: '', openaiKey: '' };
}

async function parseJsonResponse(res) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `請求失敗 (${res.status})`);
  }
  return data;
}

export async function fetchRecentRooms() {
  const res = await fetch('/api/rooms/recent');
  return parseJsonResponse(res);
}

export async function createRoom({ title, password, department, name }) {
  const res = await fetch('/api/rooms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, password, department, name }),
  });
  return parseJsonResponse(res);
}

export async function joinRoom({ code, password, department, name }) {
  const cleanCode = code.trim().toUpperCase();
  const res = await fetch(`/api/rooms/${encodeURIComponent(cleanCode)}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password, department, name }),
  });
  return parseJsonResponse(res);
}

export async function fetchRoomState(code, token) {
  const res = await fetch(`/api/rooms/${encodeURIComponent(code)}/state`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return parseJsonResponse(res);
}

export async function uploadDocumentFile(code, token, file) {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(`/api/rooms/${encodeURIComponent(code)}/documents`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  return parseJsonResponse(res);
}

export async function uploadRecordingBlob(code, token, blob, filename, durationSec) {
  const form = new FormData();
  form.append('audio', blob, filename);
  form.append('durationSec', String(durationSec || 0));
  const res = await fetch(`/api/rooms/${encodeURIComponent(code)}/recordings`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  return parseJsonResponse(res);
}

export async function transcribeRecording(code, token, recordingId, { provider, apiKey }) {
  const res = await fetch(
    `/api/rooms/${encodeURIComponent(code)}/recordings/${encodeURIComponent(
      recordingId,
    )}/transcribe`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ provider, apiKey }),
    },
  );
  return parseJsonResponse(res);
}

export async function summarizeMeeting(code, token, { provider, apiKey }) {
  const res = await fetch(`/api/rooms/${encodeURIComponent(code)}/summarize`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ provider, apiKey }),
  });
  return parseJsonResponse(res);
}

export function documentFileUrl(id, token) {
  return `/api/files/documents/${encodeURIComponent(id)}?token=${encodeURIComponent(token)}`;
}

export function recordingFileUrl(id, token) {
  return `/api/files/recordings/${encodeURIComponent(id)}?token=${encodeURIComponent(token)}`;
}

export function exportMarkdownUrl(code, token) {
  return `/api/rooms/${encodeURIComponent(code)}/export?token=${encodeURIComponent(token)}`;
}
