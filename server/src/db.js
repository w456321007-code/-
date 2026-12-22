import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(__dirname, '../data');
export const UPLOADS_DIR = process.env.UPLOADS_DIR
  ? path.resolve(process.env.UPLOADS_DIR)
  : path.resolve(__dirname, '../uploads');
export const DOCS_DIR = path.join(UPLOADS_DIR, 'documents');
export const RECORDINGS_DIR = path.join(UPLOADS_DIR, 'recordings');

for (const dir of [DATA_DIR, UPLOADS_DIR, DOCS_DIR, RECORDINGS_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

const dbPath = path.join(DATA_DIR, 'docmeet.db');
const db = new DatabaseSync(dbPath);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA busy_timeout = 5000;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS rooms (
    code TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    host_department TEXT NOT NULL,
    host_name TEXT NOT NULL,
    active_document_id TEXT,
    current_page INTEGER NOT NULL DEFAULT 1,
    host_sync_only INTEGER NOT NULL DEFAULT 0,
    is_listed INTEGER NOT NULL DEFAULT 1,
    rotations_json TEXT NOT NULL DEFAULT '{}',
    notes TEXT NOT NULL DEFAULT '',
    notes_updated_by TEXT,
    notes_updated_at TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS participants_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_code TEXT NOT NULL,
    department TEXT NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'participant',
    joined_at TEXT NOT NULL,
    FOREIGN KEY (room_code) REFERENCES rooms(code) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY,
    room_code TEXT NOT NULL,
    original_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    file_path TEXT NOT NULL,
    size INTEGER NOT NULL,
    uploaded_by_department TEXT NOT NULL,
    uploaded_by_name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (room_code) REFERENCES rooms(code) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS annotations (
    id TEXT PRIMARY KEY,
    room_code TEXT NOT NULL,
    document_id TEXT NOT NULL,
    page INTEGER NOT NULL DEFAULT 1,
    type TEXT NOT NULL,
    data TEXT NOT NULL,
    author_department TEXT NOT NULL,
    author_name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (room_code) REFERENCES rooms(code) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS recordings (
    id TEXT PRIMARY KEY,
    room_code TEXT NOT NULL,
    original_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    file_path TEXT NOT NULL,
    duration_sec REAL NOT NULL DEFAULT 0,
    recorded_by_department TEXT NOT NULL,
    recorded_by_name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (room_code) REFERENCES rooms(code) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS transcripts (
    id TEXT PRIMARY KEY,
    room_code TEXT NOT NULL,
    speaker_department TEXT NOT NULL,
    speaker_name TEXT NOT NULL,
    text TEXT NOT NULL,
    tag TEXT NOT NULL DEFAULT 'normal',
    source TEXT NOT NULL DEFAULT 'live',
    timestamp_ms INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (room_code) REFERENCES rooms(code) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    room_code TEXT NOT NULL,
    sender_department TEXT NOT NULL,
    sender_name TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (room_code) REFERENCES rooms(code) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS summaries (
    id TEXT PRIMARY KEY,
    room_code TEXT NOT NULL,
    provider TEXT NOT NULL,
    content TEXT NOT NULL,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (room_code) REFERENCES rooms(code) ON DELETE CASCADE
  );
`);

export function createRoom({
  code,
  title,
  passwordHash,
  hostDepartment,
  hostName,
  hostKey = '',
  defaultNotes,
  isListed = true,
}) {
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT INTO rooms (code, title, password_hash, host_department, host_name, host_key, is_listed, notes, notes_updated_by, notes_updated_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  stmt.run(
    code,
    title,
    passwordHash,
    hostDepartment,
    hostName,
    hostKey,
    isListed ? 1 : 0,
    defaultNotes,
    `[${hostDepartment}] ${hostName}`,
    now,
    now,
  );
  return getRoomByCode(code);
}

export function getRoomByCode(code) {
  return db.prepare('SELECT * FROM rooms WHERE code = ?').get(code) || null;
}

export function listRecentRooms(limit = 12) {
  return db
    .prepare(
      `SELECT
         r.code,
         r.title,
         r.host_department,
         r.host_name,
         r.is_locked,
         r.created_at,
         (SELECT COUNT(*) FROM documents d WHERE d.room_code = r.code) AS doc_count,
         (SELECT COUNT(*) FROM transcripts t WHERE t.room_code = r.code) AS transcript_count
       FROM rooms r
       WHERE r.is_listed = 1
       ORDER BY r.created_at DESC
       LIMIT ?`,
    )
    .all(limit);
}

export function deleteRoomCascade(roomCode) {
  const docs = db
    .prepare('SELECT file_path FROM documents WHERE room_code = ?')
    .all(roomCode);
  const recs = db
    .prepare('SELECT file_path FROM recordings WHERE room_code = ?')
    .all(roomCode);

  db.prepare('DELETE FROM rooms WHERE code = ?').run(roomCode);

  for (const row of [...docs, ...recs]) {
    if (row?.file_path && !/^https?:\/\//i.test(row.file_path)) {
      try {
        fs.unlinkSync(row.file_path);
      } catch {
        // ignore missing files
      }
    }
  }
}

export function logParticipantJoin({ roomCode, department, name, role }) {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO participants_log (room_code, department, name, role, joined_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(roomCode, department, name, role, now);
}

export function listParticipantsHistory(roomCode) {
  return db
    .prepare(
      `SELECT DISTINCT department, name, role
       FROM participants_log
       WHERE room_code = ?
       ORDER BY id ASC`,
    )
    .all(roomCode);
}

// Safe column migrations for existing databases
for (const sql of [
  'ALTER TABLE rooms ADD COLUMN host_sync_only INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE rooms ADD COLUMN is_listed INTEGER NOT NULL DEFAULT 1',
  "ALTER TABLE rooms ADD COLUMN rotations_json TEXT NOT NULL DEFAULT '{}'",
  "ALTER TABLE rooms ADD COLUMN host_key TEXT NOT NULL DEFAULT ''",
  'ALTER TABLE rooms ADD COLUMN is_locked INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE rooms ADD COLUMN annotations_locked INTEGER NOT NULL DEFAULT 0',
]) {
  try {
    db.exec(sql);
  } catch {
    // column already exists
  }
}

export function updateRoomActiveDocument(roomCode, documentId, page = 1) {
  db.prepare(
    `UPDATE rooms SET active_document_id = ?, current_page = ? WHERE code = ?`,
  ).run(documentId, page, roomCode);
}

export function updateRoomPage(roomCode, page) {
  db.prepare(`UPDATE rooms SET current_page = ? WHERE code = ?`).run(page, roomCode);
}

export function updateRoomHostSyncOnly(roomCode, hostSyncOnly) {
  db.prepare(`UPDATE rooms SET host_sync_only = ? WHERE code = ?`).run(
    hostSyncOnly ? 1 : 0,
    roomCode,
  );
  return Boolean(hostSyncOnly);
}

export function updateRoomLocked(roomCode, isLocked) {
  db.prepare(`UPDATE rooms SET is_locked = ? WHERE code = ?`).run(
    isLocked ? 1 : 0,
    roomCode,
  );
  return Boolean(isLocked);
}

export function updateRoomAnnotationsLocked(roomCode, annotationsLocked) {
  db.prepare(`UPDATE rooms SET annotations_locked = ? WHERE code = ?`).run(
    annotationsLocked ? 1 : 0,
    roomCode,
  );
  return Boolean(annotationsLocked);
}

export function updateRoomRotation(roomCode, documentId, page, rotation) {
  const room = getRoomByCode(roomCode);
  if (!room) return {};
  let map = {};
  try {
    map = JSON.parse(room.rotations_json || '{}');
  } catch {
    map = {};
  }
  const normalized = ((Number(rotation || 0) % 360) + 360) % 360;
  const key = `${documentId}:${Number(page || 1)}`;
  if (normalized === 0) {
    delete map[key];
  } else {
    map[key] = normalized;
  }
  db.prepare(`UPDATE rooms SET rotations_json = ? WHERE code = ?`).run(
    JSON.stringify(map),
    roomCode,
  );
  return map;
}

export function updateRoomNotes(roomCode, notes, updatedBy) {
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE rooms SET notes = ?, notes_updated_by = ?, notes_updated_at = ? WHERE code = ?`,
  ).run(notes, updatedBy, now, roomCode);
  return { notes, notesUpdatedBy: updatedBy, notesUpdatedAt: now };
}

export function addDocument(doc) {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO documents (id, room_code, original_name, mime_type, file_path, size, uploaded_by_department, uploaded_by_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    doc.id,
    doc.roomCode,
    doc.originalName,
    doc.mimeType,
    doc.filePath,
    doc.size,
    doc.uploadedByDepartment,
    doc.uploadedByName,
    now,
  );
  return getDocumentById(doc.id);
}

export function getDocumentById(id) {
  return db.prepare('SELECT * FROM documents WHERE id = ?').get(id) || null;
}

export function listDocuments(roomCode) {
  return db
    .prepare(
      `SELECT
         id,
         room_code,
         original_name,
         mime_type,
         size,
         CASE WHEN mime_type LIKE 'embed/%' THEN file_path ELSE NULL END AS embed_url,
         uploaded_by_department,
         uploaded_by_name,
         created_at
       FROM documents
       WHERE room_code = ?
       ORDER BY created_at DESC`,
    )
    .all(roomCode);
}

export function deleteDocumentCascade(roomCode, documentId) {
  const doc = db
    .prepare('SELECT * FROM documents WHERE room_code = ? AND id = ?')
    .get(roomCode, documentId);
  if (!doc) return null;

  db.prepare('DELETE FROM annotations WHERE room_code = ? AND document_id = ?').run(
    roomCode,
    documentId,
  );
  db.prepare('DELETE FROM documents WHERE room_code = ? AND id = ?').run(
    roomCode,
    documentId,
  );

  // Clean up rotations belonging to this document
  const room = getRoomByCode(roomCode);
  let nextRotations = {};
  if (room) {
    try {
      nextRotations = JSON.parse(room.rotations_json || '{}');
    } catch {
      nextRotations = {};
    }
    const prefix = `${documentId}:`;
    for (const key of Object.keys(nextRotations)) {
      if (key.startsWith(prefix)) {
        delete nextRotations[key];
      }
    }
    db.prepare('UPDATE rooms SET rotations_json = ? WHERE code = ?').run(
      JSON.stringify(nextRotations),
      roomCode,
    );
  }

  // Update room active document if we just deleted the active one
  const remaining = listDocuments(roomCode);
  let nextActiveDocumentId = room?.active_document_id || null;
  let nextPage = room?.current_page || 1;
  if (nextActiveDocumentId === documentId) {
    nextActiveDocumentId = remaining[0]?.id || null;
    nextPage = 1;
    updateRoomActiveDocument(roomCode, nextActiveDocumentId, nextPage);
  }

  // Delete physical file from disk (skip cloud embed URLs)
  if (doc.file_path && !/^https?:\/\//i.test(doc.file_path)) {
    try {
      fs.unlinkSync(doc.file_path);
    } catch {
      // ignore missing file
    }
  }

  return {
    deletedDoc: doc,
    nextActiveDocumentId,
    nextPage,
    nextRotations,
  };
}

export function addAnnotation(ann) {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO annotations (id, room_code, document_id, page, type, data, author_department, author_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    ann.id,
    ann.roomCode,
    ann.documentId,
    ann.page,
    ann.type,
    JSON.stringify(ann.data),
    ann.authorDepartment,
    ann.authorName,
    now,
  );
  return formatAnnotation(
    db.prepare('SELECT * FROM annotations WHERE id = ?').get(ann.id),
  );
}

export function listAnnotations(roomCode) {
  const rows = db
    .prepare(
      `SELECT * FROM annotations WHERE room_code = ? ORDER BY created_at ASC`,
    )
    .all(roomCode);
  return rows.map(formatAnnotation);
}

export function deleteAnnotation(roomCode, annotationId) {
  db.prepare(`DELETE FROM annotations WHERE room_code = ? AND id = ?`).run(
    roomCode,
    annotationId,
  );
}

export function updateAnnotationData(roomCode, annotationId, patch = {}) {
  const existing = db
    .prepare('SELECT * FROM annotations WHERE room_code = ? AND id = ?')
    .get(roomCode, annotationId);
  if (!existing) return null;
  let current = {};
  try {
    current = JSON.parse(existing.data);
  } catch {
    current = {};
  }
  const merged = { ...current, ...patch };
  db.prepare(`UPDATE annotations SET data = ? WHERE room_code = ? AND id = ?`).run(
    JSON.stringify(merged),
    roomCode,
    annotationId,
  );
  return formatAnnotation(
    db.prepare('SELECT * FROM annotations WHERE id = ?').get(annotationId),
  );
}

export function clearPageAnnotations(roomCode, documentId, page) {
  db.prepare(
    `DELETE FROM annotations WHERE room_code = ? AND document_id = ? AND page = ?`,
  ).run(roomCode, documentId, page);
}

function formatAnnotation(row) {
  if (!row) return null;
  let parsed = {};
  try {
    parsed = JSON.parse(row.data);
  } catch {
    parsed = {};
  }
  return {
    id: row.id,
    roomCode: row.room_code,
    documentId: row.document_id,
    page: row.page,
    type: row.type,
    data: parsed,
    authorDepartment: row.author_department,
    authorName: row.author_name,
    createdAt: row.created_at,
  };
}

export function addRecording(rec) {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO recordings (id, room_code, original_name, mime_type, file_path, duration_sec, recorded_by_department, recorded_by_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    rec.id,
    rec.roomCode,
    rec.originalName,
    rec.mimeType,
    rec.filePath,
    rec.durationSec || 0,
    rec.recordedByDepartment,
    rec.recordedByName,
    now,
  );
  return getRecordingById(rec.id);
}

export function getRecordingById(id) {
  return db.prepare('SELECT * FROM recordings WHERE id = ?').get(id) || null;
}

export function listRecordings(roomCode) {
  return db
    .prepare(
      `SELECT id, room_code, original_name, mime_type, duration_sec, recorded_by_department, recorded_by_name, created_at
       FROM recordings
       WHERE room_code = ?
       ORDER BY created_at DESC`,
    )
    .all(roomCode);
}

export function addTranscript(entry) {
  const now = new Date().toISOString();
  const timestampMs = entry.timestampMs ?? Date.now();
  db.prepare(
    `INSERT INTO transcripts (id, room_code, speaker_department, speaker_name, text, tag, source, timestamp_ms, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    entry.id,
    entry.roomCode,
    entry.speakerDepartment,
    entry.speakerName,
    entry.text,
    entry.tag || 'normal',
    entry.source || 'live',
    timestampMs,
    now,
  );
  return formatTranscript(
    db.prepare('SELECT * FROM transcripts WHERE id = ?').get(entry.id),
  );
}

export function updateTranscript(roomCode, id, { text, tag }) {
  const existing = db
    .prepare('SELECT * FROM transcripts WHERE room_code = ? AND id = ?')
    .get(roomCode, id);
  if (!existing) return null;
  const nextText = typeof text === 'string' ? text : existing.text;
  const nextTag = typeof tag === 'string' ? tag : existing.tag;
  db.prepare(
    `UPDATE transcripts SET text = ?, tag = ? WHERE room_code = ? AND id = ?`,
  ).run(nextText, nextTag, roomCode, id);
  return formatTranscript(
    db.prepare('SELECT * FROM transcripts WHERE id = ?').get(id),
  );
}

export function getTranscriptById(roomCode, id) {
  const row = db
    .prepare('SELECT * FROM transcripts WHERE room_code = ? AND id = ?')
    .get(roomCode, id);
  return formatTranscript(row);
}

export function deleteTranscript(roomCode, id) {
  db.prepare('DELETE FROM transcripts WHERE room_code = ? AND id = ?').run(
    roomCode,
    id,
  );
}

export function listTranscripts(roomCode) {
  return db
    .prepare(
      `SELECT * FROM transcripts WHERE room_code = ? ORDER BY timestamp_ms ASC, created_at ASC`,
    )
    .all(roomCode)
    .map(formatTranscript);
}

function formatTranscript(row) {
  if (!row) return null;
  return {
    id: row.id,
    roomCode: row.room_code,
    speakerDepartment: row.speaker_department,
    speakerName: row.speaker_name,
    text: row.text,
    tag: row.tag,
    source: row.source,
    timestampMs: row.timestamp_ms,
    createdAt: row.created_at,
  };
}

export function addMessage(msg) {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO messages (id, room_code, sender_department, sender_name, text, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    msg.id,
    msg.roomCode,
    msg.senderDepartment,
    msg.senderName,
    msg.text,
    now,
  );
  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(msg.id);
  return {
    id: row.id,
    roomCode: row.room_code,
    senderDepartment: row.sender_department,
    senderName: row.sender_name,
    text: row.text,
    createdAt: row.created_at,
  };
}

export function listMessages(roomCode) {
  return db
    .prepare(
      `SELECT * FROM messages WHERE room_code = ? ORDER BY created_at ASC`,
    )
    .all(roomCode)
    .map((row) => ({
      id: row.id,
      roomCode: row.room_code,
      senderDepartment: row.sender_department,
      senderName: row.sender_name,
      text: row.text,
      createdAt: row.created_at,
    }));
}

export function saveSummary({ id, roomCode, provider, content, createdBy }) {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO summaries (id, room_code, provider, content, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, roomCode, provider, JSON.stringify(content), createdBy, now);
  return getLatestSummary(roomCode);
}

export function getLatestSummary(roomCode) {
  const row = db
    .prepare(
      `SELECT * FROM summaries WHERE room_code = ? ORDER BY created_at DESC LIMIT 1`,
    )
    .get(roomCode);
  if (!row) return null;
  let parsed = {};
  try {
    parsed = JSON.parse(row.content);
  } catch {
    parsed = {};
  }
  return {
    id: row.id,
    roomCode: row.room_code,
    provider: row.provider,
    content: parsed,
    createdBy: row.created_by,
    createdAt: row.created_at,
  };
}
