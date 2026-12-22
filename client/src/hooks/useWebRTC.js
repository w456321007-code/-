import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchRtcConfig, uploadRecordingBlob } from '../utils/api.js';

const DEFAULT_ICE_SERVERS = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
};

function buildAudioConstraints(deviceId = '') {
  return {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    channelCount: { ideal: 1 },
    ...(deviceId ? { deviceId: { ideal: deviceId } } : {}),
  };
}

// Tune Opus SDP for crisp speech clarity + packet-loss resilience (in-band FEC + 64kbps voice)
// Note: only append valid Opus fmtp parameters (never non-standard ptime inside a=fmtp)
function enhanceOpusSdp(sdp) {
  if (!sdp || typeof sdp !== 'string') return sdp;
  const opusMatch = sdp.match(/a=rtpmap:(\d+)\s+opus\/48000/i);
  if (!opusMatch) return sdp;
  const pt = opusMatch[1];
  const fmtpRe = new RegExp(`(a=fmtp:${pt}\\s+[^\\r\\n]+)`, 'i');
  if (fmtpRe.test(sdp)) {
    return sdp.replace(fmtpRe, (line) => {
      let next = line;
      if (!/useinbandfec=/i.test(next)) next += ';useinbandfec=1';
      if (!/maxaveragebitrate=/i.test(next)) next += ';maxaveragebitrate=64000';
      return next;
    });
  }
  return sdp.replace(
    new RegExp(`(a=rtpmap:${pt}\\s+opus\\/48000[^\\r\\n]*)`, 'i'),
    `$1\r\na=fmtp:${pt} minptime=10;useinbandfec=1;maxaveragebitrate=64000`,
  );
}

// Safari / Firefox can reject SDP munging with InvalidModificationError — fall back cleanly to raw SDP
async function safeSetLocalDescription(pc, desc) {
  try {
    const tuned = { type: desc.type, sdp: enhanceOpusSdp(desc.sdp) };
    await pc.setLocalDescription(tuned);
  } catch {
    await pc.setLocalDescription(desc);
  }
}

function describeMediaError(err, isVideo) {
  const kind = isVideo ? '鏡頭' : '麥克風';
  const name = err?.name || '';
  const ua = navigator.userAgent || '';
  const isInApp = /Line\/|FBAN|FBAV|Instagram|MicroMessenger/i.test(ua);
  if (isInApp) {
    return `偵測到您正在使用 LINE／社群 App 內建瀏覽器，常會封鎖${kind}。請點右上角改用「Safari」或「Chrome」開啟此連結。`;
  }
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return `${kind}權限被封鎖：請點擊網址列左側的權限圖示允許使用${kind}，並確認手機／電腦系統隱私權未關閉瀏覽器權限。`;
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return `找不到可用的${kind}裝置：請確認耳機或麥克風已正確連接，並在系統音效設定中啟用。`;
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return `${kind}正被其他軟體佔用（如 LINE／Teams／Zoom）或裝置無回應，請先關閉其他通話程式後重試。`;
  }
  if (name === 'OverconstrainedError') {
    return `${kind}裝置設定不相容，請嘗試於「聲音 %」選單切換為「系統預設麥克風」後重試。`;
  }
  return `無法開啟${kind}：請檢查瀏覽器權限或裝置連線（${name || err?.message || '未知錯誤'}）。`;
}

function applyAudioSenderBitrate(pc) {
  if (!pc?.getSenders) return;
  for (const sender of pc.getSenders()) {
    if (sender.track?.kind !== 'audio') continue;
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      params.encodings[0].maxBitrate = 64000;
      sender.setParameters(params).catch?.(() => {});
    } catch {
      // ignore unsupported browser parameter APIs
    }
  }
}

export function useWebRTC({
  socket,
  roomCode,
  token,
  participants = [],
  rtcConfig = null,
  onToast,
}) {
  const [localStream, setLocalStream] = useState(null);
  const [micOn, setMicOn] = useState(false);
  const [camOn, setCamOn] = useState(false);
  const [screenOn, setScreenOn] = useState(false);
  const [remoteStreams, setRemoteStreams] = useState({});
  const [peerStates, setPeerStates] = useState({}); // { [socketId]: 'connecting' | 'connected' | 'reconnecting' | 'failed' }
  const [hasTurn, setHasTurn] = useState(Boolean(rtcConfig?.hasTurn));
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [audioInputs, setAudioInputs] = useState([]);
  const [selectedMicId, setSelectedMicId] = useState('');
  const [micLevel, setMicLevel] = useState(0);
  const [reconnectEpoch, setReconnectEpoch] = useState(0);

  const rtcConfigRef = useRef(
    Array.isArray(rtcConfig?.iceServers) && rtcConfig.iceServers.length > 0
      ? { iceServers: rtcConfig.iceServers }
      : DEFAULT_ICE_SERVERS,
  );
  const localStreamRef = useRef(null);
  const selectedMicIdRef = useRef('');
  const participantsRef = useRef(participants);
  const peersRef = useRef(new Map());
  const pendingCandidatesRef = useRef(new Map());
  const remoteTracksRef = useRef(new Map()); // Map<socketId, Map<trackId, MediaStreamTrack>>
  const remoteStreamsRef = useRef(new Map());

  // Perfect Negotiation & auto-recovery tracking refs
  const makingOfferPeersRef = useRef(new Set());
  const pendingOfferPeersRef = useRef(new Map()); // Map<socketId, { iceRestart?: boolean }>
  const iceRestartTimersRef = useRef(new Map()); // Map<socketId, timerId>
  const iceRestartAttemptsRef = useRef(new Map()); // Map<socketId, number>
  const lastSocketIdRef = useRef('');
  const micOnRef = useRef(false);
  const camOnRef = useRef(false);
  const screenOnRef = useRef(false);
  const isRecordingRef = useRef(false);
  const expectedStopTracksRef = useRef(new WeakSet());

  // Audio mixing & MediaRecorder refs
  const audioCtxRef = useRef(null);
  const mixDestRef = useRef(null);
  const connectedSourcesRef = useRef(new Set());
  const mediaRecorderRef = useRef(null);
  const recordedChunksRef = useRef([]);
  const recordStartRef = useRef(0);
  const recordTimerRef = useRef(null);

  useEffect(() => {
    micOnRef.current = micOn;
  }, [micOn]);
  useEffect(() => {
    camOnRef.current = camOn;
  }, [camOn]);
  useEffect(() => {
    screenOnRef.current = screenOn;
  }, [screenOn]);
  useEffect(() => {
    isRecordingRef.current = isRecording;
  }, [isRecording]);

  // Apply rtcConfig provided directly by room state immediately
  useEffect(() => {
    if (Array.isArray(rtcConfig?.iceServers) && rtcConfig.iceServers.length > 0) {
      rtcConfigRef.current = { iceServers: rtcConfig.iceServers };
      setHasTurn(Boolean(rtcConfig.hasTurn));
    }
  }, [rtcConfig]);

  const refreshAudioDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const mics = devices
        .filter((d) => d.kind === 'audioinput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `麥克風裝置 ${idx + 1}`,
        }));
      setAudioInputs(mics);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    refreshAudioDevices();
    if (!navigator.mediaDevices?.addEventListener) return undefined;
    navigator.mediaDevices.addEventListener('devicechange', refreshAudioDevices);
    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', refreshAudioDevices);
    };
  }, [refreshAudioDevices]);

  // Live microphone volume meter & speaking indicator broadcast
  useEffect(() => {
    const audioTrack = localStream?.getAudioTracks().find((t) => t.readyState === 'live');
    if (!micOn || !audioTrack) {
      setMicLevel(0);
      socket?.emit('media:state', { isSpeaking: false });
      return undefined;
    }

    let rafId = null;
    let ctx = null;
    let lastSpeaking = false;
    let lastChangeAt = 0;

    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return undefined;
      ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(new MediaStream([audioTrack]));
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.7;
      source.connect(analyser);

      const data = new Uint8Array(analyser.frequencyBinCount);
      let frameCount = 0;

      const tick = () => {
        analyser.getByteTimeDomainData(data);
        let sumSq = 0;
        for (let i = 0; i < data.length; i += 1) {
          const norm = (data[i] - 128) / 128;
          sumSq += norm * norm;
        }
        const rms = Math.sqrt(sumSq / data.length);
        const level = Math.min(100, Math.round(rms * 380));
        frameCount += 1;
        if (frameCount % 3 === 0) {
          setMicLevel(level);
        }
        const now = Date.now();
        const speakingNow = level >= 12;
        if (speakingNow !== lastSpeaking && now - lastChangeAt > 260) {
          lastSpeaking = speakingNow;
          lastChangeAt = now;
          socket?.emit('media:state', { isSpeaking: speakingNow });
        }
        rafId = window.requestAnimationFrame(tick);
      };
      rafId = window.requestAnimationFrame(tick);
    } catch {
      // ignore if AudioContext cannot start
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      if (ctx) {
        try {
          ctx.close();
        } catch {
          // ignore
        }
      }
      setMicLevel(0);
      if (lastSpeaking) {
        socket?.emit('media:state', { isSpeaking: false });
      }
    };
  }, [micOn, localStream, socket]);

  // Fallback hydrate server ICE/TURN config if not yet received via room state
  useEffect(() => {
    if (!token) return undefined;
    let cancelled = false;
    fetchRtcConfig(token)
      .then((cfg) => {
        if (!cancelled && Array.isArray(cfg?.iceServers) && cfg.iceServers.length > 0) {
          rtcConfigRef.current = { iceServers: cfg.iceServers };
          setHasTurn(Boolean(cfg.hasTurn));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    participantsRef.current = participants;
  }, [participants]);

  const clearPeerTimer = useCallback((targetSocketId) => {
    const t = iceRestartTimersRef.current.get(targetSocketId);
    if (t) {
      clearTimeout(t);
      iceRestartTimersRef.current.delete(targetSocketId);
    }
  }, []);

  const updatePeerState = useCallback((targetSocketId, nextState) => {
    setPeerStates((prev) => {
      if (nextState === null) {
        if (!(targetSocketId in prev)) return prev;
        const copy = { ...prev };
        delete copy[targetSocketId];
        return copy;
      }
      if (prev[targetSocketId] === nextState) return prev;
      return { ...prev, [targetSocketId]: nextState };
    });
  }, []);

  const teardownPeer = useCallback(
    (targetSocketId, { clearAttempts = true } = {}) => {
      clearPeerTimer(targetSocketId);
      makingOfferPeersRef.current.delete(targetSocketId);
      pendingOfferPeersRef.current.delete(targetSocketId);
      if (clearAttempts) {
        iceRestartAttemptsRef.current.delete(targetSocketId);
      }
      const pc = peersRef.current.get(targetSocketId);
      if (pc) {
        pc.onicecandidate = null;
        pc.ontrack = null;
        pc.onconnectionstatechange = null;
        pc.oniceconnectionstatechange = null;
        try {
          pc.close();
        } catch {
          // ignore
        }
        peersRef.current.delete(targetSocketId);
      }
      pendingCandidatesRef.current.delete(targetSocketId);
      remoteTracksRef.current.delete(targetSocketId);
      remoteStreamsRef.current.delete(targetSocketId);
      setRemoteStreams((prev) => {
        if (!(targetSocketId in prev)) return prev;
        const next = { ...prev };
        delete next[targetSocketId];
        return next;
      });
      if (clearAttempts) {
        updatePeerState(targetSocketId, null);
      }
    },
    [clearPeerTimer, updatePeerState],
  );

  const connectStreamToMixer = useCallback((stream) => {
    if (!audioCtxRef.current || !mixDestRef.current || !stream) return;
    const audioTracks = stream.getAudioTracks();
    if (!audioTracks.length) return;
    const key = stream.id;
    if (connectedSourcesRef.current.has(key)) return;
    try {
      const src = audioCtxRef.current.createMediaStreamSource(stream);
      src.connect(mixDestRef.current);
      connectedSourcesRef.current.add(key);
    } catch {
      // ignore if stream has no live audio track
    }
  }, []);

  const rebuildRemoteStream = useCallback(
    (targetSocketId) => {
      const trackMap = remoteTracksRef.current.get(targetSocketId);
      const liveTracks = trackMap
        ? Array.from(trackMap.values()).filter((t) => t.readyState === 'live')
        : [];
      if (liveTracks.length === 0) {
        remoteStreamsRef.current.delete(targetSocketId);
        setRemoteStreams((prev) => {
          if (!prev[targetSocketId]) return prev;
          const next = { ...prev };
          delete next[targetSocketId];
          return next;
        });
        return;
      }
      const freshStream = new MediaStream(liveTracks);
      remoteStreamsRef.current.set(targetSocketId, freshStream);
      setRemoteStreams((prev) => ({ ...prev, [targetSocketId]: freshStream }));
      connectStreamToMixer(freshStream);
    },
    [connectStreamToMixer],
  );

  const flushPendingCandidates = useCallback(async (targetSocketId, pc) => {
    const queued = pendingCandidatesRef.current.get(targetSocketId);
    if (!queued?.length) return;
    pendingCandidatesRef.current.delete(targetSocketId);
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // ignore stale candidate
      }
    }
  }, []);

  const sendOfferToPeer = useCallback(
    async (targetSocketId, pc, { iceRestart = false } = {}) => {
      if (!socket?.connected || !pc || pc.connectionState === 'closed') return;
      if (makingOfferPeersRef.current.has(targetSocketId) || pc.signalingState !== 'stable') {
        const prev = pendingOfferPeersRef.current.get(targetSocketId) || {};
        pendingOfferPeersRef.current.set(targetSocketId, {
          iceRestart: Boolean(prev.iceRestart || iceRestart),
        });
        return;
      }
      makingOfferPeersRef.current.add(targetSocketId);
      try {
        const offer = await pc.createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: true,
          ...(iceRestart ? { iceRestart: true } : {}),
        });
        // Check again in case peer closed or rolled back while awaiting createOffer
        if (pc.signalingState !== 'stable' || peersRef.current.get(targetSocketId) !== pc) {
          return;
        }
        await safeSetLocalDescription(pc, offer);
        applyAudioSenderBitrate(pc);
        socket.emit('webrtc:offer', { targetSocketId, offer: pc.localDescription });
      } catch {
        // ignore transient signaling glare
      } finally {
        makingOfferPeersRef.current.delete(targetSocketId);
      }
    },
    [socket],
  );

  const flushPendingOffer = useCallback(
    (targetSocketId) => {
      const pending = pendingOfferPeersRef.current.get(targetSocketId);
      if (!pending) return;
      const pc = peersRef.current.get(targetSocketId);
      if (!pc || pc.signalingState !== 'stable' || makingOfferPeersRef.current.has(targetSocketId)) {
        return;
      }
      pendingOfferPeersRef.current.delete(targetSocketId);
      sendOfferToPeer(targetSocketId, pc, pending);
    },
    [sendOfferToPeer],
  );

  // Ref indirection so createPeerConnection can trigger hardResetPeer cleanly
  const hardResetPeerRef = useRef(null);

  const createPeerConnection = useCallback(
    (targetSocketId) => {
      if (peersRef.current.has(targetSocketId)) {
        return peersRef.current.get(targetSocketId);
      }
      const pc = new RTCPeerConnection(rtcConfigRef.current);
      updatePeerState(targetSocketId, 'connecting');

      // Attach any existing local audio/video tracks immediately
      if (localStreamRef.current) {
        for (const track of localStreamRef.current.getTracks()) {
          if (track.readyState === 'live') {
            pc.addTrack(track, localStreamRef.current);
          }
        }
        applyAudioSenderBitrate(pc);
      }

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          socket?.emit('webrtc:ice-candidate', {
            targetSocketId,
            candidate: e.candidate,
          });
        }
      };

      pc.ontrack = (e) => {
        const track = e.track;
        if (!remoteTracksRef.current.has(targetSocketId)) {
          remoteTracksRef.current.set(targetSocketId, new Map());
        }
        const trackMap = remoteTracksRef.current.get(targetSocketId);
        // Replace any previous ended/stale track of the same kind
        for (const [id, existing] of trackMap.entries()) {
          if (existing.kind === track.kind && id !== track.id) {
            trackMap.delete(id);
          }
        }
        trackMap.set(track.id, track);

        const refresh = () => rebuildRemoteStream(targetSocketId);
        // Only rebuild stream on video mute/unmute; avoid interrupting audio buffer on jitter mute events
        if (track.kind === 'video') {
          track.onunmute = refresh;
          track.onmute = refresh;
        }
        track.onended = () => {
          trackMap.delete(track.id);
          refresh();
        };

        // Also register any additional tracks attached to e.streams[0]
        if (e.streams?.[0]) {
          for (const st of e.streams[0].getTracks()) {
            if (st.readyState === 'live') {
              trackMap.set(st.id, st);
            }
          }
        }
        refresh();
      };

      const evaluateRecovery = () => {
        if (peersRef.current.get(targetSocketId) !== pc) return;
        const ice = pc.iceConnectionState;
        const conn = pc.connectionState;

        if (ice === 'connected' || ice === 'completed' || conn === 'connected') {
          clearPeerTimer(targetSocketId);
          iceRestartAttemptsRef.current.set(targetSocketId, 0);
          updatePeerState(targetSocketId, 'connected');
          return;
        }

        if (ice === 'disconnected' || conn === 'disconnected') {
          updatePeerState(targetSocketId, 'reconnecting');
          if (!iceRestartTimersRef.current.has(targetSocketId)) {
            const timer = window.setTimeout(() => {
              iceRestartTimersRef.current.delete(targetSocketId);
              if (peersRef.current.get(targetSocketId) !== pc) return;
              if (
                pc.iceConnectionState === 'disconnected' ||
                pc.iceConnectionState === 'failed' ||
                pc.connectionState === 'disconnected'
              ) {
                const attempts = (iceRestartAttemptsRef.current.get(targetSocketId) || 0) + 1;
                iceRestartAttemptsRef.current.set(targetSocketId, attempts);
                if (attempts <= 2) {
                  sendOfferToPeer(targetSocketId, pc, { iceRestart: true });
                } else if (attempts === 3) {
                  hardResetPeerRef.current?.(targetSocketId, true);
                } else {
                  updatePeerState(targetSocketId, 'failed');
                }
              }
            }, 2500);
            iceRestartTimersRef.current.set(targetSocketId, timer);
          }
          return;
        }

        if (ice === 'failed' || conn === 'failed') {
          clearPeerTimer(targetSocketId);
          const stillInRoom = (participantsRef.current || []).some(
            (p) => p.socketId === targetSocketId,
          );
          if (!stillInRoom) {
            teardownPeer(targetSocketId);
            return;
          }
          const attempts = (iceRestartAttemptsRef.current.get(targetSocketId) || 0) + 1;
          iceRestartAttemptsRef.current.set(targetSocketId, attempts);
          if (attempts <= 2) {
            updatePeerState(targetSocketId, 'reconnecting');
            const timer = window.setTimeout(() => {
              iceRestartTimersRef.current.delete(targetSocketId);
              if (peersRef.current.get(targetSocketId) !== pc) return;
              sendOfferToPeer(targetSocketId, pc, { iceRestart: true });
            }, attempts * 900);
            iceRestartTimersRef.current.set(targetSocketId, timer);
          } else if (attempts === 3) {
            updatePeerState(targetSocketId, 'reconnecting');
            const timer = window.setTimeout(() => {
              iceRestartTimersRef.current.delete(targetSocketId);
              hardResetPeerRef.current?.(targetSocketId, true);
            }, 1200);
            iceRestartTimersRef.current.set(targetSocketId, timer);
          } else {
            updatePeerState(targetSocketId, 'failed');
          }
        }
      };

      pc.oniceconnectionstatechange = evaluateRecovery;
      pc.onconnectionstatechange = evaluateRecovery;

      peersRef.current.set(targetSocketId, pc);
      return pc;
    },
    [socket, rebuildRemoteStream, clearPeerTimer, updatePeerState, sendOfferToPeer, teardownPeer],
  );

  const hardResetPeer = useCallback(
    (targetSocketId, initiateOffer = true) => {
      if (!socket?.connected || !targetSocketId || targetSocketId === socket.id) return;
      const stillInRoom = (participantsRef.current || []).some(
        (p) => p.socketId === targetSocketId,
      );
      if (!stillInRoom) {
        teardownPeer(targetSocketId);
        return;
      }
      teardownPeer(targetSocketId, { clearAttempts: false });
      updatePeerState(targetSocketId, 'reconnecting');
      socket.emit('webrtc:reset-peer', { targetSocketId });
      if (initiateOffer) {
        const freshPc = createPeerConnection(targetSocketId);
        window.setTimeout(() => {
          if (peersRef.current.get(targetSocketId) === freshPc) {
            sendOfferToPeer(targetSocketId, freshPc);
          }
        }, 180);
      }
    },
    [socket, teardownPeer, updatePeerState, createPeerConnection, sendOfferToPeer],
  );

  hardResetPeerRef.current = hardResetPeer;

  const reconnectPeer = useCallback(
    (targetSocketId) => {
      if (!targetSocketId) return;
      iceRestartAttemptsRef.current.set(targetSocketId, 0);
      hardResetPeer(targetSocketId, true);
    },
    [hardResetPeer],
  );

  const reconnectAllPeers = useCallback(() => {
    if (!socket?.connected) return;
    const remoteList = (participantsRef.current || []).filter(
      (p) => p.socketId && p.socketId !== socket.id,
    );
    for (const p of remoteList) {
      iceRestartAttemptsRef.current.set(p.socketId, 0);
      hardResetPeer(p.socketId, true);
    }
    if (remoteList.length > 0) {
      onToast?.(`正在重新建立與 ${remoteList.length} 位與會者的語音／視訊連線...`, 'info');
    } else {
      onToast?.('目前房間內尚無其他與會者需要重連。');
    }
  }, [socket, hardResetPeer, onToast]);

  const syncTracksToPeers = useCallback(
    async (stream) => {
      if (!socket?.id) return;

      // Make sure we have peer connections for every remote participant in the room
      for (const p of participantsRef.current || []) {
        if (p.socketId && p.socketId !== socket.id && !peersRef.current.has(p.socketId)) {
          createPeerConnection(p.socketId);
        }
      }

      const audioTrack = stream?.getAudioTracks().find((t) => t.readyState === 'live') || null;
      const videoTrack = stream?.getVideoTracks().find((t) => t.readyState === 'live') || null;

      for (const [targetSocketId, pc] of peersRef.current.entries()) {
        if (pc.connectionState === 'closed') continue;
        let needsOffer = false;

        for (const [kind, track] of [
          ['audio', audioTrack],
          ['video', videoTrack],
        ]) {
          const transceivers = pc.getTransceivers ? pc.getTransceivers() : [];
          const existingTransceiver = transceivers.find(
            (t) => t.sender?.track?.kind === kind || t.receiver?.track?.kind === kind,
          );
          const existingSender =
            existingTransceiver?.sender ||
            pc.getSenders().find((s) => s.track && s.track.kind === kind);

          if (track) {
            if (existingSender) {
              if (existingTransceiver && existingTransceiver.direction !== 'sendrecv') {
                existingTransceiver.direction = 'sendrecv';
                needsOffer = true;
              }
              if (existingSender.track !== track) {
                await existingSender.replaceTrack(track);
                needsOffer = true;
              }
            } else {
              pc.addTrack(track, stream);
              needsOffer = true;
            }
          } else if (existingSender && existingSender.track) {
            await existingSender.replaceTrack(null);
            needsOffer = true;
          }
        }

        if (needsOffer) {
          await sendOfferToPeer(targetSocketId, pc);
        }
      }
    },
    [socket, createPeerConnection, sendOfferToPeer],
  );

  // Ensure peer connections are established with all participants deterministically
  useEffect(() => {
    if (!socket?.connected || !socket?.id || !participants?.length) return;
    const activeIds = new Set(participants.map((p) => p.socketId).filter(Boolean));
    for (const existingId of Array.from(peersRef.current.keys())) {
      if (!activeIds.has(existingId)) {
        teardownPeer(existingId);
      }
    }
    for (const p of participants) {
      if (!p.socketId || p.socketId === socket.id) continue;
      if (!peersRef.current.has(p.socketId) && socket.id < p.socketId) {
        const pc = createPeerConnection(p.socketId);
        sendOfferToPeer(p.socketId, pc);
      }
    }
  }, [socket, participants, reconnectEpoch, createPeerConnection, sendOfferToPeer, teardownPeer]);

  // Socket signaling & reconnect recovery handlers
  useEffect(() => {
    if (!socket) return undefined;

    const handleSocketConnect = () => {
      const prevId = lastSocketIdRef.current;
      const nextId = socket.id || '';
      lastSocketIdRef.current = nextId;

      if (prevId && prevId !== nextId) {
        // Tear down stale PeerConnections from before reconnect so fresh links rebuild cleanly
        for (const targetId of Array.from(peersRef.current.keys())) {
          teardownPeer(targetId);
        }
        // Re-sync our current media status so server & peers know our mic/cam/screen are still on
        socket.emit('media:state', {
          micOn: micOnRef.current,
          camOn: camOnRef.current,
          screenOn: screenOnRef.current,
          isRecording: isRecordingRef.current,
        });
        setReconnectEpoch((n) => n + 1);
      }
    };

    const handlePeerJoined = async (participant) => {
      if (!participant?.socketId || participant.socketId === socket.id) return;
      if (socket.id < participant.socketId || !peersRef.current.has(participant.socketId)) {
        const pc = createPeerConnection(participant.socketId);
        if (socket.id < participant.socketId) {
          await sendOfferToPeer(participant.socketId, pc);
        }
      }
    };

    const handleOffer = async ({ fromSocketId, offer }) => {
      if (!fromSocketId || !offer) return;
      const pc = createPeerConnection(fromSocketId);
      try {
        const isPolite = socket.id > fromSocketId;
        const offerCollision =
          makingOfferPeersRef.current.has(fromSocketId) || pc.signalingState !== 'stable';
        if (offerCollision) {
          if (!isPolite) return;
          await pc.setLocalDescription({ type: 'rollback' });
        }

        await pc.setRemoteDescription(new RTCSessionDescription(offer));
        await flushPendingCandidates(fromSocketId, pc);

        // Make sure our own active local tracks are attached before answering,
        // and never leave an audio/video transceiver stuck in 'inactive' when receiving remote media
        if (pc.getTransceivers) {
          for (const trans of pc.getTransceivers()) {
            if (trans.direction === 'inactive') {
              trans.direction = 'recvonly';
            }
          }
        }
        if (localStreamRef.current) {
          const senders = pc.getSenders();
          for (const track of localStreamRef.current.getTracks()) {
            if (track.readyState !== 'live') continue;
            const trans = pc
              .getTransceivers?.()
              .find((t) => t.receiver?.track?.kind === track.kind || t.sender?.track?.kind === track.kind);
            if (trans) {
              trans.direction = 'sendrecv';
              if (trans.sender.track !== track) {
                await trans.sender.replaceTrack(track);
              }
            } else if (!senders.some((s) => s.track === track)) {
              pc.addTrack(track, localStreamRef.current);
            }
          }
        }

        const answer = await pc.createAnswer();
        await safeSetLocalDescription(pc, answer);
        applyAudioSenderBitrate(pc);
        socket.emit('webrtc:answer', { targetSocketId: fromSocketId, answer: pc.localDescription });

        // Flush any local track changes that were queued while answering
        flushPendingOffer(fromSocketId);
      } catch {
        // ignore transient negotiation errors
      }
    };

    const handleAnswer = async ({ fromSocketId, answer }) => {
      const pc = peersRef.current.get(fromSocketId);
      if (!pc) return;
      try {
        if (pc.signalingState === 'have-local-offer') {
          await pc.setRemoteDescription(new RTCSessionDescription(answer));
          await flushPendingCandidates(fromSocketId, pc);
          flushPendingOffer(fromSocketId);
        }
      } catch {
        // ignore
      }
    };

    const handleIceCandidate = async ({ fromSocketId, candidate }) => {
      if (!candidate) return;
      const pc = peersRef.current.get(fromSocketId);
      if (!pc || !pc.remoteDescription) {
        if (!pendingCandidatesRef.current.has(fromSocketId)) {
          pendingCandidatesRef.current.set(fromSocketId, []);
        }
        pendingCandidatesRef.current.get(fromSocketId).push(candidate);
        return;
      }
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // ignore
      }
    };

    const handleResetPeer = ({ fromSocketId }) => {
      if (!fromSocketId) return;
      // Cleanly drop our side so incoming fresh offer builds a clean RTCPeerConnection
      teardownPeer(fromSocketId, { clearAttempts: false });
      updatePeerState(fromSocketId, 'reconnecting');
    };

    const handlePeerLeft = ({ socketId }) => {
      teardownPeer(socketId);
    };

    const handleForceMute = ({ by }) => {
      const existing = localStreamRef.current;
      const audioTrack = existing?.getAudioTracks()[0];
      if (audioTrack) {
        audioTrack.enabled = false;
      }
      setMicOn(false);
      onToast?.(`主持人 ${by || ''} 已將您的麥克風靜音。`, 'info');
    };

    if (socket.connected && socket.id) {
      lastSocketIdRef.current = socket.id;
    }

    socket.on('connect', handleSocketConnect);
    socket.on('peer:joined', handlePeerJoined);
    socket.on('webrtc:offer', handleOffer);
    socket.on('webrtc:answer', handleAnswer);
    socket.on('webrtc:ice-candidate', handleIceCandidate);
    socket.on('webrtc:reset-peer', handleResetPeer);
    socket.on('peer:left', handlePeerLeft);
    socket.on('media:force-mute', handleForceMute);

    return () => {
      socket.off('connect', handleSocketConnect);
      socket.off('peer:joined', handlePeerJoined);
      socket.off('webrtc:offer', handleOffer);
      socket.off('webrtc:answer', handleAnswer);
      socket.off('webrtc:ice-candidate', handleIceCandidate);
      socket.off('webrtc:reset-peer', handleResetPeer);
      socket.off('peer:left', handlePeerLeft);
      socket.off('media:force-mute', handleForceMute);
    };
  }, [
    socket,
    createPeerConnection,
    sendOfferToPeer,
    flushPendingCandidates,
    flushPendingOffer,
    teardownPeer,
    updatePeerState,
    onToast,
  ]);

  const ensureLocalMediaRef = useRef(null);

  const ensureLocalMedia = useCallback(
    async ({ audio, video }) => {
      if (!navigator.mediaDevices?.getUserMedia) {
        const ua = navigator.userAgent || '';
        const isInApp = /Line\/|FBAN|FBAV|Instagram|MicroMessenger/i.test(ua);
        onToast?.(
          isInApp
            ? 'LINE／社群 App 內建瀏覽器不支援麥克風通話，請點右上角改用「Safari」或「Chrome」開啟此連結。'
            : '目前瀏覽器不支援存取麥克風或鏡頭（請改用新版 Chrome／Safari／Edge 並確認網址為 HTTPS）。',
          'error',
        );
        return null;
      }

      const acquireStream = async () => {
        if (audio !== true) {
          return navigator.mediaDevices.getUserMedia({ audio, video });
        }
        const preferred = buildAudioConstraints(selectedMicIdRef.current);
        try {
          return await navigator.mediaDevices.getUserMedia({ audio: preferred, video });
        } catch (firstErr) {
          // Do not retry if user explicitly denied permission
          if (firstErr?.name === 'NotAllowedError' || firstErr?.name === 'PermissionDeniedError') {
            throw firstErr;
          }
          // Stage 2: drop stale deviceId and retry system default mic with echo/noise cancellation
          if (selectedMicIdRef.current) {
            selectedMicIdRef.current = '';
            setSelectedMicId('');
            try {
              return await navigator.mediaDevices.getUserMedia({
                audio: buildAudioConstraints(''),
                video,
              });
            } catch (secondErr) {
              if (secondErr?.name === 'NotAllowedError' || secondErr?.name === 'PermissionDeniedError') {
                throw secondErr;
              }
            }
          }
          // Stage 3: bare { audio: true } fallback for Bluetooth headsets / older Safari / USB mics
          return navigator.mediaDevices.getUserMedia({ audio: true, video });
        }
      };

      try {
        const stream = await acquireStream();
        if (audio) {
          const activeTrack = stream.getAudioTracks()[0];
          if (activeTrack) {
            activeTrack.enabled = true;
          }
          const actualDeviceId = activeTrack?.getSettings?.()?.deviceId;
          if (actualDeviceId) {
            selectedMicIdRef.current = actualDeviceId;
            setSelectedMicId(actualDeviceId);
          }
          if (activeTrack) {
            // Auto-recover if Bluetooth headset / OS audio device disconnects unexpectedly
            activeTrack.onended = async () => {
              if (expectedStopTracksRef.current.has(activeTrack)) return;
              if (!micOnRef.current) return;
              selectedMicIdRef.current = '';
              setSelectedMicId('');
              const recovered = await ensureLocalMediaRef.current?.({ audio: true, video: false });
              if (recovered) {
                onToast?.('偵測到麥克風裝置切換，已自動恢復收音。', 'info');
              } else {
                setMicOn(false);
                socket?.emit('media:state', { micOn: false });
                onToast?.('麥克風裝置已中斷，請重新點擊開啟麥克風。', 'error');
              }
            };
          }
          refreshAudioDevices();
        }
        const existing = localStreamRef.current;
        if (existing) {
          for (const track of stream.getTracks()) {
            for (const old of existing.getTracks().filter((t) => t.kind === track.kind)) {
              expectedStopTracksRef.current.add(old);
              old.onended = null;
              old.stop();
              existing.removeTrack(old);
            }
            existing.addTrack(track);
          }
          const cloned = new MediaStream(existing.getTracks());
          localStreamRef.current = cloned;
          setLocalStream(cloned);
          await syncTracksToPeers(cloned);
          connectStreamToMixer(cloned);
          return cloned;
        }
        localStreamRef.current = stream;
        setLocalStream(stream);
        await syncTracksToPeers(stream);
        connectStreamToMixer(stream);
        return stream;
      } catch (err) {
        onToast?.(describeMediaError(err, Boolean(video)), 'error');
        return null;
      }
    },
    [socket, onToast, syncTracksToPeers, connectStreamToMixer, refreshAudioDevices],
  );

  ensureLocalMediaRef.current = ensureLocalMedia;

  const selectMicDevice = useCallback(
    async (deviceId) => {
      selectedMicIdRef.current = deviceId || '';
      setSelectedMicId(deviceId || '');
      if (micOn) {
        const stream = await ensureLocalMedia({ audio: true, video: false });
        if (stream) {
          onToast?.('已切換麥克風輸入裝置。', 'success');
        }
      }
    },
    [micOn, ensureLocalMedia, onToast],
  );

  const toggleMic = useCallback(async () => {
    const existing = localStreamRef.current;
    const audioTrack = existing?.getAudioTracks()[0];
    if (audioTrack && audioTrack.readyState === 'live') {
      audioTrack.enabled = !audioTrack.enabled;
      const next = audioTrack.enabled;
      setMicOn(next);
      socket?.emit('media:state', { micOn: next });
      return next;
    }
    const stream = await ensureLocalMedia({ audio: true, video: false });
    if (stream) {
      setMicOn(true);
      socket?.emit('media:state', { micOn: true });
      return true;
    }
    return false;
  }, [ensureLocalMedia, socket]);

  const stopVideoTrack = useCallback(async () => {
    const existing = localStreamRef.current;
    if (!existing) return;
    const videoTracks = existing.getVideoTracks();
    for (const vt of videoTracks) {
      expectedStopTracksRef.current.add(vt);
      vt.onended = null;
      vt.stop();
      existing.removeTrack(vt);
    }
    const updated = new MediaStream(existing.getTracks());
    localStreamRef.current = updated;
    setLocalStream(updated);
    await syncTracksToPeers(updated);
  }, [syncTracksToPeers]);

  const toggleCam = useCallback(async () => {
    const existing = localStreamRef.current;
    const videoTrack = existing?.getVideoTracks()[0];
    if (videoTrack && camOn && !screenOn) {
      await stopVideoTrack();
      setCamOn(false);
      socket?.emit('media:state', { camOn: false, screenOn: false });
      return false;
    }
    const stream = await ensureLocalMedia({
      audio: false,
      video: { width: { ideal: 640 }, height: { ideal: 360 } },
    });
    if (stream) {
      setScreenOn(false);
      setCamOn(true);
      socket?.emit('media:state', { camOn: true, screenOn: false });
      return true;
    }
    return false;
  }, [camOn, screenOn, ensureLocalMedia, stopVideoTrack, socket]);

  const toggleScreenShare = useCallback(async () => {
    if (screenOn) {
      await stopVideoTrack();
      setScreenOn(false);
      setCamOn(false);
      socket?.emit('media:state', { screenOn: false, camOn: false });
      return false;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      onToast?.('目前瀏覽器不支援螢幕分享（建議使用電腦版 Chrome / Edge / Safari）。', 'error');
      return false;
    }
    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: { cursor: 'always' },
        audio: false,
      });
      const screenTrack = displayStream.getVideoTracks()[0];
      if (!screenTrack) return false;

      const existing = localStreamRef.current;
      let nextStream;
      if (existing) {
        for (const old of existing.getVideoTracks()) {
          expectedStopTracksRef.current.add(old);
          old.onended = null;
          old.stop();
          existing.removeTrack(old);
        }
        existing.addTrack(screenTrack);
        nextStream = new MediaStream(existing.getTracks());
      } else {
        nextStream = new MediaStream([screenTrack]);
      }

      screenTrack.onended = () => {
        stopVideoTrack();
        setScreenOn(false);
        setCamOn(false);
        socket?.emit('media:state', { screenOn: false, camOn: false });
      };

      localStreamRef.current = nextStream;
      setLocalStream(nextStream);
      setCamOn(false);
      setScreenOn(true);
      socket?.emit('media:state', { screenOn: true, camOn: false });
      await syncTracksToPeers(nextStream);
      return true;
    } catch (err) {
      if (err?.name !== 'AbortError' && err?.name !== 'NotAllowedError') {
        onToast?.(`無法啟動螢幕分享：${err.message || err.name}`, 'error');
      }
      return false;
    }
  }, [screenOn, stopVideoTrack, syncTracksToPeers, socket, onToast]);

  const startRecording = useCallback(async () => {
    if (isRecording) return false;

    if (!localStreamRef.current?.getAudioTracks().length) {
      const stream = await ensureLocalMedia({ audio: true, video: false });
      if (stream) {
        setMicOn(true);
        socket?.emit('media:state', { micOn: true });
      }
    }

    if (!localStreamRef.current?.getAudioTracks().length && remoteStreamsRef.current.size === 0) {
      onToast?.('未偵測到可用音訊來源（請先允許麥克風權限，或於右側上傳既有錄音檔）。', 'error');
      return false;
    }

    try {
      const localAudioTracks = localStreamRef.current?.getAudioTracks() || [];
      const remoteAudioStreams = Array.from(remoteStreamsRef.current.values()).filter(
        (s) => s.getAudioTracks().length > 0,
      );

      let recordStream;
      if (remoteAudioStreams.length === 0 && localAudioTracks.length > 0) {
        recordStream = new MediaStream(localAudioTracks);
      } else {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        const ctx = new AudioCtx();
        if (ctx.state === 'suspended') {
          await ctx.resume();
        }
        const dest = ctx.createMediaStreamDestination();
        audioCtxRef.current = ctx;
        mixDestRef.current = dest;
        connectedSourcesRef.current = new Set();

        if (localStreamRef.current) connectStreamToMixer(localStreamRef.current);
        for (const remote of remoteAudioStreams) {
          connectStreamToMixer(remote);
        }
        recordStream = dest.stream;
      }

      const isSafari =
        /^((?!chrome|android).)*safari/i.test(navigator.userAgent || '');
      const preferredTypes = isSafari
        ? ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm']
        : ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];

      const selectedMime =
        preferredTypes.find((t) => MediaRecorder.isTypeSupported?.(t)) || '';
      const recorder = selectedMime
        ? new MediaRecorder(recordStream, { mimeType: selectedMime })
        : new MediaRecorder(recordStream);

      recordedChunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          recordedChunksRef.current.push(e.data);
        }
      };

      recorder.onstop = async () => {
        const durationSec = Math.max(1, Math.round((Date.now() - recordStartRef.current) / 1000));
        const rawMime =
          recorder.mimeType || selectedMime || (isSafari ? 'audio/mp4' : 'audio/webm');
        const baseMime = rawMime.split(';')[0].trim();
        const ext = baseMime.includes('mp4')
          ? 'mp4'
          : baseMime.includes('ogg')
            ? 'ogg'
            : 'webm';
        const blob = new Blob(recordedChunksRef.current, { type: baseMime });

        if (audioCtxRef.current) {
          audioCtxRef.current.close().catch(() => {});
          audioCtxRef.current = null;
          mixDestRef.current = null;
        }

        if (blob.size > 0) {
          try {
            const stamp = new Date().toISOString().slice(11, 19).replaceAll(':', '');
            await uploadRecordingBlob(
              roomCode,
              token,
              blob,
              `會議錄音-${stamp}.${ext}`,
              durationSec,
            );
            onToast?.('會議錄音已儲存至房間，可於右側「逐字稿」回放或進行 AI 轉錄。', 'success');
          } catch (err) {
            onToast?.(`錄音上傳失敗：${err.message}`, 'error');
          }
        } else {
          onToast?.('錄音內容為空，請確認麥克風已開啟且有聲音輸入。', 'error');
        }
      };

      if (selectedMime.includes('mp4') || isSafari) {
        recorder.start();
      } else {
        recorder.start(1000);
      }
      mediaRecorderRef.current = recorder;
      recordStartRef.current = Date.now();
      setRecordingSeconds(0);
      setIsRecording(true);
      socket?.emit('media:state', { isRecording: true });

      recordTimerRef.current = window.setInterval(() => {
        setRecordingSeconds(Math.floor((Date.now() - recordStartRef.current) / 1000));
      }, 500);
      return true;
    } catch (err) {
      onToast?.(`啟動會議錄音失敗：${err.message}`, 'error');
      return false;
    }
  }, [isRecording, ensureLocalMedia, connectStreamToMixer, roomCode, token, socket, onToast]);

  const stopRecording = useCallback(() => {
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
    socket?.emit('media:state', { isRecording: false });
  }, [socket]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (recordTimerRef.current) clearInterval(recordTimerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
        mixDestRef.current = null;
      }
      for (const timer of iceRestartTimersRef.current.values()) {
        clearTimeout(timer);
      }
      iceRestartTimersRef.current.clear();
      makingOfferPeersRef.current.clear();
      pendingOfferPeersRef.current.clear();
      iceRestartAttemptsRef.current.clear();
      pendingCandidatesRef.current.clear();
      remoteTracksRef.current.clear();
      remoteStreamsRef.current.clear();
      for (const pc of peersRef.current.values()) {
        pc.onicecandidate = null;
        pc.ontrack = null;
        pc.onconnectionstatechange = null;
        pc.oniceconnectionstatechange = null;
        try {
          pc.close();
        } catch {
          // ignore
        }
      }
      peersRef.current.clear();
      if (localStreamRef.current) {
        for (const t of localStreamRef.current.getTracks()) {
          expectedStopTracksRef.current.add(t);
          t.onended = null;
          t.stop();
        }
      }
    };
  }, []);

  return {
    localStream,
    remoteStreams,
    peerStates,
    hasTurn,
    reconnectPeer,
    reconnectAllPeers,
    micOn,
    camOn,
    screenOn,
    isRecording,
    recordingSeconds,
    audioInputs,
    selectedMicId,
    selectMicDevice,
    micLevel,
    toggleMic,
    toggleCam,
    toggleScreenShare,
    startRecording,
    stopRecording,
  };
}
