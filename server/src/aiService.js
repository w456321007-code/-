import fs from 'node:fs';

function formatClock(ms) {
  const d = new Date(ms);
  return d.toLocaleTimeString('zh-TW', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function buildTranscriptPlainText(transcripts) {
  return transcripts
    .map(
      (t) =>
        `[${formatClock(t.timestampMs)}] [${t.speakerDepartment}] ${t.speakerName}${
          t.tag === 'decision' ? ' (決議)' : t.tag === 'action' ? ' (待辦)' : ''
        }：${t.text}`,
    )
    .join('\n');
}

function computeDepartmentStats(transcripts) {
  const deptCount = new Map();
  for (const t of transcripts) {
    const d = t.speakerDepartment || '未填寫單位';
    deptCount.set(d, (deptCount.get(d) || 0) + 1);
  }
  return Array.from(deptCount.entries()).map(([department, count]) => ({
    department,
    count,
  }));
}

function renderSummaryMarkdown(room, result, participants) {
  const lines = [
    `# ${room.title} — 會議重點整理`,
    '',
    `- **會議代碼**：\`${room.code}\``,
    `- **主持人**：[${room.host_department}] ${room.host_name}`,
    `- **整理引擎**：${result.engineLabel || '內建整理'}`,
    `- **整理時間**：${new Date().toLocaleString('zh-TW', { hour12: false })}`,
    `- **與會單位與成員**：${
      participants.length > 0
        ? participants.map((p) => `[${p.department}] ${p.name}`).join('、')
        : `[${room.host_department}] ${room.host_name}`
    }`,
    '',
    '## 一、會議摘要',
    result.summary || '尚無摘要內容。',
    '',
    '## 二、討論重點',
    ...(result.keyPoints?.length
      ? result.keyPoints.map((p) => `- ${p}`)
      : ['- 目前尚無重點項目']),
    '',
    '## 三、決議事項',
    ...(result.decisions?.length
      ? result.decisions.map((d) => `- ${d}`)
      : ['- 本次會議尚未記錄明確決議']),
    '',
    '## 四、待辦清單（Action Items）',
    ...(result.actionItems?.length
      ? result.actionItems.map(
          (a) =>
            `- [ ] ${a.task}${a.owner ? `（負責：${a.owner}）` : ''}${
              a.due ? ` — 預計：${a.due}` : ''
            }`,
        )
      : ['- 本次會議尚無待辦追蹤事項']),
  ];
  return lines.join('\n');
}

function extractJsonBlock(rawText) {
  const trimmed = (rawText || '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    // Try extracting the outermost JSON object or array
    const objStart = candidate.indexOf('{');
    const objEnd = candidate.lastIndexOf('}');
    if (objStart !== -1 && objEnd > objStart) {
      return JSON.parse(candidate.slice(objStart, objEnd + 1));
    }
    const arrStart = candidate.indexOf('[');
    const arrEnd = candidate.lastIndexOf(']');
    if (arrStart !== -1 && arrEnd > arrStart) {
      return JSON.parse(candidate.slice(arrStart, arrEnd + 1));
    }
    throw new Error('模型回傳格式非有效 JSON，請改換其他模型或重試。');
  }
}

function buildMeetingPrompt({ room, transcripts, notes, participants }) {
  const transcriptText = buildTranscriptPlainText(transcripts) || '（目前無逐字稿）';
  return `你是專業的繁體中文會議秘書。請根據以下會議資訊、共筆筆記與逐字稿，整理成精煉且結構化的會議紀錄。
必須只回傳純 JSON 物件（不要加上多餘解釋文字），欄位格式如下：
{
  "summary": "2-4 句完整的會議總結",
  "keyPoints": ["重點1（附發言單位或脈絡）", "重點2"],
  "decisions": ["決議1", "決議2"],
  "actionItems": [{"task": "具體待辦內容", "owner": "[單位] 負責人", "due": "期限或待確認"}]
}

會議名稱：${room.title}
與會成員：${participants.map((p) => `[${p.department}] ${p.name}`).join('、')}

【共筆筆記】
${notes || '（無）'}

【會議逐字稿】
${transcriptText}`;
}

function finalizeResult({ room, transcripts, participants, parsed, engineLabel }) {
  const result = {
    engineLabel,
    summary: parsed.summary || '',
    keyPoints: Array.isArray(parsed.keyPoints) ? parsed.keyPoints : [],
    decisions: Array.isArray(parsed.decisions) ? parsed.decisions : [],
    actionItems: Array.isArray(parsed.actionItems) ? parsed.actionItems : [],
    departmentStats: computeDepartmentStats(transcripts),
  };
  result.markdown = renderSummaryMarkdown(room, result, participants);
  return result;
}

function organizeWithBuiltin({ room, transcripts, notes, participants }) {
  const decisionRegex = /(決議|決定|結論|確認採用|定案|同意|共識|拍板|approved|decided)/i;
  const actionRegex = /(負責|待辦|處理|準備|補上|提交|追蹤|下週|明天|週[一二三四五六日]|前完成|action|todo|follow up)/i;

  const decisions = [];
  const actionItems = [];
  const keyPoints = [];

  for (const item of transcripts) {
    const dept = item.speakerDepartment || '未填寫單位';
    const speaker = `[${dept}] ${item.speakerName}`;
    const trimmed = item.text.trim();
    if (!trimmed) continue;

    if (item.tag === 'decision' || decisionRegex.test(trimmed)) {
      decisions.push(`${trimmed}（${speaker}）`);
    }
    if (item.tag === 'action' || actionRegex.test(trimmed)) {
      const dueMatch = trimmed.match(/(明天|後天|本週[一二三四五六日]?|下週[一二三四五六日]?|\d{1,2}[\/月]\d{1,2}日?前?)/);
      actionItems.push({
        task: trimmed,
        owner: speaker,
        due: dueMatch ? dueMatch[0] : '待確認',
      });
    }
    if (trimmed.length >= 10) {
      keyPoints.push(`${speaker}：${trimmed}`);
    }
  }

  if (notes && notes.trim()) {
    const noteLines = notes
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.startsWith('- ') || l.startsWith('* '));
    for (const line of noteLines.slice(0, 6)) {
      const clean = line.replace(/^[-*]\s+/, '').trim();
      if (clean && !clean.startsWith('（') && !keyPoints.some((k) => k.includes(clean))) {
        keyPoints.push(`共筆摘錄：${clean}`);
      }
    }
  }

  const departmentStats = computeDepartmentStats(transcripts);
  const uniqueDepts = departmentStats.map((d) => d.department);
  const summary =
    transcripts.length === 0
      ? `本次「${room.title}」目前尚未累積語音逐字稿，已整合現有共筆筆記內容。建議開啟即時語音辨識或上傳會議錄音檔後再重新整理。`
      : `本次「${room.title}」共有 ${uniqueDepts.length} 個單位（${uniqueDepts.join(
          '、',
        )}）參與發言，共收錄 ${transcripts.length} 筆逐字稿紀錄，歸納出 ${
          decisions.length
        } 項決議與 ${actionItems.length} 項待辦追蹤事項。`;

  return finalizeResult({
    room,
    transcripts,
    participants,
    engineLabel: '內建智慧規則整理（免 API Key）',
    parsed: {
      summary,
      keyPoints: keyPoints.slice(0, 10),
      decisions: decisions.slice(0, 10),
      actionItems: actionItems.slice(0, 10),
    },
  });
}

async function organizeWithGemini({ room, transcripts, notes, participants, apiKey, model }) {
  const key = apiKey || process.env.GEMINI_API_KEY;
  if (!key) {
    throw new Error('尚未設定 Gemini API Key，請於「AI 設定」填入或於伺服器環境變數設定。');
  }
  const resolvedModel = (model || 'gemini-3.8-flash').trim();
  const prompt = buildMeetingPrompt({ room, transcripts, notes, participants });

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    resolvedModel,
  )}:generateContent?key=${encodeURIComponent(key)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
      },
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini (${resolvedModel}) 呼叫失敗 (${res.status})：${errText.slice(0, 200)}`);
  }
  const json = await res.json();
  const text = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const parsed = extractJsonBlock(text);
  return finalizeResult({
    room,
    transcripts,
    participants,
    parsed,
    engineLabel: `Google Gemini · ${resolvedModel}`,
  });
}

async function organizeWithOpenAICompatible({
  room,
  transcripts,
  notes,
  participants,
  apiKey,
  model,
  baseUrl,
  providerLabel,
  requireKey = true,
}) {
  if (requireKey && !apiKey) {
    throw new Error(`尚未設定 ${providerLabel} API Key，請於「AI 設定」填入或於伺服器環境變數設定。`);
  }
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const prompt = buildMeetingPrompt({ room, transcripts, notes, participants });
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const body = {
    model,
    temperature: 0.2,
    messages: [
      {
        role: 'system',
        content:
          '你是專業的繁體中文會議秘書。請只輸出純 JSON：{"summary": string, "keyPoints": string[], "decisions": string[], "actionItems": [{"task": string, "owner": string, "due": string}]}',
      },
      { role: 'user', content: prompt },
    ],
  };

  // Standard OpenAI / Groq endpoints reliably support json_object response_format
  if (providerLabel === 'OpenAI' || providerLabel === 'Groq') {
    body.response_format = { type: 'json_object' };
  }

  const res = await fetch(`${cleanBase}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`${providerLabel} (${model}) 呼叫失敗 (${res.status})：${errText.slice(0, 200)}`);
  }
  const json = await res.json();
  const content = json?.choices?.[0]?.message?.content || '{}';
  const parsed = extractJsonBlock(content);
  return finalizeResult({
    room,
    transcripts,
    participants,
    parsed,
    engineLabel: `${providerLabel} · ${model}`,
  });
}

async function organizeWithClaude({ room, transcripts, notes, participants, apiKey, model }) {
  const key = apiKey || process.env.ANTHROPIC_API_KEY;
  if (!key) {
    throw new Error('尚未設定 Anthropic Claude API Key，請於「AI 設定」填入或於伺服器環境變數設定。');
  }
  const resolvedModel = (model || 'claude-sonnet-4-5').trim();
  const prompt = buildMeetingPrompt({ room, transcripts, notes, participants });

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: resolvedModel,
      max_tokens: 2048,
      temperature: 0.2,
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Claude (${resolvedModel}) 呼叫失敗 (${res.status})：${errText.slice(0, 200)}`);
  }
  const json = await res.json();
  const text = json?.content?.find((c) => c.type === 'text')?.text || '{}';
  const parsed = extractJsonBlock(text);
  return finalizeResult({
    room,
    transcripts,
    participants,
    parsed,
    engineLabel: `Anthropic Claude · ${resolvedModel}`,
  });
}

export async function organizeMeeting({
  room,
  transcripts,
  notes,
  participants,
  provider = 'builtin',
  model,
  apiKey,
  baseUrl,
}) {
  if (provider === 'gemini') {
    return organizeWithGemini({ room, transcripts, notes, participants, apiKey, model });
  }
  if (provider === 'openai') {
    return organizeWithOpenAICompatible({
      room,
      transcripts,
      notes,
      participants,
      apiKey: apiKey || process.env.OPENAI_API_KEY,
      model: (model || 'gpt-4o-mini').trim(),
      baseUrl: 'https://api.openai.com/v1',
      providerLabel: 'OpenAI',
    });
  }
  if (provider === 'claude') {
    return organizeWithClaude({ room, transcripts, notes, participants, apiKey, model });
  }
  if (provider === 'groq') {
    return organizeWithOpenAICompatible({
      room,
      transcripts,
      notes,
      participants,
      apiKey: apiKey || process.env.GROQ_API_KEY,
      model: (model || 'llama-3.3-70b-versatile').trim(),
      baseUrl: 'https://api.groq.com/openai/v1',
      providerLabel: 'Groq',
    });
  }
  if (provider === 'custom') {
    const resolvedBase = (baseUrl || process.env.CUSTOM_AI_BASE_URL || '').trim();
    const resolvedModel = (model || process.env.CUSTOM_AI_MODEL || '').trim();
    if (!resolvedBase) {
      throw new Error('請在「AI 設定」中填入自訂端點 Base URL（例如 https://openrouter.ai/api/v1）。');
    }
    if (!resolvedModel) {
      throw new Error('請在「AI 設定」中填入自訂模型名稱。');
    }
    return organizeWithOpenAICompatible({
      room,
      transcripts,
      notes,
      participants,
      apiKey: apiKey || process.env.CUSTOM_AI_API_KEY || '',
      model: resolvedModel,
      baseUrl: resolvedBase,
      providerLabel: '自訂模型',
      requireKey: false,
    });
  }
  return organizeWithBuiltin({ room, transcripts, notes, participants });
}

async function transcribeWithOpenAICompatible({
  audioBuffer,
  mimeType,
  originalName,
  apiKey,
  model,
  baseUrl,
  providerLabel,
  requireKey = true,
}) {
  if (requireKey && !apiKey) {
    throw new Error(`請在「AI 設定」中填入 ${providerLabel} API Key 才能轉錄錄音檔。`);
  }
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const cleanMime = (mimeType || 'audio/mp4').split(';')[0].trim();
  const form = new FormData();
  const blob = new Blob([audioBuffer], { type: cleanMime });
  form.append('file', blob, originalName || 'recording.mp4');
  form.append('model', model);
  form.append('language', 'zh');
  if (model === 'whisper-1' || model.startsWith('whisper-')) {
    form.append('response_format', 'verbose_json');
  } else {
    form.append('response_format', 'json');
  }

  const headers = {};
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const res = await fetch(`${cleanBase}/audio/transcriptions`, {
    method: 'POST',
    headers,
    body: form,
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`${providerLabel} (${model}) 轉錄失敗 (${res.status})：${errText.slice(0, 200)}`);
  }
  const json = await res.json();
  if (Array.isArray(json.segments) && json.segments.length > 0) {
    return json.segments
      .map((s) => ({
        text: (s.text || '').trim(),
        offsetSec: Number(s.start || 0),
      }))
      .filter((s) => s.text.length > 0);
  }
  return json.text ? [{ text: json.text.trim(), offsetSec: 0 }] : [];
}

export async function transcribeRecordingFile({
  filePath,
  mimeType,
  originalName,
  provider,
  model,
  apiKey,
  baseUrl,
}) {
  const resolvedProvider =
    provider ||
    (process.env.GEMINI_API_KEY
      ? 'gemini'
      : process.env.OPENAI_API_KEY
        ? 'openai'
        : process.env.GROQ_API_KEY
          ? 'groq'
          : '');

  if (!resolvedProvider || resolvedProvider === 'builtin' || resolvedProvider === 'claude') {
    throw new Error(
      '錄音檔雲端轉錄請在「AI 設定 → 錄音轉逐字稿模型」選擇 Gemini、OpenAI、Groq 或自訂 Whisper 端點。',
    );
  }

  const audioBuffer = fs.readFileSync(filePath);

  if (resolvedProvider === 'openai') {
    return transcribeWithOpenAICompatible({
      audioBuffer,
      mimeType,
      originalName,
      apiKey: apiKey || process.env.OPENAI_API_KEY,
      model: (model || 'whisper-1').trim(),
      baseUrl: 'https://api.openai.com/v1',
      providerLabel: 'OpenAI',
    });
  }

  if (resolvedProvider === 'groq') {
    return transcribeWithOpenAICompatible({
      audioBuffer,
      mimeType,
      originalName,
      apiKey: apiKey || process.env.GROQ_API_KEY,
      model: (model || 'whisper-large-v3-turbo').trim(),
      baseUrl: 'https://api.groq.com/openai/v1',
      providerLabel: 'Groq',
    });
  }

  if (resolvedProvider === 'custom') {
    const resolvedBase = (baseUrl || process.env.CUSTOM_AI_BASE_URL || '').trim();
    const resolvedModel = (model || 'whisper-1').trim();
    if (!resolvedBase) {
      throw new Error('請在「AI 設定」中填入自訂端點 Base URL。');
    }
    return transcribeWithOpenAICompatible({
      audioBuffer,
      mimeType,
      originalName,
      apiKey: apiKey || process.env.CUSTOM_AI_API_KEY || '',
      model: resolvedModel,
      baseUrl: resolvedBase,
      providerLabel: '自訂語音端點',
      requireKey: false,
    });
  }

  if (resolvedProvider === 'gemini') {
    const key = apiKey || process.env.GEMINI_API_KEY;
    if (!key) throw new Error('請在「AI 設定」中填入 Gemini API Key 才能使用 Gemini 轉錄錄音檔。');

    const resolvedModel = (model || 'gemini-3.8-flash').trim();
    const base64Audio = audioBuffer.toString('base64');
    const safeMime = (mimeType || 'audio/mp4').split(';')[0].trim();
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      resolvedModel,
    )}:generateContent?key=${encodeURIComponent(key)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              {
                text: '請將這段會議錄音精準轉錄為繁體中文逐字稿，依語意分段，只回傳純 JSON 陣列格式：[{"offsetSec": 0, "text": "發言內容"}]。',
              },
              {
                inlineData: {
                  mimeType: safeMime,
                  data: base64Audio,
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
        },
      }),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Gemini (${resolvedModel}) 音檔轉錄失敗 (${res.status})：${errText.slice(0, 200)}`);
    }
    const json = await res.json();
    const text = json?.candidates?.[0]?.content?.parts?.[0]?.text || '[]';
    const parsed = extractJsonBlock(text);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((s) => ({
        text: String(s.text || '').trim(),
        offsetSec: Number(s.offsetSec || 0),
      }))
      .filter((s) => s.text.length > 0);
  }

  throw new Error(`不支援的轉錄引擎：${resolvedProvider}`);
}

export async function testAiConnection({ provider = 'gemini', model, apiKey, baseUrl }) {
  const startedAt = Date.now();

  if (provider === 'builtin') {
    return {
      ok: true,
      provider: 'builtin',
      model: '內建智慧規則整理',
      latencyMs: Date.now() - startedAt,
      reply: '內建引擎無須外部 API Key，隨時可用。',
    };
  }

  if (provider === 'gemini') {
    const key = apiKey || process.env.GEMINI_API_KEY;
    if (!key) throw new Error('尚未填入 Gemini API Key，且伺服器環境變數也未設定 GEMINI_API_KEY。');
    const resolvedModel = (model || 'gemini-3.8-flash').trim();
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      resolvedModel,
    )}:generateContent?key=${encodeURIComponent(key)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: '請只回覆兩個字：OK' }] }],
        generationConfig: { maxOutputTokens: 16, temperature: 0 },
      }),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Gemini (${resolvedModel}) 連線失敗 (${res.status})：${errText.slice(0, 240)}`);
    }
    const json = await res.json();
    const reply = (json?.candidates?.[0]?.content?.parts?.[0]?.text || 'OK').trim();
    return {
      ok: true,
      provider: 'gemini',
      model: resolvedModel,
      latencyMs: Date.now() - startedAt,
      reply,
    };
  }

  if (provider === 'claude') {
    const key = apiKey || process.env.ANTHROPIC_API_KEY;
    if (!key) throw new Error('尚未填入 Anthropic Claude API Key，且伺服器未設定 ANTHROPIC_API_KEY。');
    const resolvedModel = (model || 'claude-sonnet-4-5').trim();
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: resolvedModel,
        max_tokens: 16,
        messages: [{ role: 'user', content: '請只回覆 OK' }],
      }),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Claude (${resolvedModel}) 連線失敗 (${res.status})：${errText.slice(0, 240)}`);
    }
    const json = await res.json();
    const reply = (json?.content?.find((c) => c.type === 'text')?.text || 'OK').trim();
    return {
      ok: true,
      provider: 'claude',
      model: resolvedModel,
      latencyMs: Date.now() - startedAt,
      reply,
    };
  }

  // OpenAI / Groq / Custom OpenAI-compatible
  const targetMap = {
    openai: {
      base: 'https://api.openai.com/v1',
      key: apiKey || process.env.OPENAI_API_KEY,
      model: (model || 'gpt-4o-mini').trim(),
      label: 'OpenAI',
      requireKey: true,
    },
    groq: {
      base: 'https://api.groq.com/openai/v1',
      key: apiKey || process.env.GROQ_API_KEY,
      model: (model || 'llama-3.3-70b-versatile').trim(),
      label: 'Groq',
      requireKey: true,
    },
    custom: {
      base: (baseUrl || process.env.CUSTOM_AI_BASE_URL || '').trim(),
      key: apiKey || process.env.CUSTOM_AI_API_KEY || '',
      model: (model || process.env.CUSTOM_AI_MODEL || '').trim(),
      label: '自訂端點',
      requireKey: false,
    },
  };
  const cfg = targetMap[provider];
  if (!cfg) throw new Error(`不支援的供應商：${provider}`);
  if (!cfg.base) throw new Error('請填入自訂端點 Base URL。');
  if (!cfg.model) throw new Error('請填入要測試的模型名稱。');
  if (cfg.requireKey && !cfg.key) throw new Error(`尚未填入 ${cfg.label} API Key。`);

  const headers = { 'Content-Type': 'application/json' };
  if (cfg.key) headers.Authorization = `Bearer ${cfg.key}`;

  const res = await fetch(`${cfg.base.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: cfg.model,
      max_tokens: 16,
      temperature: 0,
      messages: [{ role: 'user', content: 'Reply OK' }],
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`${cfg.label} (${cfg.model}) 連線失敗 (${res.status})：${errText.slice(0, 240)}`);
  }
  const json = await res.json();
  const reply = (json?.choices?.[0]?.message?.content || 'OK').trim();
  return {
    ok: true,
    provider,
    model: cfg.model,
    latencyMs: Date.now() - startedAt,
    reply,
  };
}

export function buildFullExportMarkdown({ room, participants, summary, notes, transcripts }) {
  const lines = [
    `# ${room.title}`,
    '',
    `- **會議代碼**：\`${room.code}\``,
    `- **主持人**：[${room.host_department}] ${room.host_name}`,
    `- **建立時間**：${new Date(room.created_at).toLocaleString('zh-TW', { hour12: false })}`,
    `- **參與單位與名單**：${participants
      .map((p) => `[${p.department}] ${p.name}`)
      .join('、')}`,
    '',
  ];

  if (summary?.content) {
    lines.push('---', '', summary.content.markdown || '', '');
  }

  if (notes?.trim()) {
    lines.push('---', '', '## 共筆討論文件', '', notes.trim(), '');
  }

  lines.push('---', '', '## 完整會議逐字稿', '');
  if (!transcripts.length) {
    lines.push('（尚無逐字稿紀錄）');
  } else {
    for (const t of transcripts) {
      const tagBadge =
        t.tag === 'decision' ? ' 【決議】' : t.tag === 'action' ? ' 【待辦】' : '';
      lines.push(
        `- \`${formatClock(t.timestampMs)}\` **[${t.speakerDepartment}] ${
          t.speakerName
        }**${tagBadge}：${t.text}`,
      );
    }
  }
  return lines.join('\n');
}
