const SESSION_KEY = 'docmeet_active_session_v1';
const USER_PROFILE_KEY = 'docmeet_user_profile_v1';
const HOST_KEYS_STORAGE = 'docmeet_host_keys_v1';
const AI_CONFIG_KEY = 'docmeet_ai_config_v3';
const PREV_AI_CONFIG_KEY = 'docmeet_ai_config_v2';
const LEGACY_AI_CONFIG_KEY = 'docmeet_ai_config_v1';

export const SUMMARY_MODELS = {
  gemini: [
    { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash（預設・旗艦高速整理）' },
    { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite（極速低成本）' },
    { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen（進階深度整理）' },
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash（相容舊版）' },
  ],
  builtin: [{ id: 'builtin', label: '內建智慧規則整理（免 API Key）' }],
  openai: [
    { id: 'gpt-4o-mini', label: 'GPT-4o mini（快速高 CP 值）' },
    { id: 'gpt-4o', label: 'GPT-4o（高精準摘要）' },
    { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini' },
    { id: 'gpt-4.1', label: 'GPT-4.1' },
  ],
  claude: [
    { id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5（中文流暢度極佳）' },
    { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5（高速低成本）' },
    { id: 'claude-opus-4-1', label: 'Claude Opus 4.1（深度分析）' },
  ],
  groq: [
    { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B（Groq 極速）' },
    { id: 'openai/gpt-oss-120b', label: 'GPT-OSS 120B（Groq）' },
  ],
  custom: [],
};

export const TRANSCRIBE_MODELS = {
  gemini: [
    { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash（預設・音檔直轉繁中）' },
    { id: 'gemini-3.5-transcribe', label: 'Gemini 3.5 Transcribe（語音專用轉錄）' },
    { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite（極速低成本）' },
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash（相容舊版）' },
  ],
  openai: [
    { id: 'whisper-1', label: 'Whisper-1（經典多語轉錄＋時間戳）' },
    { id: 'gpt-4o-mini-transcribe', label: 'GPT-4o mini Transcribe' },
    { id: 'gpt-4o-transcribe', label: 'GPT-4o Transcribe' },
  ],
  groq: [
    { id: 'whisper-large-v3-turbo', label: 'Whisper Large v3 Turbo（超快免費額度高）' },
    { id: 'whisper-large-v3', label: 'Whisper Large v3（高準確度）' },
  ],
  custom: [{ id: 'whisper-1', label: '自訂 Whisper 相容模型' }],
};

export const PROVIDER_LABELS = {
  gemini: 'Google Gemini',
  builtin: '內建智慧整理',
  openai: 'OpenAI',
  claude: 'Anthropic Claude',
  groq: 'Groq',
  custom: '自訂端點',
};

export function defaultAiConfig() {
  return {
    summaryProvider: 'gemini',
    summaryModel: 'gemini-3.8-flash',
    transcribeProvider: 'gemini',
    transcribeModel: 'gemini-3.8-flash',
    keys: {
      gemini: '',
      openai: '',
      claude: '',
      groq: '',
      custom: '',
    },
    customBaseUrl: '',
  };
}

export function saveUserProfile({ department, name }) {
  try {
    localStorage.setItem(
      USER_PROFILE_KEY,
      JSON.stringify({
        department: String(department || '').trim(),
        name: String(name || '').trim(),
      }),
    );
  } catch {
    // ignore private browsing quota errors
  }
}

export function loadUserProfile() {
  try {
    const raw = localStorage.getItem(USER_PROFILE_KEY);
    if (!raw) return { department: '', name: '' };
    const parsed = JSON.parse(raw);
    return {
      department: String(parsed?.department || ''),
      name: String(parsed?.name || ''),
    };
  } catch {
    return { department: '', name: '' };
  }
}

export function saveHostKey(roomCode, hostKey) {
  if (!roomCode || !hostKey) return;
  try {
    const map = JSON.parse(localStorage.getItem(HOST_KEYS_STORAGE) || '{}');
    map[String(roomCode).toUpperCase()] = hostKey;
    // Keep only the latest 30 rooms
    const keys = Object.keys(map);
    if (keys.length > 30) {
      delete map[keys[0]];
    }
    localStorage.setItem(HOST_KEYS_STORAGE, JSON.stringify(map));
  } catch {
    // ignore
  }
}

export function loadHostKey(roomCode) {
  if (!roomCode) return '';
  try {
    const map = JSON.parse(localStorage.getItem(HOST_KEYS_STORAGE) || '{}');
    return String(map[String(roomCode).toUpperCase()] || '');
  } catch {
    return '';
  }
}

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
  const base = defaultAiConfig();
  try {
    const raw = sessionStorage.getItem(AI_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        ...base,
        ...parsed,
        keys: { ...base.keys, ...(parsed.keys || {}) },
      };
    }
    const prevRaw = sessionStorage.getItem(PREV_AI_CONFIG_KEY);
    if (prevRaw) {
      const prev = JSON.parse(prevRaw);
      return {
        ...base,
        keys: { ...base.keys, ...(prev.keys || {}) },
        customBaseUrl: prev.customBaseUrl || '',
      };
    }
    const legacyRaw = sessionStorage.getItem(LEGACY_AI_CONFIG_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw);
      return {
        ...base,
        keys: {
          ...base.keys,
          gemini: legacy.geminiKey || '',
          openai: legacy.openaiKey || '',
        },
      };
    }
  } catch {
    // ignore
  }
  return base;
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

export async function fetchRtcConfig(token) {
  const res = await fetch('/api/rtc-config', {
    headers: { Authorization: `Bearer ${token}` },
  });
  return parseJsonResponse(res);
}

export async function createRoom({ title, password, department, name, isListed = true }) {
  const res = await fetch('/api/rooms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, password, department, name, isListed }),
  });
  const data = await parseJsonResponse(res);
  if (data?.room?.code && data?.hostKey) {
    saveHostKey(data.room.code, data.hostKey);
  }
  return data;
}

export async function deleteRoom(code, token) {
  const res = await fetch(`/api/rooms/${encodeURIComponent(code)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  return parseJsonResponse(res);
}

export async function joinRoom({ code, password, department, name }) {
  const cleanCode = code.trim().toUpperCase();
  const hostKey = loadHostKey(cleanCode);
  const res = await fetch(`/api/rooms/${encodeURIComponent(cleanCode)}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password, department, name, hostKey }),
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

export async function deleteDocumentFile(code, token, documentId) {
  const res = await fetch(
    `/api/rooms/${encodeURIComponent(code)}/documents/${encodeURIComponent(documentId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  return parseJsonResponse(res);
}

export async function addCloudEmbedDocument(code, token, { url, title }) {
  const res = await fetch(`/api/rooms/${encodeURIComponent(code)}/documents/link`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ url, title }),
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

export async function transcribeRecording(
  code,
  token,
  recordingId,
  { provider, model, apiKey, baseUrl },
) {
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
      body: JSON.stringify({ provider, model, apiKey, baseUrl }),
    },
  );
  return parseJsonResponse(res);
}

export async function summarizeMeeting(
  code,
  token,
  { provider, model, apiKey, baseUrl },
) {
  const res = await fetch(`/api/rooms/${encodeURIComponent(code)}/summarize`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ provider, model, apiKey, baseUrl }),
  });
  return parseJsonResponse(res);
}

export async function testAiConnectionApi(
  token,
  { provider, model, apiKey, baseUrl },
) {
  const res = await fetch('/api/ai/test', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ provider, model, apiKey, baseUrl }),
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
