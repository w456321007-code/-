import { useEffect, useRef } from 'react';

function PeerAudio({ socketId, stream, volumeGain, unlockSignal, onAutoplayBlocked }) {
  const audioRef = useRef(null);
  const boundTrackIdRef = useRef('');
  const webAudioRef = useRef(null); // { ctx, source, compressor, gain }

  const liveAudioTrack = stream
    ?.getAudioTracks()
    .find((t) => t.readyState === 'live') || null;
  const trackId = liveAudioTrack?.id || '';

  // Bind audio-only MediaStream ONLY when the actual audio track ID changes
  // (prevents mid-sentence audio glitches when remote video track changes or mutes)
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;

    if (!liveAudioTrack) {
      boundTrackIdRef.current = '';
      el.srcObject = null;
      if (webAudioRef.current) {
        try {
          webAudioRef.current.source.disconnect();
          webAudioRef.current.compressor.disconnect();
          webAudioRef.current.gain.disconnect();
          webAudioRef.current.ctx.close();
        } catch {
          // ignore
        }
        webAudioRef.current = null;
      }
      return;
    }

    if (boundTrackIdRef.current !== trackId) {
      boundTrackIdRef.current = trackId;
      const audioOnlyStream = new MediaStream([liveAudioTrack]);
      el.srcObject = audioOnlyStream;

      // Tear down previous boost graph if track changed
      if (webAudioRef.current) {
        try {
          webAudioRef.current.source.disconnect();
          webAudioRef.current.compressor.disconnect();
          webAudioRef.current.gain.disconnect();
          webAudioRef.current.ctx.close();
        } catch {
          // ignore
        }
        webAudioRef.current = null;
      }
    }

    const tryPlay = () => {
      const p = el.play?.();
      if (p && typeof p.then === 'function') {
        p.then(() => onAutoplayBlocked?.(false)).catch((err) => {
          if (err?.name === 'NotAllowedError') {
            onAutoplayBlocked?.(true);
          }
        });
      }
    };
    tryPlay();
  }, [liveAudioTrack, trackId, unlockSignal, onAutoplayBlocked]);

  // Apply volume (0..1 native, >1..2.5 via Web Audio compressor + gain boost)
  useEffect(() => {
    const el = audioRef.current;
    if (!el || !liveAudioTrack) return;

    const clamped = Math.max(0, Math.min(2.5, Number(volumeGain ?? 1)));

    if (clamped <= 1) {
      if (webAudioRef.current) {
        try {
          webAudioRef.current.gain.gain.value = 0;
          webAudioRef.current.source.disconnect();
          webAudioRef.current.compressor.disconnect();
          webAudioRef.current.gain.disconnect();
          webAudioRef.current.ctx.close();
        } catch {
          // ignore
        }
        webAudioRef.current = null;
      }
      el.muted = clamped === 0;
      el.volume = clamped;
      return;
    }

    // Boost > 100%: route through DynamicsCompressor + GainNode while keeping <audio> playing muted
    // (Chromium requires the <audio> element to remain playing muted for WebRTC WebAudio output)
    try {
      if (!webAudioRef.current) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) {
          el.muted = false;
          el.volume = 1;
          return;
        }
        const ctx = new AudioCtx();
        const source = ctx.createMediaStreamSource(new MediaStream([liveAudioTrack]));
        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -28;
        compressor.knee.value = 24;
        compressor.ratio.value = 6;
        compressor.attack.value = 0.005;
        compressor.release.value = 0.18;

        const gain = ctx.createGain();
        gain.gain.value = clamped;

        source.connect(compressor);
        compressor.connect(gain);
        gain.connect(ctx.destination);
        webAudioRef.current = { ctx, source, compressor, gain };
      } else {
        webAudioRef.current.gain.gain.value = clamped;
      }

      if (webAudioRef.current.ctx.state === 'suspended') {
        webAudioRef.current.ctx.resume().catch(() => onAutoplayBlocked?.(true));
      }
      el.muted = true;
      el.volume = 1;
    } catch {
      el.muted = false;
      el.volume = 1;
    }
  }, [volumeGain, liveAudioTrack, unlockSignal, onAutoplayBlocked]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (webAudioRef.current) {
        try {
          webAudioRef.current.source.disconnect();
          webAudioRef.current.compressor.disconnect();
          webAudioRef.current.gain.disconnect();
          webAudioRef.current.ctx.close();
        } catch {
          // ignore
        }
        webAudioRef.current = null;
      }
    };
  }, []);

  return (
    <audio
      ref={audioRef}
      data-peer-audio={socketId}
      autoPlay
      playsInline
      style={{ display: 'none' }}
    />
  );
}

export default function RemoteAudioLayer({
  remoteStreams,
  volumeGain = 1.2,
  unlockSignal = 0,
  onAutoplayBlocked,
}) {
  const entries = Object.entries(remoteStreams || {});
  if (!entries.length) return null;

  return (
    <div aria-hidden="true" style={{ display: 'none' }}>
      {entries.map(([socketId, stream]) => (
        <PeerAudio
          key={socketId}
          socketId={socketId}
          stream={stream}
          volumeGain={volumeGain}
          unlockSignal={unlockSignal}
          onAutoplayBlocked={onAutoplayBlocked}
        />
      ))}
    </div>
  );
}
