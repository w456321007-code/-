const SESSION_KEY = 'docmeet_active_session_v1';
const AI_CONFIG_KEY = 'docmeet_ai_config_v2';
const LEGACY_AI_CONFIG_KEY = 'docmeet_ai_config_v1';

export const SUMMARY_MODELS = {
  builtin: [{ id: 'builtin', label: '內建智慧規則整理（免 API Key）' }],
  gemini: [
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash（快速高 CP 值）' },
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro（深度推理整理）' },
    { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
  ],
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
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash（音檔直轉繁中）' },
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro（高精準音檔轉錄）' },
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
  builtin: '內建智慧整理',
  gemini: 'Google Gemini',
  openai: 'OpenAI',
  claude: 'Anthropic Claude',
  groq: 'Groq',
  custom: '自訂端點',
};

export function defaultAiConfig() {
  return {
    summaryProvider: 'builtin',
    summaryModel: 'builtin',
    transcribeProvider: 'gemini',
    transcribeModel: 'gemini-2.5-flash',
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
    // Migrate legacy v1 config cleanly
    const legacyRaw = sessionStorage.getItem(LEGACY_AI_CONFIG_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw);
      const sp = legacy.provider || 'builtin';
      return {
        ...base,
        summaryProvider: sp,
        summaryModel: SUMMARY_MODELS[sp]?.[0]?.id || 'builtin',
        transcribeProvider: sp === 'openai' ? 'openai' : 'gemini',
        transcribeModel: sp === 'openai' ? 'whisper-1' : 'gemini-2.5-flash',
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

export async function createRoom({ title, password, department, name, isListed = true }) {
  const res = await fetch('/api/rooms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, password, department, name, isListed }),
  });
  return parseJsonResponse(res);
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

export function documentFileUrl(id, token) {
  return `/api/files/documents/${encodeURIComponent(id)}?token=${encodeURIComponent(token)}`;
}

export function recordingFileUrl(id, token) {
  return `/api/files/recordings/${encodeURIComponent(id)}?token=${encodeURIComponent(token)}`;
}

export function exportMarkdownUrl(code, token) {
  return `/api/rooms/${encodeURIComponent(code)}/export?token=${encodeURIComponent(token)}`;
}
