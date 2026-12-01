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

function renderSummaryMarkdown(room, result, participants) {
  const lines = [
    `# ${room.title} — 會議重點整理`,
    '',
    `- **會議代碼**：\`${room.code}\``,
    `- **主持人**：[${room.host_department}] ${room.host_name}`,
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

function organizeWithBuiltin({ room, transcripts, notes, participants }) {
  const decisionRegex = /(決議|決定|結論|確認採用|定案|同意|共識|拍板|approved|decided)/i;
  const actionRegex = /(負責|待辦|處理|準備|補上|提交|追蹤|下週|明天|週[一二三四五六日]|前完成|action|todo|follow up)/i;

  const deptCount = new Map();
  const speakerCount = new Map();
  const decisions = [];
  const actionItems = [];
  const keyPoints = [];

  for (const item of transcripts) {
    const dept = item.speakerDepartment || '未填寫單位';
    const speaker = `[${dept}] ${item.speakerName}`;
    deptCount.set(dept, (deptCount.get(dept) || 0) + 1);
    speakerCount.set(speaker, (speakerCount.get(speaker) || 0) + 1);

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

  // Also inspect collaborative notes bullet lines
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

  const departmentStats = Array.from(deptCount.entries()).map(([department, count]) => ({
    department,
    count,
  }));

  const uniqueDepts = departmentStats.map((d) => d.department);
  const summary =
    transcripts.length === 0
      ? `本次「${room.title}」目前尚未累積語音逐字稿，已整合現有共筆筆記內容。建議開啟即時語音辨識或上傳會議錄音檔後再重新整理。`
      : `本次「${room.title}」共有 ${uniqueDepts.length} 個單位（${uniqueDepts.join(
          '、',
        )}）參與發言，共收錄 ${transcripts.length} 筆逐字稿紀錄，歸納出 ${
          decisions.length
        } 項決議與 ${actionItems.length} 項待辦追蹤事項。`;

  const result = {
    engineLabel: '內建智慧規則整理（免 API Key）',
    summary,
    keyPoints: keyPoints.slice(0, 10),
    decisions: decisions.slice(0, 10),
    actionItems: actionItems.slice(0, 10),
    departmentStats,
  };
  result.markdown = renderSummaryMarkdown(room, result, participants);
  return result;
}

function extractJsonBlock(rawText) {
  const trimmed = (rawText || '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  return JSON.parse(candidate);
}

async function organizeWithGemini({ room, transcripts, notes, participants, apiKey }) {
  const key = apiKey || process.env.GEMINI_API_KEY;
  if (!key) {
    throw new Error('尚未設定 Gemini API Key，請於「AI 設定」填入或改用內建整理模式。');
  }
  const transcriptText = buildTranscriptPlainText(transcripts) || '（目前無逐字稿）';
  const prompt = `你是專業的繁體中文會議秘書。請根據以下會議資訊、共筆筆記與逐字稿，整理成精煉且結構化的會議紀錄。
必須只回傳純 JSON 物件，欄位格式如下：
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

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
    key,
  )}`;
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
    throw new Error(`Gemini API 呼叫失敗 (${res.status})：${errText.slice(0, 200)}`);
  }
  const json = await res.json();
  const text = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const parsed = extractJsonBlock(text);

  const deptCount = new Map();
  for (const t of transcripts) {
    const d = t.speakerDepartment || '未填寫單位';
    deptCount.set(d, (deptCount.get(d) || 0) + 1);
  }
  const result = {
    engineLabel: 'Gemini 2.5 Flash AI 整理',
    summary: parsed.summary || '',
    keyPoints: Array.isArray(parsed.keyPoints) ? parsed.keyPoints : [],
    decisions: Array.isArray(parsed.decisions) ? parsed.decisions : [],
    actionItems: Array.isArray(parsed.actionItems) ? parsed.actionItems : [],
    departmentStats: Array.from(deptCount.entries()).map(([department, count]) => ({
      department,
      count,
    })),
  };
  result.markdown = renderSummaryMarkdown(room, result, participants);
  return result;
}

async function organizeWithOpenAI({ room, transcripts, notes, participants, apiKey }) {
  const key = apiKey || process.env.OPENAI_API_KEY;
  if (!key) {
    throw new Error('尚未設定 OpenAI API Key，請於「AI 設定」填入或改用內建整理模式。');
  }
  const transcriptText = buildTranscriptPlainText(transcripts) || '（目前無逐字稿）';
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content:
            '你是專業的繁體中文會議秘書。請輸出 JSON：{"summary": string, "keyPoints": string[], "decisions": string[], "actionItems": [{"task": string, "owner": string, "due": string}]}',
        },
        {
          role: 'user',
          content: `會議名稱：${room.title}\n與會成員：${participants
            .map((p) => `[${p.department}] ${p.name}`)
            .join('、')}\n\n【共筆筆記】\n${notes || '（無）'}\n\n【會議逐字稿】\n${transcriptText}`,
        },
      ],
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`OpenAI API 呼叫失敗 (${res.status})：${errText.slice(0, 200)}`);
  }
  const json = await res.json();
  const content = json?.choices?.[0]?.message?.content || '{}';
  const parsed = extractJsonBlock(content);

  const deptCount = new Map();
  for (const t of transcripts) {
    const d = t.speakerDepartment || '未填寫單位';
    deptCount.set(d, (deptCount.get(d) || 0) + 1);
  }
  const result = {
    engineLabel: 'OpenAI GPT-4o-mini AI 整理',
    summary: parsed.summary || '',
    keyPoints: Array.isArray(parsed.keyPoints) ? parsed.keyPoints : [],
    decisions: Array.isArray(parsed.decisions) ? parsed.decisions : [],
    actionItems: Array.isArray(parsed.actionItems) ? parsed.actionItems : [],
    departmentStats: Array.from(deptCount.entries()).map(([department, count]) => ({
      department,
      count,
    })),
  };
  result.markdown = renderSummaryMarkdown(room, result, participants);
  return result;
}

export async function organizeMeeting({ room, transcripts, notes, participants, provider = 'builtin', apiKey }) {
  if (provider === 'gemini') {
    return organizeWithGemini({ room, transcripts, notes, participants, apiKey });
  }
  if (provider === 'openai') {
    return organizeWithOpenAI({ room, transcripts, notes, participants, apiKey });
  }
  return organizeWithBuiltin({ room, transcripts, notes, participants });
}

export async function transcribeRecordingFile({ filePath, mimeType, originalName, provider, apiKey }) {
  const resolvedProvider = provider || (process.env.GEMINI_API_KEY ? 'gemini' : process.env.OPENAI_API_KEY ? 'openai' : '');
  if (!resolvedProvider || resolvedProvider === 'builtin') {
    throw new Error('錄音檔雲端精準轉錄需選擇 Gemini 或 OpenAI 並填入對應 API Key（即時通話逐字稿則可免費使用瀏覽器內建語音辨識）。');
  }

  const audioBuffer = fs.readFileSync(filePath);

  if (resolvedProvider === 'openai') {
    const key = apiKey || process.env.OPENAI_API_KEY;
    if (!key) throw new Error('請在「AI 設定」中填入 OpenAI API Key 才能使用 Whisper 轉錄錄音檔。');

    const form = new FormData();
    const blob = new Blob([audioBuffer], { type: mimeType || 'audio/webm' });
    form.append('file', blob, originalName || 'recording.webm');
    form.append('model', 'whisper-1');
    form.append('language', 'zh');
    form.append('response_format', 'verbose_json');

    const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}` },
      body: form,
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`OpenAI Whisper 轉錄失敗 (${res.status})：${errText.slice(0, 200)}`);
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

  if (resolvedProvider === 'gemini') {
    const key = apiKey || process.env.GEMINI_API_KEY;
    if (!key) throw new Error('請在「AI 設定」中填入 Gemini API Key 才能使用 Gemini 轉錄錄音檔。');

    const base64Audio = audioBuffer.toString('base64');
    const safeMime = (mimeType || 'audio/webm').split(';')[0];
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
      key,
    )}`;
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
      throw new Error(`Gemini 音檔轉錄失敗 (${res.status})：${errText.slice(0, 200)}`);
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
