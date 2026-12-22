import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import multer from 'multer';
import { Server } from 'socket.io';
import {
  generateRoomCode,
  hashPassword,
  pickParticipantColor,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from './auth.js';
import {
  DOCS_DIR,
  RECORDINGS_DIR,
  addAnnotation,
  addDocument,
  addMessage,
  addRecording,
  addTranscript,
  clearPageAnnotations,
  createRoom,
  deleteAnnotation,
  deleteDocumentCascade,
  deleteRoomCascade,
  deleteTranscript,
  getDocumentById,
  getLatestSummary,
  getRecordingById,
  getRoomByCode,
  getTranscriptById,
  listAnnotations,
  listDocuments,
  listMessages,
  listParticipantsHistory,
  listRecentRooms,
  listRecordings,
  listTranscripts,
  logParticipantJoin,
  saveSummary,
  updateAnnotationData,
  updateRoomActiveDocument,
  updateRoomAnnotationsLocked,
  updateRoomHostSyncOnly,
  updateRoomLocked,
  updateRoomNotes,
  updateRoomPage,
  updateRoomRotation,
  updateTranscript,
} from './db.js';
import {
  buildFullExportMarkdown,
  organizeMeeting,
  testAiConnection,
  transcribeRecordingFile,
} from './aiService.js';
import {
  convertOfficeToPdf,
  isExcelFile,
  isWordOrPptFile,
  resolveSpreadsheetMime,
} from './officeConverter.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3001);
const app = express();
const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: true,
    credentials: true,
  },
  pingInterval: 15000,
  pingTimeout: 25000,
  maxHttpBufferSize: 10e6,
});

process.on('unhandledRejection', (reason) => {
  console.error('[DocMeet Server] Unhandled promise rejection:', reason);
});
process.on('uncaughtException', (err) => {
  console.error('[DocMeet Server] Uncaught exception:', err);
});

app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '10mb' }));

// Decode Multer latin1 filename to UTF-8 safely for Traditional Chinese file names
function decodeOriginalName(rawName = 'file') {
  try {
    const decoded = Buffer.from(rawName, 'latin1').toString('utf8');
    // If decoded has replacement characters, keep original
    if (decoded.includes('\uFFFD')) return rawName;
    return decoded;
  } catch {
    return rawName;
  }
}

const documentStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, DOCS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(decodeOriginalName(file.originalname)) || '';
    cb(null, `${crypto.randomUUID()}${ext}`);
  },
});

const recordingStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, RECORDINGS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(decodeOriginalName(file.originalname)) || '.webm';
    cb(null, `${crypto.randomUUID()}${ext}`);
  },
});

const uploadDocument = multer({
  storage: documentStorage,
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const originalName = decodeOriginalName(file.originalname);
    const allowedDirect = [
      'application/pdf',
      'image/png',
      'image/jpeg',
      'image/webp',
      'image/gif',
      'image/svg+xml',
    ];
    if (
      allowedDirect.includes(file.mimetype) ||
      isWordOrPptFile(originalName, file.mimetype) ||
      isExcelFile(originalName, file.mimetype)
    ) {
      cb(null, true);
    } else {
      cb(
        new Error(
          '支援上傳 PDF、圖片（PNG/JPG/WebP）、Word（.doc/.docx）、PowerPoint（.ppt/.pptx）與 Excel（.xlsx/.xls/.csv）',
        ),
      );
    }
  },
});

const uploadRecording = multer({
  storage: recordingStorage,
  limits: { fileSize: 120 * 1024 * 1024 },
});

// Track live participants per room: Map<roomCode, Map<socketId, ParticipantState>>
const liveRooms = new Map();
// Track kicked participantIds (revokes active JWTs) & kicked identities (blocks re-join)
const kickedParticipantIds = new Map(); // Map<roomCode, Set<participantId>>
const kickedIdentities = new Map(); // Map<roomCode, Map<key, { key, department, name, by, kickedAt }>>

function identityKey(department, name) {
  return `${String(department || '').trim()}::${String(name || '').trim()}`;
}

function isSessionKicked(session) {
  if (!session) return false;
  return Boolean(kickedParticipantIds.get(session.roomCode)?.has(session.participantId));
}

function isIdentityKicked(roomCode, department, name) {
  return Boolean(kickedIdentities.get(roomCode)?.has(identityKey(department, name)));
}

function getKickedList(roomCode) {
  const map = kickedIdentities.get(roomCode);
  if (!map) return [];
  return Array.from(map.values());
}

function getRoomParticipants(roomCode) {
  const map = liveRooms.get(roomCode);
  if (!map) return [];
  return Array.from(map.values());
}

function broadcastParticipants(roomCode) {
  io.to(roomCode).emit('room:participants', getRoomParticipants(roomCode));
}

function extractToken(req) {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  if (typeof req.query.token === 'string') {
    return req.query.token.trim();
  }
  return '';
}

function requireRoomAuth(req, res, next) {
  const token = extractToken(req);
  const session = verifySessionToken(token);
  if (!session) {
    return res.status(401).json({ error: '驗證已失效，請重新輸入房間密碼進入會議。' });
  }
  if (isSessionKicked(session)) {
    return res.status(403).json({ error: '您已被主持人移出此會議室。' });
  }
  if (req.params.code && req.params.code.toUpperCase() !== session.roomCode) {
    return res.status(403).json({ error: '沒有此會議室的存取權限。' });
  }
  req.session = session;
  return next();
}

function verifyHostKey(provided, stored) {
  if (!provided || !stored) return false;
  const a = Buffer.from(String(provided));
  const b = Buffer.from(String(stored));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function buildBaseIceServers() {
  const servers = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ];
  const turnUrls = String(process.env.TURN_URLS || '')
    .split(',')
    .map((u) => u.trim())
    .filter(Boolean);
  if (turnUrls.length > 0) {
    const turnEntry = { urls: turnUrls };
    if (process.env.TURN_USERNAME) turnEntry.username = process.env.TURN_USERNAME;
    if (process.env.TURN_CREDENTIAL) turnEntry.credential = process.env.TURN_CREDENTIAL;
    servers.push(turnEntry);
  }
  return servers;
}

let cachedDynamicTurn = { expiresAt: 0, servers: [] };

async function resolveRtcConfig() {
  const servers = buildBaseIceServers();
  let hasTurn = Boolean(process.env.TURN_URLS);

  const now = Date.now();
  if (cachedDynamicTurn.expiresAt > now && cachedDynamicTurn.servers.length > 0) {
    return { iceServers: [...servers, ...cachedDynamicTurn.servers], hasTurn: true };
  }

  // Optional: Cloudflare Realtime (Calls) free-tier TURN API (1,000 GB/mo free)
  const cfTokenId = String(
    process.env.CLOUDFLARE_TURN_TOKEN_ID ||
      process.env.TURN_KEY_ID ||
      process.env.CLOUDFLARE_TURN_KEY_ID ||
      '',
  ).trim();
  const cfApiToken = String(
    process.env.CLOUDFLARE_TURN_API_TOKEN ||
      process.env.TURN_KEY_API_TOKEN ||
      process.env.CLOUDFLARE_TURN_SECRET ||
      '',
  ).trim();
  if (cfTokenId && cfApiToken) {
    try {
      const resp = await fetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(cfTokenId)}/credentials/generate-ice-servers`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfApiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ ttl: 7200 }),
          signal: AbortSignal.timeout(4000),
        },
      );
      if (resp.ok) {
        const data = await resp.json();
        const extra = Array.isArray(data?.iceServers)
          ? data.iceServers
          : data?.iceServers
            ? [data.iceServers]
            : [];
        if (extra.length > 0) {
          cachedDynamicTurn = { expiresAt: now + 10 * 60 * 1000, servers: extra };
          return { iceServers: [...servers, ...extra], hasTurn: true };
        }
      }
    } catch {
      // fall back to static servers
    }
  }

  // Optional: Metered TURN credential endpoint
  const meteredUrl = String(process.env.METERED_TURN_API_URL || '').trim();
  if (meteredUrl) {
    try {
      const resp = await fetch(meteredUrl, { signal: AbortSignal.timeout(4000) });
      if (resp.ok) {
        const extra = await resp.json();
        if (Array.isArray(extra) && extra.length > 0) {
          cachedDynamicTurn = { expiresAt: now + 10 * 60 * 1000, servers: extra };
          return { iceServers: [...servers, ...extra], hasTurn: true };
        }
      }
    } catch {
      // fall back to static servers
    }
  }

  return { iceServers: servers, hasTurn };
}

function sanitizeRoom(room) {
  let rotations = {};
  try {
    rotations = JSON.parse(room.rotations_json || '{}');
  } catch {
    rotations = {};
  }
  return {
    code: room.code,
    title: room.title,
    hostDepartment: room.host_department,
    hostName: room.host_name,
    activeDocumentId: room.active_document_id,
    currentPage: room.current_page,
    hostSyncOnly: Boolean(room.host_sync_only),
    isLocked: Boolean(room.is_locked),
    annotationsLocked: Boolean(room.annotations_locked),
    isListed: room.is_listed !== 0,
    rotations,
    notes: room.notes,
    notesUpdatedBy: room.notes_updated_by,
    notesUpdatedAt: room.notes_updated_at,
    createdAt: room.created_at,
  };
}

// ============================================================
// REST API
// ============================================================

function getServerEnvKeys() {
  return {
    gemini: Boolean(process.env.GEMINI_API_KEY),
    openai: Boolean(process.env.OPENAI_API_KEY),
    claude: Boolean(process.env.ANTHROPIC_API_KEY),
    groq: Boolean(process.env.GROQ_API_KEY),
    custom: Boolean(process.env.CUSTOM_AI_BASE_URL),
    turn: Boolean(
      process.env.TURN_URLS ||
        (process.env.CLOUDFLARE_TURN_TOKEN_ID && process.env.CLOUDFLARE_TURN_API_TOKEN) ||
        process.env.METERED_TURN_API_URL,
    ),
  };
}

app.get('/api/health', (_req, res) => {
  const cfConfigured = Boolean(
    (process.env.CLOUDFLARE_TURN_TOKEN_ID ||
      process.env.TURN_KEY_ID ||
      process.env.CLOUDFLARE_TURN_KEY_ID) &&
      (process.env.CLOUDFLARE_TURN_API_TOKEN ||
        process.env.TURN_KEY_API_TOKEN ||
        process.env.CLOUDFLARE_TURN_SECRET),
  );
  res.json({
    ok: true,
    uptimeSec: Math.round(process.uptime()),
    turnConfigured: Boolean(
      cfConfigured || process.env.TURN_URLS || process.env.METERED_TURN_API_URL,
    ),
    serverEnvKeys: getServerEnvKeys(),
  });
});

app.get('/api/rtc-config', requireRoomAuth, async (_req, res) => {
  const cfg = await resolveRtcConfig();
  res.json(cfg);
});

app.get('/api/rooms/recent', (_req, res) => {
  const recent = listRecentRooms(12).map((r) => ({
    code: r.code,
    title: r.title,
    hostDepartment: r.host_department,
    hostName: r.host_name,
    isLocked: Boolean(r.is_locked),
    createdAt: r.created_at,
    onlineCount: getRoomParticipants(r.code).length,
    docCount: Number(r.doc_count || 0),
    transcriptCount: Number(r.transcript_count || 0),
  }));
  res.json({ rooms: recent });
});

app.post('/api/rooms', (req, res) => {
  const title = String(req.body.title || '').trim() || '線上文件討論會議';
  const password = String(req.body.password || '').trim();
  const department = String(req.body.department || '').trim();
  const name = String(req.body.name || '').trim();
  const isListed = req.body.isListed !== false;

  if (!password || password.length < 4) {
    return res.status(400).json({ error: '請設定至少 4 碼的房間密碼。' });
  }
  if (!department) {
    return res.status(400).json({ error: '請輸入您的單位（例如：研發部、企劃科）。' });
  }
  if (!name) {
    return res.status(400).json({ error: '請輸入您的名稱。' });
  }

  let code = generateRoomCode();
  while (getRoomByCode(code)) {
    code = generateRoomCode();
  }

  const defaultNotes = [
    `# ${title}`,
    '',
    '## 會議議程',
    '- 文件審查與重點確認',
    '- 各單位意見討論與回饋',
    '- 決議事項與後續待辦分工',
    '',
    '## 討論筆記',
    '- （與會成員可於此區即時共同編輯）',
  ].join('\n');

  const hostKey = crypto.randomBytes(16).toString('hex');
  const room = createRoom({
    code,
    title,
    passwordHash: hashPassword(password),
    hostDepartment: department,
    hostName: name,
    hostKey,
    defaultNotes,
    isListed,
  });

  logParticipantJoin({ roomCode: code, department, name, role: 'host' });

  const participantId = crypto.randomUUID();
  const color = pickParticipantColor(`${department}:${name}`);
  const token = signSessionToken({
    roomCode: code,
    participantId,
    department,
    name,
    role: 'host',
    color,
  });

  return res.status(201).json({
    token,
    hostKey,
    room: sanitizeRoom(room),
    me: { participantId, department, name, role: 'host', color },
  });
});

app.delete('/api/rooms/:code', requireRoomAuth, (req, res) => {
  if (req.session.role !== 'host') {
    return res.status(403).json({ error: '只有會議室主持人可以結束並刪除房間。' });
  }
  const code = req.session.roomCode;
  io.to(code).emit('room:closed', {
    by: `[${req.session.department}] ${req.session.name}`,
  });
  liveRooms.delete(code);
  kickedParticipantIds.delete(code);
  kickedIdentities.delete(code);
  deleteRoomCascade(code);
  return res.json({ ok: true });
});

app.post('/api/rooms/:code/join', (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  const password = String(req.body.password || '').trim();
  const department = String(req.body.department || '').trim();
  const name = String(req.body.name || '').trim();
  const providedHostKey = String(req.body.hostKey || '').trim();

  if (!code) {
    return res.status(400).json({ error: '請輸入會議室代碼。' });
  }
  if (!password) {
    return res.status(400).json({ error: '請輸入房間密碼。' });
  }
  if (!department) {
    return res.status(400).json({ error: '進入房間前請輸入您的單位。' });
  }
  if (!name) {
    return res.status(400).json({ error: '進入房間前請輸入您的名稱。' });
  }

  const room = getRoomByCode(code);
  if (!room) {
    return res.status(404).json({ error: `找不到會議室「${code}」，請確認房間代碼是否正確。` });
  }
  if (!verifyPassword(password, room.password_hash)) {
    return res.status(401).json({ error: '房間密碼不正確，請重新輸入。' });
  }

  // Verify host strictly by cryptographic hostKey (prevents host impersonation)
  const hasHostKey = Boolean(room.host_key);
  const isHost = hasHostKey
    ? verifyHostKey(providedHostKey, room.host_key)
    : room.host_department === department && room.host_name === name;

  if (!isHost && hasHostKey && room.host_department === department && room.host_name === name) {
    return res.status(403).json({
      error: '此單位與名稱與主持人相同，為防冒充請使用其他名稱（主持人請以原建房裝置重新進入）。',
    });
  }
  if (!isHost && room.is_locked) {
    return res.status(403).json({
      error: '主持人已鎖定此會議室，目前不開放新成員加入。',
    });
  }
  if (!isHost && isIdentityKicked(code, department, name)) {
    return res.status(403).json({
      error: '您已被主持人移出此會議室，目前無法重新加入。如需重進請聯絡主持人解除封鎖。',
    });
  }
  const role = isHost ? 'host' : 'participant';
  logParticipantJoin({ roomCode: code, department, name, role });

  const participantId = crypto.randomUUID();
  const color = pickParticipantColor(`${department}:${name}`);
  const token = signSessionToken({
    roomCode: code,
    participantId,
    department,
    name,
    role,
    color,
  });

  return res.json({
    token,
    room: sanitizeRoom(room),
    me: { participantId, department, name, role, color },
  });
});

app.get('/api/rooms/:code/state', requireRoomAuth, async (req, res) => {
  const code = req.session.roomCode;
  const room = getRoomByCode(code);
  if (!room) {
    return res.status(404).json({ error: '會議室不存在。' });
  }
  const rtcConfig = await resolveRtcConfig();
  return res.json({
    room: sanitizeRoom(room),
    me: {
      participantId: req.session.participantId,
      department: req.session.department,
      name: req.session.name,
      role: req.session.role,
      color: req.session.color,
    },
    documents: listDocuments(code),
    annotations: listAnnotations(code),
    recordings: listRecordings(code),
    transcripts: listTranscripts(code),
    messages: listMessages(code),
    summary: getLatestSummary(code),
    participants: getRoomParticipants(code),
    participantsHistory: listParticipantsHistory(code),
    kickedList: req.session.role === 'host' ? getKickedList(code) : [],
    rtcConfig,
    serverEnvKeys: getServerEnvKeys(),
  });
});

app.post(
  '/api/rooms/:code/documents',
  requireRoomAuth,
  (req, res, next) => {
    uploadDocument.single('file')(req, res, (err) => {
      if (err) {
        return res.status(400).json({ error: err.message || '檔案上傳失敗。' });
      }
      return next();
    });
  },
  async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: '請選擇要上傳的文件檔案。' });
    }
    const code = req.session.roomCode;
    const originalName = decodeOriginalName(req.file.originalname);
    let finalFilePath = req.file.path;
    let finalMimeType = req.file.mimetype;
    let finalSize = req.file.size;
    let convertedFromOffice = false;

    try {
      if (isWordOrPptFile(originalName, req.file.mimetype)) {
        const converted = await convertOfficeToPdf(req.file.path, DOCS_DIR);
        finalFilePath = converted.filePath;
        finalMimeType = 'application/pdf';
        finalSize = converted.size;
        convertedFromOffice = true;
      } else if (isExcelFile(originalName, req.file.mimetype)) {
        finalMimeType = resolveSpreadsheetMime(originalName, req.file.mimetype);
      }
    } catch (err) {
      return res.status(400).json({ error: err.message || '檔案轉檔失敗。' });
    }

    const doc = addDocument({
      id: crypto.randomUUID(),
      roomCode: code,
      originalName,
      mimeType: finalMimeType,
      filePath: finalFilePath,
      size: finalSize,
      uploadedByDepartment: req.session.department,
      uploadedByName: req.session.name,
    });
    const roomForSync = getRoomByCode(code);
    const shouldSwitchActive = !roomForSync?.host_sync_only || req.session.role === 'host';
    if (shouldSwitchActive) {
      updateRoomActiveDocument(code, doc.id, 1);
    }

    const payload = {
      id: doc.id,
      room_code: doc.room_code,
      original_name: doc.original_name,
      mime_type: doc.mime_type,
      size: doc.size,
      uploaded_by_department: doc.uploaded_by_department,
      uploaded_by_name: doc.uploaded_by_name,
      created_at: doc.created_at,
    };
    io.to(code).emit('document:added', {
      document: payload,
      activeDocumentId: shouldSwitchActive ? doc.id : undefined,
      currentPage: shouldSwitchActive ? 1 : undefined,
    });

    return res.status(201).json({ document: payload, convertedFromOffice });
  },
);

function parseCloudEmbedUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname;

  // Google Docs / Sheets / Slides (supports multi-account /u/0/, /u/1/ paths)
  if (host === 'docs.google.com') {
    const docMatch = pathname.match(/\/document\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]+)/);
    if (docMatch) {
      return {
        embedUrl: `https://docs.google.com/document/d/${docMatch[1]}/edit`,
        mimeType: 'embed/google-doc',
        defaultTitle: 'Google 文件共編',
      };
    }
    const sheetMatch = pathname.match(/\/spreadsheets\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]+)/);
    if (sheetMatch) {
      const hash = parsed.hash && /^#gid=\d+$/.test(parsed.hash) ? parsed.hash : '';
      return {
        embedUrl: `https://docs.google.com/spreadsheets/d/${sheetMatch[1]}/edit${hash}`,
        mimeType: 'embed/google-sheet',
        defaultTitle: 'Google 試算表共編',
      };
    }
    const slideMatch = pathname.match(/\/presentation\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]+)/);
    if (slideMatch) {
      const hash = parsed.hash && /^#slide=[\w.-]+$/.test(parsed.hash) ? parsed.hash : '';
      return {
        embedUrl: `https://docs.google.com/presentation/d/${slideMatch[1]}/edit${hash}`,
        mimeType: 'embed/google-slide',
        defaultTitle: 'Google 簡報共編',
      };
    }
  }

  // Google Drive file preview (supports /file/u/1/d/...)
  if (host === 'drive.google.com') {
    const fileMatch = pathname.match(/\/file\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]+)/);
    const idParam = parsed.searchParams.get('id');
    const fileId = fileMatch?.[1] || (idParam && /^[a-zA-Z0-9_-]+$/.test(idParam) ? idParam : '');
    if (fileId) {
      return {
        embedUrl: `https://drive.google.com/file/d/${fileId}/preview`,
        mimeType: 'embed/google-drive',
        defaultTitle: 'Google 雲端文件',
      };
    }
  }

  // Microsoft 365 / OneDrive / SharePoint
  if (
    host === 'onedrive.live.com' ||
    host === '1drv.ms' ||
    host === 'office.live.com' ||
    host === 'view.officeapps.live.com' ||
    host.endsWith('.sharepoint.com')
  ) {
    return {
      embedUrl: parsed.toString(),
      mimeType: 'embed/ms-office',
      defaultTitle: 'Microsoft 365 線上共編',
    };
  }

  return null;
}

app.post('/api/rooms/:code/documents/link', requireRoomAuth, (req, res) => {
  const code = req.session.roomCode;
  const rawUrl = String(req.body?.url || '').trim();
  const customTitle = String(req.body?.title || '').trim();

  const parsed = parseCloudEmbedUrl(rawUrl);
  if (!parsed) {
    return res.status(400).json({
      error:
        '請貼上有效的 https:// 共用連結（支援 Google 文件、Google 試算表、Google 簡報、Google 雲端硬碟或 Microsoft 365／OneDrive）。',
    });
  }

  const doc = addDocument({
    id: crypto.randomUUID(),
    roomCode: code,
    originalName: customTitle || parsed.defaultTitle,
    mimeType: parsed.mimeType,
    filePath: parsed.embedUrl,
    size: 0,
    uploadedByDepartment: req.session.department,
    uploadedByName: req.session.name,
  });

  const roomForSync = getRoomByCode(code);
  const shouldSwitchActive = !roomForSync?.host_sync_only || req.session.role === 'host';
  if (shouldSwitchActive) {
    updateRoomActiveDocument(code, doc.id, 1);
  }

  const payload = {
    id: doc.id,
    room_code: doc.room_code,
    original_name: doc.original_name,
    mime_type: doc.mime_type,
    size: doc.size,
    embed_url: doc.file_path,
    uploaded_by_department: doc.uploaded_by_department,
    uploaded_by_name: doc.uploaded_by_name,
    created_at: doc.created_at,
  };
  io.to(code).emit('document:added', {
    document: payload,
    activeDocumentId: shouldSwitchActive ? doc.id : undefined,
    currentPage: shouldSwitchActive ? 1 : undefined,
  });

  return res.status(201).json({ document: payload });
});

app.delete('/api/rooms/:code/documents/:id', requireRoomAuth, (req, res) => {
  const code = req.session.roomCode;
  const doc = getDocumentById(req.params.id);
  if (!doc || doc.room_code !== code) {
    return res.status(404).json({ error: '找不到要刪除的文件。' });
  }
  const isHost = req.session.role === 'host';
  const isUploader =
    doc.uploaded_by_department === req.session.department &&
    doc.uploaded_by_name === req.session.name;
  if (!isHost && !isUploader) {
    return res.status(403).json({ error: '只有主持人或原上傳者可以刪除此文件。' });
  }

  const result = deleteDocumentCascade(code, doc.id);
  if (!result) {
    return res.status(404).json({ error: '找不到要刪除的文件。' });
  }

  io.to(code).emit('document:deleted', {
    documentId: doc.id,
    originalName: doc.original_name,
    activeDocumentId: result.nextActiveDocumentId,
    currentPage: result.nextPage,
    rotations: result.nextRotations,
    by: `[${req.session.department}] ${req.session.name}`,
  });

  return res.json({
    ok: true,
    documentId: doc.id,
    activeDocumentId: result.nextActiveDocumentId,
    currentPage: result.nextPage,
  });
});

app.get('/api/files/documents/:id', requireRoomAuth, (req, res) => {
  const doc = getDocumentById(req.params.id);
  if (!doc || doc.room_code !== req.session.roomCode) {
    return res.status(404).json({ error: '找不到該文件。' });
  }
  if (doc.mime_type?.startsWith('embed/')) {
    return res.status(400).json({ error: '此為雲端共編連結，請於線上檢視器開啟。' });
  }
  const absPath = path.resolve(doc.file_path);
  if (!fs.existsSync(absPath)) {
    return res.status(404).json({ error: '文件實體檔案已遺失。' });
  }
  const cleanMime = (doc.mime_type || 'application/octet-stream').split(';')[0].trim();
  res.setHeader('Content-Type', cleanMime);
  res.setHeader(
    'Content-Disposition',
    `inline; filename*=UTF-8''${encodeURIComponent(doc.original_name)}`,
  );
  return res.sendFile(absPath);
});

app.post(
  '/api/rooms/:code/recordings',
  requireRoomAuth,
  (req, res, next) => {
    uploadRecording.single('audio')(req, res, (err) => {
      if (err) {
        return res.status(400).json({ error: err.message || '錄音上傳失敗。' });
      }
      return next();
    });
  },
  (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: '未收到錄音檔。' });
    }
    const code = req.session.roomCode;
    const durationSec = Number(req.body.durationSec || 0);
    const originalName =
      decodeOriginalName(req.file.originalname) || `會議錄音-${Date.now()}.mp4`;
    const cleanMime = (req.file.mimetype || 'audio/mp4').split(';')[0].trim();
    const rec = addRecording({
      id: crypto.randomUUID(),
      roomCode: code,
      originalName,
      mimeType: cleanMime,
      filePath: req.file.path,
      durationSec,
      recordedByDepartment: req.session.department,
      recordedByName: req.session.name,
    });

    const payload = {
      id: rec.id,
      room_code: rec.room_code,
      original_name: rec.original_name,
      mime_type: rec.mime_type,
      duration_sec: rec.duration_sec,
      recorded_by_department: rec.recorded_by_department,
      recorded_by_name: rec.recorded_by_name,
      created_at: rec.created_at,
    };
    io.to(code).emit('recording:added', payload);
    return res.status(201).json({ recording: payload });
  },
);

app.get('/api/files/recordings/:id', requireRoomAuth, (req, res) => {
  const rec = getRecordingById(req.params.id);
  if (!rec || rec.room_code !== req.session.roomCode) {
    return res.status(404).json({ error: '找不到該錄音檔。' });
  }
  const absPath = path.resolve(rec.file_path);
  if (!fs.existsSync(absPath)) {
    return res.status(404).json({ error: '錄音實體檔案已遺失。' });
  }
  const ext = path.extname(absPath).toLowerCase();
  const fallbackMime =
    ext === '.mp4' || ext === '.m4a'
      ? 'audio/mp4'
      : ext === '.ogg'
        ? 'audio/ogg'
        : ext === '.mp3'
          ? 'audio/mpeg'
          : ext === '.wav'
            ? 'audio/wav'
            : 'audio/webm';
  const cleanMime = (rec.mime_type || fallbackMime).split(';')[0].trim();
  res.setHeader('Content-Type', cleanMime);
  res.setHeader(
    'Content-Disposition',
    `inline; filename*=UTF-8''${encodeURIComponent(rec.original_name)}`,
  );
  // res.sendFile automatically supports HTTP Range requests (206 Partial Content) required by Safari <audio>
  return res.sendFile(absPath);
});

app.post('/api/rooms/:code/recordings/:recordingId/transcribe', requireRoomAuth, async (req, res) => {
  const code = req.session.roomCode;
  const rec = getRecordingById(req.params.recordingId);
  if (!rec || rec.room_code !== code) {
    return res.status(404).json({ error: '找不到該錄音檔。' });
  }
  try {
    const { provider, model, apiKey, baseUrl } = req.body || {};
    const segments = await transcribeRecordingFile({
      filePath: rec.file_path,
      mimeType: rec.mime_type,
      originalName: rec.original_name,
      provider,
      model,
      apiKey,
      baseUrl,
    });

    const baseTime = new Date(rec.created_at).getTime() || Date.now();
    const inserted = [];
    for (const seg of segments) {
      const entry = addTranscript({
        id: crypto.randomUUID(),
        roomCode: code,
        speakerDepartment: rec.recorded_by_department,
        speakerName: `${rec.recorded_by_name} (錄音轉錄)`,
        text: seg.text,
        tag: 'normal',
        source: 'recording',
        timestampMs: Math.round(baseTime + (seg.offsetSec || 0) * 1000),
      });
      inserted.push(entry);
      io.to(code).emit('transcript:added', entry);
    }

    return res.json({ count: inserted.length, transcripts: inserted });
  } catch (err) {
    return res.status(400).json({ error: err.message || '錄音轉錄失敗。' });
  }
});

app.post('/api/rooms/:code/summarize', requireRoomAuth, async (req, res) => {
  const code = req.session.roomCode;
  const room = getRoomByCode(code);
  if (!room) {
    return res.status(404).json({ error: '會議室不存在。' });
  }
  try {
    const { provider = 'builtin', model, apiKey, baseUrl } = req.body || {};
    const transcripts = listTranscripts(code);
    const participants = listParticipantsHistory(code);
    const organized = await organizeMeeting({
      room,
      transcripts,
      notes: room.notes,
      participants,
      provider,
      model,
      apiKey,
      baseUrl,
    });
    const saved = saveSummary({
      id: crypto.randomUUID(),
      roomCode: code,
      provider: model ? `${provider}:${model}` : provider,
      content: organized,
      createdBy: `[${req.session.department}] ${req.session.name}`,
    });
    io.to(code).emit('summary:updated', saved);
    return res.json({ summary: saved });
  } catch (err) {
    return res.status(400).json({ error: err.message || '會議重點整理失敗。' });
  }
});

app.post('/api/ai/test', requireRoomAuth, async (req, res) => {
  try {
    const { provider = 'gemini', model, apiKey, baseUrl } = req.body || {};
    const result = await testAiConnection({ provider, model, apiKey, baseUrl });
    return res.json(result);
  } catch (err) {
    return res.status(400).json({ ok: false, error: err.message || 'AI 連線測試失敗。' });
  }
});

app.get('/api/rooms/:code/export', requireRoomAuth, (req, res) => {
  const code = req.session.roomCode;
  const room = getRoomByCode(code);
  if (!room) {
    return res.status(404).json({ error: '會議室不存在。' });
  }
  const md = buildFullExportMarkdown({
    room,
    participants: listParticipantsHistory(code),
    summary: getLatestSummary(code),
    notes: room.notes,
    transcripts: listTranscripts(code),
  });
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename*=UTF-8''${encodeURIComponent(`${room.title}-${room.code}.md`)}`,
  );
  return res.send(md);
});

// Serve PDF.js CMap and standard font assets for Traditional Chinese / CJK PDFs
const pdfjsCandidates = [
  path.resolve(__dirname, '../public/pdfjs'),
  path.resolve(__dirname, '../../client/node_modules/pdfjs-dist'),
];
const pdfjsBase = pdfjsCandidates.find((dir) => fs.existsSync(path.join(dir, 'cmaps')));
if (pdfjsBase) {
  app.use('/pdfjs/cmaps', express.static(path.join(pdfjsBase, 'cmaps')));
  if (fs.existsSync(path.join(pdfjsBase, 'standard_fonts'))) {
    app.use('/pdfjs/standard_fonts', express.static(path.join(pdfjsBase, 'standard_fonts')));
  }
}

// Serve built client in production if present
const clientDistDir = path.resolve(__dirname, '../../client/dist');
if (fs.existsSync(clientDistDir)) {
  app.use(express.static(clientDistDir));
  app.get('*', (req, res, next) => {
    if (
      req.path.startsWith('/api/') ||
      req.path.startsWith('/socket.io/') ||
      req.path.startsWith('/pdfjs/')
    ) {
      return next();
    }
    return res.sendFile(path.join(clientDistDir, 'index.html'));
  });
}

// Global Express error handler so unexpected route errors return JSON instead of crashing
app.use((err, _req, res, _next) => {
  console.error('[DocMeet Server] Express error:', err);
  if (res.headersSent) return;
  res.status(500).json({ error: '伺服器暫時發生異常，請稍後再試。' });
});

// ============================================================
// SOCKET.IO REAL-TIME COLLABORATION & WEBRTC SIGNALING
// ============================================================

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  const session = verifySessionToken(token);
  if (!session) {
    return next(new Error('AUTH_INVALID'));
  }
  if (isSessionKicked(session)) {
    return next(new Error('KICKED'));
  }
  const room = getRoomByCode(session.roomCode);
  if (!room) {
    return next(new Error('ROOM_NOT_FOUND'));
  }
  socket.session = session;
  return next();
});

io.on('connection', (socket) => {
  const { roomCode, participantId, department, name, role, color } = socket.session;
  socket.join(roomCode);

  // Wrap socket event handlers safely so malformed payloads never crash the server
  const rawOn = socket.on.bind(socket);
  socket.on = (event, listener) =>
    rawOn(event, (...args) => {
      try {
        const result = listener(...args);
        if (result && typeof result.catch === 'function') {
          result.catch((err) => {
            console.error(`[DocMeet Socket] Async error in ${event}:`, err);
          });
        }
      } catch (err) {
        console.error(`[DocMeet Socket] Sync error in ${event}:`, err);
      }
    });

  if (!liveRooms.has(roomCode)) {
    liveRooms.set(roomCode, new Map());
  }
  const roomMap = liveRooms.get(roomCode);

  // Deduplicate ghost sockets for the same participantId (e.g. rapid Wi-Fi switch reconnect)
  for (const [oldSocketId, existing] of Array.from(roomMap.entries())) {
    if (existing.participantId === participantId && oldSocketId !== socket.id) {
      roomMap.delete(oldSocketId);
      io.to(roomCode).emit('peer:left', { socketId: oldSocketId });
      io.to(roomCode).emit('cursor:moved', { socketId: oldSocketId, active: false });
      io.to(roomCode).emit('laser:moved', { socketId: oldSocketId, active: false });
      io.to(roomCode).emit('transcript:interim', { socketId: oldSocketId, text: '' });
      const oldSock = io.sockets.sockets.get(oldSocketId);
      if (oldSock) {
        try {
          oldSock.leave(roomCode);
          oldSock.disconnect(true);
        } catch {
          // ignore
        }
      }
    }
  }

  const participantState = {
    socketId: socket.id,
    participantId,
    department,
    name,
    role,
    color,
    micOn: false,
    camOn: false,
    screenOn: false,
    handRaised: false,
    isRecording: false,
    isSpeaking: false,
    joinedAt: new Date().toISOString(),
  };
  roomMap.set(socket.id, participantState);
  broadcastParticipants(roomCode);

  // Notify others for WebRTC peer discovery
  socket.to(roomCode).emit('peer:joined', participantState);

  // Media status updates (mic, cam, screen share, raise hand, recording, speaking)
  socket.on('media:state', (patch = {}) => {
    const current = roomMap.get(socket.id);
    if (!current) return;
    const prevHand = Boolean(current.handRaised);
    if (typeof patch.micOn === 'boolean') current.micOn = patch.micOn;
    if (typeof patch.camOn === 'boolean') current.camOn = patch.camOn;
    if (typeof patch.screenOn === 'boolean') current.screenOn = patch.screenOn;
    if (typeof patch.handRaised === 'boolean') current.handRaised = patch.handRaised;
    if (typeof patch.isRecording === 'boolean') current.isRecording = patch.isRecording;
    if (typeof patch.isSpeaking === 'boolean') current.isSpeaking = patch.isSpeaking;
    broadcastParticipants(roomCode);
    if (!prevHand && current.handRaised) {
      io.to(roomCode).emit('participant:hand', {
        socketId: socket.id,
        department,
        name,
        handRaised: true,
      });
    }
  });

  // WebRTC signaling relay (scoped to active sockets in the same room)
  socket.on('webrtc:offer', ({ targetSocketId, offer } = {}) => {
    if (!targetSocketId || !offer || !roomMap.has(targetSocketId)) return;
    io.to(targetSocketId).emit('webrtc:offer', {
      fromSocketId: socket.id,
      fromParticipant: roomMap.get(socket.id),
      offer,
    });
  });

  socket.on('webrtc:answer', ({ targetSocketId, answer } = {}) => {
    if (!targetSocketId || !answer || !roomMap.has(targetSocketId)) return;
    io.to(targetSocketId).emit('webrtc:answer', {
      fromSocketId: socket.id,
      answer,
    });
  });

  socket.on('webrtc:ice-candidate', ({ targetSocketId, candidate } = {}) => {
    if (!targetSocketId || !candidate || !roomMap.has(targetSocketId)) return;
    io.to(targetSocketId).emit('webrtc:ice-candidate', {
      fromSocketId: socket.id,
      candidate,
    });
  });

  socket.on('webrtc:reset-peer', ({ targetSocketId } = {}) => {
    if (!targetSocketId || !roomMap.has(targetSocketId)) return;
    io.to(targetSocketId).emit('webrtc:reset-peer', {
      fromSocketId: socket.id,
    });
  });

  // Host-only sync control toggle
  socket.on('room:host-sync-only', ({ hostSyncOnly }) => {
    if (role !== 'host') return;
    const enabled = updateRoomHostSyncOnly(roomCode, Boolean(hostSyncOnly));
    io.to(roomCode).emit('room:host-sync-updated', {
      hostSyncOnly: enabled,
      by: `[${department}] ${name}`,
    });
  });

  // Document sync
  socket.on('document:select', ({ documentId, page = 1 }) => {
    if (!documentId) return;
    const currentRoom = getRoomByCode(roomCode);
    if (currentRoom?.host_sync_only && role !== 'host') return;
    updateRoomActiveDocument(roomCode, documentId, page);
    io.to(roomCode).emit('document:selected', {
      documentId,
      page,
      by: `[${department}] ${name}`,
    });
  });

  socket.on('document:page', ({ page }) => {
    const currentRoom = getRoomByCode(roomCode);
    if (currentRoom?.host_sync_only && role !== 'host') return;
    const pageNum = Math.max(1, Number(page || 1));
    updateRoomPage(roomCode, pageNum);
    io.to(roomCode).emit('document:page-changed', {
      page: pageNum,
      by: `[${department}] ${name}`,
    });
  });

  socket.on('document:rotate', ({ documentId, page = 1, rotation = 0 }) => {
    if (!documentId) return;
    const currentRoom = getRoomByCode(roomCode);
    if (currentRoom?.host_sync_only && role !== 'host') return;
    const rotations = updateRoomRotation(roomCode, documentId, page, rotation);
    io.to(roomCode).emit('document:rotated', {
      documentId,
      page: Number(page || 1),
      rotation: ((Number(rotation || 0) % 360) + 360) % 360,
      rotations,
      by: `[${department}] ${name}`,
    });
  });

  // Host-only room lock & whiteboard lock controls
  socket.on('room:lock', ({ isLocked }) => {
    if (role !== 'host') return;
    const enabled = updateRoomLocked(roomCode, Boolean(isLocked));
    io.to(roomCode).emit('room:lock-updated', {
      isLocked: enabled,
      by: `[${department}] ${name}`,
    });
  });

  socket.on('room:annotations-lock', ({ annotationsLocked }) => {
    if (role !== 'host') return;
    const enabled = updateRoomAnnotationsLocked(roomCode, Boolean(annotationsLocked));
    io.to(roomCode).emit('room:annotations-lock-updated', {
      annotationsLocked: enabled,
      by: `[${department}] ${name}`,
    });
  });

  // Host-only force mute (single participant or mute all)
  socket.on('participant:mute', ({ socketId: targetSocketId, all = false }) => {
    if (role !== 'host') return;
    const byLabel = `[${department}] ${name}`;
    if (all) {
      let mutedCount = 0;
      for (const [sid, p] of roomMap.entries()) {
        if (sid === socket.id || p.role === 'host') continue;
        if (p.micOn) {
          p.micOn = false;
          mutedCount += 1;
        }
        io.to(sid).emit('media:force-mute', { by: byLabel });
      }
      broadcastParticipants(roomCode);
      io.to(roomCode).emit('participant:muted', {
        all: true,
        mutedCount,
        by: byLabel,
      });
      return;
    }
    if (!targetSocketId) return;
    const target = roomMap.get(targetSocketId);
    if (!target || target.socketId === socket.id || target.role === 'host') return;
    target.micOn = false;
    broadcastParticipants(roomCode);
    io.to(targetSocketId).emit('media:force-mute', { by: byLabel });
    io.to(roomCode).emit('participant:muted', {
      all: false,
      department: target.department,
      name: target.name,
      by: byLabel,
    });
  });

  const canAnnotateNow = () => {
    if (role === 'host') return true;
    const currentRoom = getRoomByCode(roomCode);
    return !currentRoom?.annotations_locked;
  };

  // Annotations
  socket.on('annotation:add', ({ documentId, page, type, data }) => {
    if (!documentId || !type || !data) return;
    if (!canAnnotateNow()) return;
    const saved = addAnnotation({
      id: crypto.randomUUID(),
      roomCode,
      documentId,
      page: Number(page || 1),
      type,
      data,
      authorDepartment: department,
      authorName: name,
    });
    io.to(roomCode).emit('annotation:added', saved);
  });

  socket.on('annotation:move', ({ annotationId, x, y }) => {
    if (!annotationId) return;
    if (!canAnnotateNow()) return;
    const clampedX = Math.min(1, Math.max(0, Number(x)));
    const clampedY = Math.min(1, Math.max(0, Number(y)));
    if (Number.isNaN(clampedX) || Number.isNaN(clampedY)) return;
    const updated = updateAnnotationData(roomCode, annotationId, {
      x: Number(clampedX.toFixed(4)),
      y: Number(clampedY.toFixed(4)),
    });
    if (updated) {
      io.to(roomCode).emit('annotation:updated', updated);
    }
  });

  socket.on('annotation:delete', ({ annotationId }) => {
    if (!annotationId) return;
    if (!canAnnotateNow()) return;
    deleteAnnotation(roomCode, annotationId);
    io.to(roomCode).emit('annotation:deleted', { annotationId });
  });

  socket.on('annotation:replace', ({ removeIds = [], addItems = [] }) => {
    if (!Array.isArray(removeIds) || removeIds.length === 0) return;
    if (!canAnnotateNow()) return;
    for (const id of removeIds) {
      if (id) deleteAnnotation(roomCode, id);
    }
    const added = [];
    for (const item of Array.isArray(addItems) ? addItems : []) {
      if (!item?.documentId || !item?.type || !item?.data) continue;
      const saved = addAnnotation({
        id: crypto.randomUUID(),
        roomCode,
        documentId: item.documentId,
        page: Number(item.page || 1),
        type: item.type,
        data: item.data,
        authorDepartment: item.authorDepartment || department,
        authorName: item.authorName || name,
      });
      added.push(saved);
    }
    io.to(roomCode).emit('annotation:replaced', { removeIds, added });
  });

  socket.on('annotation:clear', ({ documentId, page }) => {
    if (!documentId) return;
    // Only host can nuke all annotations on a page
    if (role !== 'host') return;
    const pageNum = Number(page || 1);
    clearPageAnnotations(roomCode, documentId, pageNum);
    io.to(roomCode).emit('annotation:cleared', {
      documentId,
      page: pageNum,
      by: `[${department}] ${name}`,
    });
  });

  // Live pointer cursor on document
  socket.on('cursor:move', ({ documentId, page, x, y, active }) => {
    socket.to(roomCode).emit('cursor:moved', {
      socketId: socket.id,
      department,
      name,
      color,
      documentId,
      page,
      x,
      y,
      active: active !== false,
    });
  });

  // Real-time laser pointer trail sync (ephemeral, fades out automatically)
  socket.on('laser:move', ({ documentId, page, x, y, active }) => {
    if (!canAnnotateNow()) return;
    socket.to(roomCode).emit('laser:moved', {
      socketId: socket.id,
      department,
      name,
      color,
      documentId,
      page,
      x,
      y,
      active: active !== false,
      ts: Date.now(),
    });
  });

  // Real-time Excel cell/row/column/range highlight sync
  socket.on(
    'sheet:highlight',
    ({ documentId, sheetIndex, mode = 'cell', startRow, startCol, endRow, endCol, label }) => {
      if (!documentId) return;
      if (!canAnnotateNow()) return;
      io.to(roomCode).emit('sheet:highlighted', {
        socketId: socket.id,
        documentId,
        sheetIndex: Number(sheetIndex || 1),
        mode,
        startRow: startRow !== undefined ? Number(startRow) : null,
        startCol: startCol !== undefined ? Number(startCol) : null,
        endRow: endRow !== undefined ? Number(endRow) : null,
        endCol: endCol !== undefined ? Number(endCol) : null,
        label: String(label || ''),
        by: `[${department}] ${name}`,
        color,
      });
    },
  );

  // Collaborative shared notes
  socket.on('notes:update', ({ notes }) => {
    if (typeof notes !== 'string') return;
    const updated = updateRoomNotes(roomCode, notes, `[${department}] ${name}`);
    socket.to(roomCode).emit('notes:updated', updated);
  });

  // Transcripts (live speech-to-text & manual entries)
  socket.on('transcript:interim', ({ text }) => {
    socket.to(roomCode).emit('transcript:interim', {
      socketId: socket.id,
      speakerDepartment: department,
      speakerName: name,
      color,
      text: String(text || ''),
    });
  });

  socket.on('transcript:add', ({ text, tag = 'normal', source = 'live', timestampMs }) => {
    const clean = String(text || '').trim();
    if (!clean) return;
    const entry = addTranscript({
      id: crypto.randomUUID(),
      roomCode,
      speakerDepartment: department,
      speakerName: name,
      text: clean,
      tag,
      source,
      timestampMs: timestampMs || Date.now(),
    });
    io.to(roomCode).emit('transcript:added', entry);
  });

  socket.on('transcript:update', ({ id, text, tag }) => {
    if (!id) return;
    const updated = updateTranscript(roomCode, id, { text, tag });
    if (updated) {
      io.to(roomCode).emit('transcript:updated', updated);
    }
  });

  socket.on('transcript:delete', ({ id }) => {
    if (!id) return;
    const existing = getTranscriptById(roomCode, id);
    if (!existing) return;
    const isAuthor =
      existing.speakerDepartment === department && existing.speakerName === name;
    if (role !== 'host' && !isAuthor) return;
    deleteTranscript(roomCode, id);
    io.to(roomCode).emit('transcript:deleted', { id });
  });

  // Chat messages
  socket.on('chat:send', ({ text }) => {
    const clean = String(text || '').trim();
    if (!clean) return;
    const msg = addMessage({
      id: crypto.randomUUID(),
      roomCode,
      senderDepartment: department,
      senderName: name,
      text: clean,
    });
    io.to(roomCode).emit('chat:added', msg);
  });

  // Host-only kick & unban controls
  socket.on('participant:kick', ({ socketId: targetSocketId }) => {
    if (role !== 'host' || !targetSocketId) return;
    const target = roomMap.get(targetSocketId);
    if (!target || target.socketId === socket.id || target.role === 'host') return;

    if (!kickedParticipantIds.has(roomCode)) {
      kickedParticipantIds.set(roomCode, new Set());
    }
    kickedParticipantIds.get(roomCode).add(target.participantId);

    if (!kickedIdentities.has(roomCode)) {
      kickedIdentities.set(roomCode, new Map());
    }
    const key = identityKey(target.department, target.name);
    const byLabel = `[${department}] ${name}`;
    kickedIdentities.get(roomCode).set(key, {
      key,
      department: target.department,
      name: target.name,
      by: byLabel,
      kickedAt: new Date().toISOString(),
    });

    // Remove target immediately from live room & notify others
    roomMap.delete(targetSocketId);
    broadcastParticipants(roomCode);
    io.to(roomCode).emit('peer:left', { socketId: targetSocketId });
    io.to(roomCode).emit('cursor:moved', { socketId: targetSocketId, active: false });
    io.to(roomCode).emit('laser:moved', { socketId: targetSocketId, active: false });
    io.to(roomCode).emit('transcript:interim', { socketId: targetSocketId, text: '' });

    // Notify and forcibly disconnect the kicked socket
    const targetSocket = io.sockets.sockets.get(targetSocketId);
    if (targetSocket) {
      targetSocket.leave(roomCode);
      targetSocket.emit('room:kicked', { by: byLabel });
      setTimeout(() => {
        try {
          targetSocket.disconnect(true);
        } catch {
          // ignore
        }
      }, 120);
    }

    io.to(roomCode).emit('participant:kicked', {
      department: target.department,
      name: target.name,
      by: byLabel,
      kickedList: getKickedList(roomCode),
    });
  });

  socket.on('participant:unban', ({ key }) => {
    if (role !== 'host' || !key) return;
    const map = kickedIdentities.get(roomCode);
    if (!map || !map.has(key)) return;
    const entry = map.get(key);
    map.delete(key);
    io.to(roomCode).emit('room:kicked-list', {
      kickedList: getKickedList(roomCode),
      unbanned: entry ? `[${entry.department}] ${entry.name}` : '',
      by: `[${department}] ${name}`,
    });
  });

  socket.on('disconnect', () => {
    roomMap.delete(socket.id);
    if (roomMap.size === 0) {
      liveRooms.delete(roomCode);
    }
    broadcastParticipants(roomCode);
    socket.to(roomCode).emit('peer:left', { socketId: socket.id });
    socket.to(roomCode).emit('cursor:moved', {
      socketId: socket.id,
      active: false,
    });
    socket.to(roomCode).emit('laser:moved', {
      socketId: socket.id,
      active: false,
    });
    socket.to(roomCode).emit('transcript:interim', {
      socketId: socket.id,
      text: '',
    });
  });
});

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`[DocMeet Server] listening on http://0.0.0.0:${PORT}`);
});
