import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import {
  Captions,
  Check,
  Circle,
  Copy,
  FileText,
  Hand,
  Lock,
  LogOut,
  Mic,
  MicOff,
  MonitorOff,
  MonitorUp,
  PanelRight,
  RefreshCw,
  Settings2,
  Square,
  Trash2,
  Unlock,
  Users,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react';
import {
  deleteRoom,
  fetchRoomState,
  loadAiConfig,
  saveAiConfig,
} from '../utils/api.js';
import { useWebRTC } from '../hooks/useWebRTC.js';
import { useSpeechTranscript } from '../hooks/useSpeechTranscript.js';
import VideoStrip from './VideoStrip.jsx';
import RemoteAudioLayer from './RemoteAudioLayer.jsx';
import DocumentStage from './DocumentStage.jsx';
import RightSidebar from './RightSidebar.jsx';
import AiSettingsModal from './AiSettingsModal.jsx';

function formatTimer(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function MeetingRoom({ session, onLeave }) {
  const { token, room: initialRoom, me } = session;
  const [room, setRoom] = useState(initialRoom);
  const [socket, setSocket] = useState(null);
  const [connected, setConnected] = useState(false);
  const [showDisconnectBanner, setShowDisconnectBanner] = useState(false);
  const [rtcConfig, setRtcConfig] = useState(null);

  const [participants, setParticipants] = useState([]);
  const [participantsHistory, setParticipantsHistory] = useState([]);
  const [kickedList, setKickedList] = useState([]);
  const [documents, setDocuments] = useState([]);
  const [activeDocumentId, setActiveDocumentId] = useState(
    initialRoom.activeDocumentId || null,
  );
  const [syncedPage, setSyncedPage] = useState(initialRoom.currentPage || 1);
  const [hostSyncOnly, setHostSyncOnly] = useState(Boolean(initialRoom.hostSyncOnly));
  const [isLocked, setIsLocked] = useState(Boolean(initialRoom.isLocked));
  const [annotationsLocked, setAnnotationsLocked] = useState(
    Boolean(initialRoom.annotationsLocked),
  );
  const [handRaised, setHandRaised] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [speakerGain, setSpeakerGain] = useState(1); // 0..2.5 (1 = 100%, >1 = voice boost)
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [audioUnlockSignal, setAudioUnlockSignal] = useState(0);
  const [audioMenuOpen, setAudioMenuOpen] = useState(false);
  const [rotations, setRotations] = useState(initialRoom.rotations || {});
  const [annotations, setAnnotations] = useState([]);
  const [remoteCursors, setRemoteCursors] = useState({});
  const [notes, setNotes] = useState(initialRoom.notes || '');
  const [notesMeta, setNotesMeta] = useState({
    updatedBy: initialRoom.notesUpdatedBy || '',
    updatedAt: initialRoom.notesUpdatedAt || '',
  });
  const [recordings, setRecordings] = useState([]);
  const [transcripts, setTranscripts] = useState([]);
  const [remoteInterims, setRemoteInterims] = useState({});
  const [messages, setMessages] = useState([]);
  const [summary, setSummary] = useState(null);
  const [serverEnvKeys, setServerEnvKeys] = useState({
    gemini: false,
    openai: false,
    claude: false,
    groq: false,
    custom: false,
  });

  const [showVideoStrip, setShowVideoStrip] = useState(true);
  const [showAiModal, setShowAiModal] = useState(false);
  const [aiConfig, setAiConfig] = useState(() => loadAiConfig());
  const [copied, setCopied] = useState(false);
  const [toasts, setToasts] = useState([]);

  const notesDebounceRef = useRef(null);
  const leftGuardRef = useRef(false);
  const audioMenuRef = useRef(null);
  const hadConnectedRef = useRef(false);
  const handRaisedRef = useRef(false);

  useEffect(() => {
    handRaisedRef.current = handRaised;
  }, [handRaised]);

  // Clean up debounced notes timer on unmount
  useEffect(() => {
    return () => {
      if (notesDebounceRef.current) clearTimeout(notesDebounceRef.current);
    };
  }, []);

  // Keep server awake while meeting is active (prevents idle sleep on cloud free tiers)
  useEffect(() => {
    const timer = window.setInterval(() => {
      fetch('/api/health').catch(() => {});
    }, 4 * 60 * 1000);
    return () => clearInterval(timer);
  }, []);

  // Show disconnect banner if initial connection takes too long (>2.5s)
  useEffect(() => {
    if (connected) {
      setShowDisconnectBanner(false);
      return undefined;
    }
    if (hadConnectedRef.current) {
      setShowDisconnectBanner(true);
      return undefined;
    }
    const t = window.setTimeout(() => {
      setShowDisconnectBanner(true);
    }, 2500);
    return () => clearTimeout(t);
  }, [connected]);

  // Auto-unlock browser audio playback on next user gesture if autoplay was blocked
  useEffect(() => {
    if (!autoplayBlocked) return undefined;
    const unlock = () => {
      setAudioUnlockSignal((n) => n + 1);
      setAutoplayBlocked(false);
    };
    window.addEventListener('pointerdown', unlock, { once: true });
    return () => window.removeEventListener('pointerdown', unlock);
  }, [autoplayBlocked]);

  // Close audio settings popover on outside click
  useEffect(() => {
    if (!audioMenuOpen) return undefined;
    const onOutside = (e) => {
      if (audioMenuRef.current && !audioMenuRef.current.contains(e.target)) {
        setAudioMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', onOutside);
    return () => document.removeEventListener('pointerdown', onOutside);
  }, [audioMenuOpen]);

  const leaveOnceWithAlert = useCallback(
    (msg) => {
      if (leftGuardRef.current) return;
      leftGuardRef.current = true;
      if (msg) window.alert(msg);
      onLeave();
    },
    [onLeave],
  );

  const pushToast = useCallback((message, type = 'info') => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((prev) => [...prev.slice(-3), { id, message, type }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, type === 'error' ? 7500 : 4200);
  }, []);

  const webrtc = useWebRTC({
    socket,
    roomCode: room.code,
    token,
    participants,
    rtcConfig,
    onToast: pushToast,
  });

  const speech = useSpeechTranscript({
    socket,
    onToast: pushToast,
  });

  // Hydrate full room state from REST API (used both on initial mount and on Socket.IO reconnect)
  const hydrateRoomState = useCallback(
    async ({ isReconnect = false } = {}) => {
      try {
        const data = await fetchRoomState(initialRoom.code, token);
        setRoom(data.room);
        setDocuments(data.documents || []);
        setActiveDocumentId(data.room.activeDocumentId || data.documents?.[0]?.id || null);
        setSyncedPage(data.room.currentPage || 1);
        setHostSyncOnly(Boolean(data.room.hostSyncOnly));
        setIsLocked(Boolean(data.room.isLocked));
        setAnnotationsLocked(Boolean(data.room.annotationsLocked));
        setRotations(data.room.rotations || {});
        setAnnotations(data.annotations || []);
        setNotes(data.room.notes || '');
        setNotesMeta({
          updatedBy: data.room.notesUpdatedBy || '',
          updatedAt: data.room.notesUpdatedAt || '',
        });
        setRecordings(data.recordings || []);
        setTranscripts(data.transcripts || []);
        setMessages(data.messages || []);
        setSummary(data.summary || null);
        setParticipants(data.participants || []);
        setParticipantsHistory(data.participantsHistory || []);
        setKickedList(data.kickedList || []);
        if (data.serverEnvKeys) setServerEnvKeys(data.serverEnvKeys);
        if (data.rtcConfig) setRtcConfig(data.rtcConfig);
      } catch (err) {
        if (!isReconnect) {
          pushToast(err.message || '載入會議室資料失敗', 'error');
          onLeave();
        }
      }
    },
    [initialRoom.code, token, onLeave, pushToast],
  );

  useEffect(() => {
    hydrateRoomState({ isReconnect: false });
  }, [hydrateRoomState]);

  // Connect Socket.IO with resilient automatic reconnection
  useEffect(() => {
    const s = io({
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 800,
      reconnectionDelayMax: 5000,
      timeout: 20000,
    });
    setSocket(s);

    s.on('connect', () => {
      setConnected(true);
      if (hadConnectedRef.current) {
        setRemoteCursors({});
        setRemoteInterims({});
        if (handRaisedRef.current) {
          s.emit('media:state', { handRaised: true });
        }
        hydrateRoomState({ isReconnect: true });
        pushToast('網路已恢復，已自動重新同步會議進度與語音連線。', 'success');
      } else {
        hadConnectedRef.current = true;
      }
    });
    s.on('disconnect', () => {
      setConnected(false);
      setRemoteCursors({});
      setRemoteInterims({});
    });
    s.on('connect_error', (err) => {
      if (err.message === 'KICKED') {
        leaveOnceWithAlert('您已被主持人移出此會議室。');
        return;
      }
      if (err.message === 'AUTH_INVALID' || err.message === 'ROOM_NOT_FOUND') {
        pushToast('會議室連線驗證已過期，請重新輸入密碼進入。', 'error');
        onLeave();
      }
    });

    s.on('room:participants', (list) => {
      setParticipants(list || []);
      // Merge any newly joined member into history display
      setParticipantsHistory((prev) => {
        const seen = new Set(prev.map((p) => `${p.department}::${p.name}`));
        const next = [...prev];
        for (const p of list || []) {
          const key = `${p.department}::${p.name}`;
          if (!seen.has(key)) {
            seen.add(key);
            next.push({ department: p.department, name: p.name, role: p.role });
          }
        }
        return next;
      });
    });

    s.on('document:added', ({ document, activeDocumentId: nextId, currentPage }) => {
      setDocuments((prev) => [document, ...prev.filter((d) => d.id !== document.id)]);
      if (nextId) setActiveDocumentId(nextId);
      if (currentPage) setSyncedPage(currentPage);
    });

    s.on(
      'document:deleted',
      ({ documentId, originalName, activeDocumentId: nextId, currentPage, rotations: nextRotations, by }) => {
        setDocuments((prev) => prev.filter((d) => d.id !== documentId));
        setAnnotations((prev) => prev.filter((a) => a.documentId !== documentId));
        setActiveDocumentId(nextId ?? null);
        setSyncedPage(currentPage || 1);
        if (nextRotations) setRotations(nextRotations);
        if (by && originalName) {
          pushToast(`${by} 已刪除文件「${originalName}」`);
        }
      },
    );

    s.on('document:selected', ({ documentId, page }) => {
      setActiveDocumentId(documentId);
      setSyncedPage(page || 1);
    });

    s.on('document:page-changed', ({ page }) => {
      if (page) setSyncedPage(page);
    });

    s.on('room:host-sync-updated', ({ hostSyncOnly: enabled, by }) => {
      setHostSyncOnly(Boolean(enabled));
      pushToast(
        enabled
          ? `${by} 已開啟「僅主持人控頁」模式（與會者仍可切至獨立瀏覽）`
          : `${by} 已開放全員皆可同步翻頁與調整文件方向`,
      );
    });

    s.on('document:rotated', ({ rotations: nextRotations }) => {
      if (nextRotations) setRotations(nextRotations);
    });

    s.on('annotation:added', (ann) => {
      setAnnotations((prev) => [...prev, ann]);
    });

    s.on('annotation:updated', (updated) => {
      setAnnotations((prev) =>
        prev.map((a) => (a.id === updated.id ? updated : a)),
      );
    });

    s.on('annotation:deleted', ({ annotationId }) => {
      setAnnotations((prev) => prev.filter((a) => a.id !== annotationId));
    });

    s.on('annotation:replaced', ({ removeIds = [], added = [] }) => {
      const removeSet = new Set(removeIds);
      setAnnotations((prev) => [
        ...prev.filter((a) => !removeSet.has(a.id)),
        ...added,
      ]);
    });

    s.on('annotation:cleared', ({ documentId, page }) => {
      setAnnotations((prev) =>
        prev.filter(
          (a) => !(a.documentId === documentId && Number(a.page) === Number(page)),
        ),
      );
    });

    s.on('cursor:moved', (cursor) => {
      setRemoteCursors((prev) => {
        if (!cursor.active) {
          const next = { ...prev };
          delete next[cursor.socketId];
          return next;
        }
        return { ...prev, [cursor.socketId]: cursor };
      });
    });

    s.on('notes:updated', ({ notes: nextNotes, notesUpdatedBy, notesUpdatedAt }) => {
      setNotes(nextNotes);
      setNotesMeta({ updatedBy: notesUpdatedBy, updatedAt: notesUpdatedAt });
    });

    s.on('recording:added', (rec) => {
      setRecordings((prev) => [rec, ...prev.filter((r) => r.id !== rec.id)]);
    });

    s.on('transcript:added', (entry) => {
      setTranscripts((prev) => [...prev, entry]);
    });

    s.on('transcript:updated', (updated) => {
      setTranscripts((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item)),
      );
    });

    s.on('transcript:deleted', ({ id }) => {
      setTranscripts((prev) => prev.filter((item) => item.id !== id));
    });

    s.on('transcript:interim', (payload) => {
      setRemoteInterims((prev) => {
        if (!payload.text) {
          const next = { ...prev };
          delete next[payload.socketId];
          return next;
        }
        return { ...prev, [payload.socketId]: payload };
      });
    });

    s.on('chat:added', (msg) => {
      setMessages((prev) => [...prev, msg]);
    });

    s.on('summary:updated', (savedSummary) => {
      setSummary(savedSummary);
    });

    s.on('room:lock-updated', ({ isLocked: locked, by }) => {
      setIsLocked(Boolean(locked));
      pushToast(
        locked
          ? `${by} 已鎖定會議室，不再開放新成員加入`
          : `${by} 已解除會議室鎖定，開放新成員憑密碼加入`,
      );
    });

    s.on('room:annotations-lock-updated', ({ annotationsLocked: locked, by }) => {
      setAnnotationsLocked(Boolean(locked));
      pushToast(
        locked
          ? `${by} 已鎖定白板標註與反白功能（目前僅主持人可編輯）`
          : `${by} 已解除白板鎖定，全員皆可進行標註與反白`,
      );
    });

    s.on('participant:muted', ({ all, department: dep, name: targetName, by }) => {
      if (all) {
        pushToast(`${by} 已執行「全員靜音」`);
      } else if (dep && targetName) {
        pushToast(`${by} 已將 [${dep}] ${targetName} 靜音`);
      }
    });

    s.on('participant:hand', ({ department: dep, name: speakerName, handRaised: raised }) => {
      if (raised && dep && speakerName) {
        pushToast(`✋ [${dep}] ${speakerName} 舉手請求發言`);
      }
    });

    s.on('room:closed', ({ by }) => {
      const msg =
        by !== `[${me.department}] ${me.name}`
          ? `主持人 ${by} 已結束並刪除此會議室，所有暫存檔案已清除。`
          : '';
      leaveOnceWithAlert(msg);
    });

    s.on('room:kicked', ({ by }) => {
      leaveOnceWithAlert(`您已被主持人 ${by} 移出此會議室。`);
    });

    s.on('participant:kicked', ({ department: dep, name: targetName, by, kickedList: nextList }) => {
      if (Array.isArray(nextList)) setKickedList(nextList);
      pushToast(`${by} 已將 [${dep}] ${targetName} 移出會議室`);
    });

    s.on('room:kicked-list', ({ kickedList: nextList, unbanned, by }) => {
      if (Array.isArray(nextList)) setKickedList(nextList);
      if (unbanned) {
        pushToast(`${by} 已解除封鎖 ${unbanned}（可重新輸入密碼加入）`, 'success');
      }
    });

    return () => {
      s.disconnect();
    };
  }, [token, onLeave, leaveOnceWithAlert, pushToast, hydrateRoomState]);

  const handleToggleHand = useCallback(() => {
    setHandRaised((prev) => {
      const next = !prev;
      socket?.emit('media:state', { handRaised: next });
      return next;
    });
  }, [socket]);

  const handleMuteParticipant = useCallback(
    (target) => {
      if (!target?.socketId || me.role !== 'host') return;
      socket?.emit('participant:mute', { socketId: target.socketId });
    },
    [socket, me.role],
  );

  const handleMuteAll = useCallback(() => {
    if (me.role !== 'host') return;
    socket?.emit('participant:mute', { all: true });
  }, [socket, me.role]);

  const handleKickParticipant = useCallback(
    (target) => {
      if (!target?.socketId || me.role !== 'host') return;
      const ok = window.confirm(
        `確定要將「[${target.department}] ${target.name}」移出此會議室嗎？\n移出後該成員會立即斷線，且在解除封鎖前無法重新進入。`,
      );
      if (!ok) return;
      socket?.emit('participant:kick', { socketId: target.socketId });
    },
    [socket, me.role],
  );

  const handleUnbanParticipant = useCallback(
    (entry) => {
      if (!entry?.key || me.role !== 'host') return;
      socket?.emit('participant:unban', { key: entry.key });
    },
    [socket, me.role],
  );

  const handleNotesChange = useCallback(
    (nextText) => {
      setNotes(nextText);
      setNotesMeta({
        updatedBy: `[${me.department}] ${me.name}`,
        updatedAt: new Date().toISOString(),
      });
      if (notesDebounceRef.current) clearTimeout(notesDebounceRef.current);
      notesDebounceRef.current = window.setTimeout(() => {
        socket?.emit('notes:update', { notes: nextText });
      }, 280);
    },
    [socket, me.department, me.name],
  );

  const handleInsertSummaryToNotes = useCallback(() => {
    if (!summary?.content?.markdown) return;
    const merged = `${notes.trim()}\n\n---\n\n${summary.content.markdown}`;
    handleNotesChange(merged);
    pushToast('已將重點整理匯入共筆討論文件。', 'success');
  }, [summary, notes, handleNotesChange, pushToast]);

  const handleCopyInvite = async () => {
    const inviteUrl = `${window.location.origin}/?room=${room.code}`;
    const text = `會議名稱：${room.title}\n會議室代碼：${room.code}\n加入連結：${inviteUrl}\n（請向主持人取得房間密碼，進房時需輸入單位與名稱）`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      pushToast('已複製會議邀請資訊（含連結與房間代碼）。', 'success');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      pushToast(`會議代碼：${room.code}`, 'info');
    }
  };

  const handleSaveAiConfig = (nextConfig) => {
    setAiConfig(nextConfig);
    saveAiConfig(nextConfig);
    pushToast('已更新 AI 整理與轉錄設定。', 'success');
  };

  const handleDeleteRoom = async () => {
    const confirmed = window.confirm(
      `確定要徹底結束並刪除會議室「${room.title} (${room.code})」嗎？\n\n此操作將立即清除房間內所有上傳的 PDF、圖片、錄音檔與逐字稿（刪除前建議先匯出 .md 與下載錄音）。`,
    );
    if (!confirmed) return;
    try {
      await deleteRoom(room.code, token);
      onLeave();
    } catch (err) {
      pushToast(err.message || '刪除會議室失敗', 'error');
    }
  };

  // Combine local & remote live captions for floating caption banner
  const activeCaption = speech.localInterim
    ? {
        speaker: `[${me.department}] ${me.name}`,
        text: speech.localInterim,
      }
    : Object.values(remoteInterims)[0]
      ? {
          speaker: `[${Object.values(remoteInterims)[0].speakerDepartment}] ${
            Object.values(remoteInterims)[0].speakerName
          }`,
          text: Object.values(remoteInterims)[0].text,
        }
      : null;

  const remotePeers = participants.filter((p) => p.socketId && p.socketId !== socket?.id);
  const connectedPeerCount = remotePeers.filter(
    (p) => webrtc.peerStates[p.socketId] === 'connected',
  ).length;
  const failedPeerCount = remotePeers.filter(
    (p) => webrtc.peerStates[p.socketId] === 'failed',
  ).length;
  const reconnectingPeerCount = remotePeers.filter(
    (p) => webrtc.peerStates[p.socketId] === 'reconnecting',
  ).length;

  return (
    <div className="room-shell">
      {/* Top Bar */}
      <header className="room-topbar">
        <div className="topbar-left">
          <div className="brand-mark" style={{ width: 32, height: 32 }} aria-hidden="true">
            <FileText size={16} />
          </div>
          <div className="room-title-wrap">
            <h1>{room.title}</h1>
          </div>
          <button
            id="btn-copy-room-code"
            type="button"
            className="room-code-pill"
            onClick={handleCopyInvite}
            title="點擊複製會議室代碼與邀請連結"
          >
            <span>{room.code}</span>
            {copied ? <Check size={13} /> : <Copy size={13} />}
          </button>
          <span
            className={`badge ${connected ? 'badge-accent' : 'badge-amber'}`}
            style={{ fontSize: 11.5 }}
          >
            {connected ? '即時同步中' : '重新連線中...'}
          </span>
        </div>

        <div className="topbar-right">
          {webrtc.isRecording && (
            <div className="rec-indicator" role="status" aria-live="polite">
              <span className="rec-dot" />
              REC {formatTimer(webrtc.recordingSeconds)}
            </div>
          )}

          <div className="identity-chip" title="您的會議身分">
            <span
              className="identity-dot"
              style={{ background: me.color || '#0F5C5C' }}
            />
            <span>
              <strong>{me.department}</strong> · {me.name}
            </span>
          </div>

          <button
            id="btn-open-ai-settings"
            type="button"
            className="btn btn-sm"
            onClick={() => setShowAiModal(true)}
          >
            <Settings2 size={14} /> AI 設定
          </button>

          {me.role === 'host' ? (
            <button
              id="btn-toggle-room-lock"
              type="button"
              className={`btn btn-sm ${isLocked ? 'btn-danger' : ''}`}
              onClick={() => socket?.emit('room:lock', { isLocked: !isLocked })}
              title="鎖定後新成員無法憑密碼進入，適合全員到齊後防止外人干擾"
            >
              {isLocked ? <Lock size={13} /> : <Unlock size={13} />}
              {isLocked ? '房間已鎖定' : '鎖定房間'}
            </button>
          ) : (
            isLocked && (
              <span className="badge badge-danger" style={{ fontSize: 11.5 }}>
                <Lock size={11} /> 已鎖房
              </span>
            )
          )}

          {me.role === 'host' && (
            <button
              id="btn-delete-room"
              type="button"
              className="btn btn-sm"
              style={{ color: 'var(--danger)', borderColor: '#f0b8b6', background: 'var(--danger-soft)' }}
              onClick={handleDeleteRoom}
              title="立即徹底結束會議並清除房間內所有檔案與逐字稿"
            >
              <Trash2 size={14} /> 結束並刪除房間
            </button>
          )}

          <button
            type="button"
            className={`btn btn-sm mobile-sidebar-toggle ${mobileSidebarOpen ? 'btn-primary' : ''}`}
            onClick={() => setMobileSidebarOpen((v) => !v)}
            title="開啟或收合逐字稿、討論與成員側欄"
          >
            <PanelRight size={14} /> 側欄
          </button>
        </div>
      </header>

      {/* Persistent Remote Audio Playback (stays active even when video strip is collapsed) */}
      <RemoteAudioLayer
        remoteStreams={webrtc.remoteStreams}
        volumeGain={speakerGain}
        unlockSignal={audioUnlockSignal}
        onAutoplayBlocked={setAutoplayBlocked}
      />

      {showDisconnectBanner && !connected && (
        <div className="reconnecting-banner" role="status" aria-live="polite">
          <WifiOff size={15} />
          <span>網路暫時中斷，正在自動重新連線並同步最新會議進度與語音...</span>
        </div>
      )}

      {autoplayBlocked && (
        <div
          className="audio-unlock-banner"
          role="button"
          tabIndex={0}
          onClick={() => {
            setAudioUnlockSignal((n) => n + 1);
            setAutoplayBlocked(false);
          }}
        >
          <VolumeX size={16} />
          <span>瀏覽器暫時靜音了會議語音 — 點擊這裡立即開啟對方聲音</span>
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="room-workspace">
        <main className="stage-column">
          {showVideoStrip && (
            <VideoStrip
              participants={participants}
              mySocketId={socket?.id}
              isHost={me.role === 'host'}
              onMuteParticipant={handleMuteParticipant}
              onKickParticipant={handleKickParticipant}
              peerStates={webrtc.peerStates}
              onReconnectPeer={webrtc.reconnectPeer}
              localStream={webrtc.localStream}
              remoteStreams={webrtc.remoteStreams}
            />
          )}

          <DocumentStage
            room={room}
            me={me}
            token={token}
            socket={socket}
            documents={documents}
            activeDocumentId={activeDocumentId}
            syncedPage={syncedPage}
            onSyncedPageChange={setSyncedPage}
            hostSyncOnly={hostSyncOnly}
            annotationsLocked={annotationsLocked}
            rotations={rotations}
            onRotationsChange={setRotations}
            annotations={annotations}
            remoteCursors={remoteCursors}
            notes={notes}
            notesMeta={notesMeta}
            onNotesChange={handleNotesChange}
            latestSummary={summary}
            onToast={pushToast}
          />

          {activeCaption && (
            <div className="live-caption-bar" aria-live="polite">
              <span className="live-caption-speaker">{activeCaption.speaker}：</span>
              <span>{activeCaption.text}</span>
            </div>
          )}

          {/* Bottom Media & Recording Control Dock */}
          <footer className="media-dock" aria-label="會議音訊與錄音控制列">
            <button
              id="btn-toggle-mic"
              type="button"
              className={`dock-btn ${webrtc.micOn ? 'active' : ''}`}
              onClick={webrtc.toggleMic}
            >
              {webrtc.micOn ? <Mic size={16} /> : <MicOff size={16} />}
              {webrtc.micOn ? '麥克風已開' : '開啟麥克風'}
              {webrtc.micOn && (
                <span className="mic-level-bar" title="即時收音音量">
                  <span
                    className="mic-level-fill"
                    style={{ width: `${Math.max(8, webrtc.micLevel)}%` }}
                  />
                </span>
              )}
            </button>

            {/* Speaker volume / voice boost + microphone selector */}
            <div ref={audioMenuRef} className="audio-popover-wrap">
              <button
                id="btn-audio-settings"
                type="button"
                className={`dock-btn ${speakerGain > 1 ? 'active' : ''}`}
                style={
                  failedPeerCount > 0 && speakerGain <= 1
                    ? { borderColor: 'var(--danger)', color: 'var(--danger)' }
                    : undefined
                }
                onClick={() => setAudioMenuOpen((v) => !v)}
                title="調整對方人聲放大音量（最高 250%）、切換麥克風與檢視語音連線狀態"
              >
                {failedPeerCount > 0 ? (
                  <WifiOff size={16} />
                ) : speakerGain === 0 ? (
                  <VolumeX size={16} />
                ) : (
                  <Volume2 size={16} />
                )}
                聲音 {Math.round(speakerGain * 100)}%
              </button>

              {audioMenuOpen && (
                <div className="audio-popover" role="dialog" aria-label="語音清晰度與裝置設定">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong style={{ fontSize: 12.5 }}>對方語音音量／人聲放大</strong>
                    <span
                      style={{
                        fontSize: 12,
                        fontFamily: 'var(--font-mono)',
                        fontWeight: 700,
                        color: speakerGain > 1 ? 'var(--accent)' : 'var(--ink-secondary)',
                      }}
                    >
                      {Math.round(speakerGain * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="250"
                    step="10"
                    value={Math.round(speakerGain * 100)}
                    onChange={(e) => setSpeakerGain(Number(e.target.value) / 100)}
                    style={{ width: '100%', accentColor: 'var(--accent)' }}
                  />
                  <div style={{ display: 'flex', gap: 4 }}>
                    {[
                      { label: '100% 正常', val: 1 },
                      { label: '160% 放大', val: 1.6 },
                      { label: '220% 超清晰', val: 2.2 },
                    ].map((preset) => (
                      <button
                        key={preset.val}
                        type="button"
                        className={`btn btn-sm ${
                          Math.abs(speakerGain - preset.val) < 0.05 ? 'btn-soft' : ''
                        }`}
                        style={{ flex: 1, height: 26, padding: '0 4px', fontSize: 11 }}
                        onClick={() => setSpeakerGain(preset.val)}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  {webrtc.audioInputs.length > 0 && (
                    <div className="field" style={{ gap: 4, marginTop: 2 }}>
                      <label htmlFor="select-mic-device" style={{ fontSize: 11.5 }}>
                        麥克風輸入裝置（避免誤用到遠距離視訊鏡頭麥克風）
                      </label>
                      <select
                        id="select-mic-device"
                        className="input"
                        style={{ padding: '5px 8px', fontSize: 12 }}
                        value={webrtc.selectedMicId}
                        onChange={(e) => webrtc.selectMicDevice(e.target.value)}
                      >
                        <option value="">系統預設麥克風</option>
                        {webrtc.audioInputs.map((d) => (
                          <option key={d.deviceId} value={d.deviceId}>
                            {d.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {remotePeers.length > 0 && (
                    <div className={`audio-conn-box ${failedPeerCount > 0 ? 'warn' : ''}`}>
                      <div>
                        <strong>語音連線狀態：</strong>
                        已連線 {connectedPeerCount}/{remotePeers.length} 人
                        {reconnectingPeerCount > 0 ? `（${reconnectingPeerCount} 人重連中）` : ''}
                        {webrtc.hasTurn ? ' · TURN 中繼已啟用' : ''}
                      </div>
                      {failedPeerCount > 0 && (
                        <div style={{ marginTop: 3 }}>
                          有 {failedPeerCount} 位成員語音通道受阻，可點下方重連；若在公司防火牆內，建議設定免費 Cloudflare TURN 中繼。
                        </div>
                      )}
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ flex: 1, justifyContent: 'center', fontSize: 12 }}
                      onClick={() => {
                        setAudioUnlockSignal((n) => n + 1);
                        setAutoplayBlocked(false);
                        pushToast('已重新喚醒所有與會者語音播放。', 'success');
                      }}
                    >
                      <Volume2 size={13} /> 喚醒播放
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-soft"
                      style={{ flex: 1, justifyContent: 'center', fontSize: 12 }}
                      onClick={() => {
                        setAudioUnlockSignal((n) => n + 1);
                        setAutoplayBlocked(false);
                        webrtc.reconnectAllPeers();
                      }}
                    >
                      <RefreshCw size={13} /> 重連語音
                    </button>
                  </div>
                </div>
              )}
            </div>

            <button
              id="btn-toggle-cam"
              type="button"
              className={`dock-btn ${webrtc.camOn ? 'active' : ''}`}
              onClick={webrtc.toggleCam}
            >
              {webrtc.camOn ? <Video size={16} /> : <VideoOff size={16} />}
              {webrtc.camOn ? '視訊已開' : '開啟視訊'}
            </button>

            <button
              id="btn-toggle-screen"
              type="button"
              className={`dock-btn ${webrtc.screenOn ? 'active' : ''}`}
              onClick={webrtc.toggleScreenShare}
              title="分享電腦螢幕或特定視窗給全房觀看（點擊視訊框可放大）"
            >
              {webrtc.screenOn ? <MonitorOff size={16} /> : <MonitorUp size={16} />}
              {webrtc.screenOn ? '停止分享螢幕' : '分享螢幕'}
            </button>

            <button
              id="btn-toggle-hand"
              type="button"
              className={`dock-btn ${handRaised ? 'active' : ''}`}
              style={
                handRaised
                  ? { background: '#fef3c7', borderColor: '#d97706', color: '#92400e' }
                  : undefined
              }
              onClick={handleToggleHand}
              title="舉手示意主持人請求發言"
            >
              <Hand size={16} />
              {handRaised ? '已舉手（點擊放下）' : '舉手發言'}
            </button>

            <button
              type="button"
              className={`dock-btn ${showVideoStrip ? '' : 'active'}`}
              onClick={() => setShowVideoStrip((v) => !v)}
              title="顯示或收合與會者視訊列"
            >
              <Users size={16} />
              {showVideoStrip ? '收合視訊列' : `顯示與會者 (${participants.length})`}
            </button>

            <button
              id="btn-toggle-caption"
              type="button"
              className={`dock-btn ${speech.listening ? 'active' : ''}`}
              onClick={speech.toggleListening}
            >
              <Captions size={16} />
              {speech.listening ? '即時逐字稿中' : '即時逐字稿'}
            </button>

            <button
              id="btn-toggle-record"
              type="button"
              className={`dock-btn ${webrtc.isRecording ? 'recording' : ''}`}
              onClick={() =>
                webrtc.isRecording ? webrtc.stopRecording() : webrtc.startRecording()
              }
            >
              {webrtc.isRecording ? (
                <>
                  <Square size={14} fill="currentColor" /> 停止錄音 ({formatTimer(webrtc.recordingSeconds)})
                </>
              ) : (
                <>
                  <Circle size={14} fill="#c43734" color="#c43734" /> 會議錄音
                </>
              )}
            </button>

            <button
              id="btn-leave-room"
              type="button"
              className="dock-btn leave"
              onClick={onLeave}
            >
              <LogOut size={16} /> 離開會議
            </button>
          </footer>
        </main>

        {mobileSidebarOpen && (
          <div
            className="sidebar-backdrop"
            onClick={() => setMobileSidebarOpen(false)}
          />
        )}

        <RightSidebar
          room={room}
          me={me}
          token={token}
          socket={socket}
          participants={participants}
          participantsHistory={participantsHistory}
          kickedList={kickedList}
          onMuteParticipant={handleMuteParticipant}
          onMuteAll={handleMuteAll}
          onKickParticipant={handleKickParticipant}
          onUnbanParticipant={handleUnbanParticipant}
          mobileOpen={mobileSidebarOpen}
          onCloseMobile={() => setMobileSidebarOpen(false)}
          transcripts={transcripts}
          recordings={recordings}
          messages={messages}
          summary={summary}
          speech={speech}
          aiConfig={aiConfig}
          onOpenAiSettings={() => setShowAiModal(true)}
          onInsertSummaryToNotes={handleInsertSummaryToNotes}
          onToast={pushToast}
        />
      </div>

      {showAiModal && (
        <AiSettingsModal
          token={token}
          config={aiConfig}
          serverEnvKeys={serverEnvKeys}
          onSave={handleSaveAiConfig}
          onClose={() => setShowAiModal(false)}
        />
      )}

      {toasts.length > 0 && (
        <div className="toast-stack" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`toast ${t.type}`}>
              {t.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
