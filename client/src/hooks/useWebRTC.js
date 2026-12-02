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
    channelCount: 1,
    sampleRate: 48000,
    ...(deviceId ? { deviceId: { ideal: deviceId } } : {}),
  };
}

// Tune Opus SDP for crisp speech clarity + packet-loss resilience (in-band FEC + 64kbps voice)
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
      if (!/ptime=/i.test(next)) next += ';ptime=20';
      return next;
    });
  }
  return sdp.replace(
    new RegExp(`(a=rtpmap:${pt}\\s+opus\\/48000[^\\r\\n]*)`, 'i'),
    `$1\r\na=fmtp:${pt} minptime=10;useinbandfec=1;maxaveragebitrate=64000`,
  );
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

export function useWebRTC({ socket, roomCode, token, participants = [], onToast }) {
  const [localStream, setLocalStream] = useState(null);
  const [micOn, setMicOn] = useState(false);
  const [camOn, setCamOn] = useState(false);
  const [screenOn, setScreenOn] = useState(false);
  const [remoteStreams, setRemoteStreams] = useState({});
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [audioInputs, setAudioInputs] = useState([]);
  const [selectedMicId, setSelectedMicId] = useState('');
  const [micLevel, setMicLevel] = useState(0);

  const rtcConfigRef = useRef(DEFAULT_ICE_SERVERS);
  const localStreamRef = useRef(null);
  const selectedMicIdRef = useRef('');
  const participantsRef = useRef(participants);
  const peersRef = useRef(new Map());
  const pendingCandidatesRef = useRef(new Map());
  const remoteTracksRef = useRef(new Map()); // Map<socketId, Map<trackId, MediaStreamTrack>>
  const remoteStreamsRef = useRef(new Map());

  // Audio mixing & MediaRecorder refs
  const audioCtxRef = useRef(null);
  const mixDestRef = useRef(null);
  const connectedSourcesRef = useRef(new Set());
  const mediaRecorderRef = useRef(null);
  const recordedChunksRef = useRef([]);
  const recordStartRef = useRef(0);
  const recordTimerRef = useRef(null);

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

  // Hydrate server ICE/TURN config once (supports corporate firewall traversal when TURN env is set)
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetchRtcConfig(token)
      .then((cfg) => {
        if (!cancelled && Array.isArray(cfg?.iceServers) && cfg.iceServers.length > 0) {
          rtcConfigRef.current = { iceServers: cfg.iceServers };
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
    async (targetSocketId, pc) => {
      if (!socket || !pc) return;
      try {
        if (pc.signalingState !== 'stable') {
          return;
        }
        const offer = await pc.createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: true,
        });
        const tunedOffer = {
          type: offer.type,
          sdp: enhanceOpusSdp(offer.sdp),
        };
        await pc.setLocalDescription(tunedOffer);
        applyAudioSenderBitrate(pc);
        socket.emit('webrtc:offer', { targetSocketId, offer: pc.localDescription });
      } catch {
        // ignore transient signaling glare
      }
    },
    [socket],
  );

  const createPeerConnection = useCallback(
    (targetSocketId) => {
      if (peersRef.current.has(targetSocketId)) {
        return peersRef.current.get(targetSocketId);
      }
      const pc = new RTCPeerConnection(rtcConfigRef.current);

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

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          peersRef.current.delete(targetSocketId);
          pendingCandidatesRef.current.delete(targetSocketId);
          remoteTracksRef.current.delete(targetSocketId);
          remoteStreamsRef.current.delete(targetSocketId);
          setRemoteStreams((prev) => {
            const next = { ...prev };
            delete next[targetSocketId];
            return next;
          });
        }
      };

      peersRef.current.set(targetSocketId, pc);
      return pc;
    },
    [socket, rebuildRemoteStream],
  );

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
    if (!socket?.id || !participants?.length) return;
    for (const p of participants) {
      if (!p.socketId || p.socketId === socket.id) continue;
      if (!peersRef.current.has(p.socketId) && socket.id < p.socketId) {
        const pc = createPeerConnection(p.socketId);
        sendOfferToPeer(p.socketId, pc);
      }
    }
  }, [socket, participants, createPeerConnection, sendOfferToPeer]);

  // Socket signaling handlers
  useEffect(() => {
    if (!socket) return;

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
      const pc = createPeerConnection(fromSocketId);
      try {
        // Handle WebRTC offer glare cleanly (polite peer rolls back local offer)
        const isPolite = socket.id > fromSocketId;
        if (pc.signalingState !== 'stable') {
          if (!isPolite) return;
          await pc.setLocalDescription({ type: 'rollback' });
        }

        await pc.setRemoteDescription(new RTCSessionDescription(offer));
        await flushPendingCandidates(fromSocketId, pc);

        // Make sure our own active local tracks are attached before answering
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
        const tunedAnswer = {
          type: answer.type,
          sdp: enhanceOpusSdp(answer.sdp),
        };
        await pc.setLocalDescription(tunedAnswer);
        applyAudioSenderBitrate(pc);
        socket.emit('webrtc:answer', { targetSocketId: fromSocketId, answer: pc.localDescription });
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

    const handlePeerLeft = ({ socketId }) => {
      const pc = peersRef.current.get(socketId);
      if (pc) {
        pc.close();
        peersRef.current.delete(socketId);
      }
      pendingCandidatesRef.current.delete(socketId);
      remoteTracksRef.current.delete(socketId);
      remoteStreamsRef.current.delete(socketId);
      setRemoteStreams((prev) => {
        const next = { ...prev };
        delete next[socketId];
        return next;
      });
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

    socket.on('peer:joined', handlePeerJoined);
    socket.on('webrtc:offer', handleOffer);
    socket.on('webrtc:answer', handleAnswer);
    socket.on('webrtc:ice-candidate', handleIceCandidate);
    socket.on('peer:left', handlePeerLeft);
    socket.on('media:force-mute', handleForceMute);

    return () => {
      socket.off('peer:joined', handlePeerJoined);
      socket.off('webrtc:offer', handleOffer);
      socket.off('webrtc:answer', handleAnswer);
      socket.off('webrtc:ice-candidate', handleIceCandidate);
      socket.off('peer:left', handlePeerLeft);
      socket.off('media:force-mute', handleForceMute);
    };
  }, [socket, createPeerConnection, sendOfferToPeer, flushPendingCandidates, onToast]);

  const ensureLocalMedia = useCallback(
    async ({ audio, video }) => {
      if (!navigator.mediaDevices?.getUserMedia) {
        onToast?.('目前瀏覽器不支援存取麥克風或鏡頭（需使用 localhost 或 HTTPS）。', 'error');
        return null;
      }
      const audioConstraint =
        audio === true ? buildAudioConstraints(selectedMicIdRef.current) : audio;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: audioConstraint,
          video,
        });
        if (audio) {
          const activeTrack = stream.getAudioTracks()[0];
          const actualDeviceId = activeTrack?.getSettings?.()?.deviceId;
          if (actualDeviceId) {
            selectedMicIdRef.current = actualDeviceId;
            setSelectedMicId(actualDeviceId);
          }
          refreshAudioDevices();
        }
        const existing = localStreamRef.current;
        if (existing) {
          for (const track of stream.getTracks()) {
            for (const old of existing.getTracks().filter((t) => t.kind === track.kind)) {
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
        onToast?.(
          `無法開啟${video ? '鏡頭' : '麥克風'}：請檢查瀏覽器權限或裝置連線（${err.name}）。`,
          'error',
        );
        return null;
      }
    },
    [onToast, syncTracksToPeers, connectStreamToMixer, refreshAudioDevices],
  );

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
        mediaRecorderRef.current.stop();
      }
      for (const pc of peersRef.current.values()) {
        pc.close();
      }
      peersRef.current.clear();
      if (localStreamRef.current) {
        for (const t of localStreamRef.current.getTracks()) t.stop();
      }
    };
  }, []);

  return {
    localStream,
    remoteStreams,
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
