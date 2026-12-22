import { useEffect, useRef } from 'react';

function closeWebAudio(webAudioRef) {
  if (!webAudioRef.current) return;
  try {
    webAudioRef.current.ctx.onstatechange = null;
    webAudioRef.current.source.disconnect();
    webAudioRef.current.compressor.disconnect();
    webAudioRef.current.gain.disconnect();
    webAudioRef.current.ctx.close();
  } catch {
    // ignore
  }
  webAudioRef.current = null;
}

function PeerAudio({ socketId, stream, volumeGain, unlockSignal, onAutoplayBlocked }) {
  const audioRef = useRef(null);
  const boundTrackIdRef = useRef('');
  const webAudioRef = useRef(null); // { ctx, source, compressor, gain }

  const liveAudioTrack = stream
    ?.getAudioTracks()
    .find((t) => t.readyState === 'live') || null;
  const trackId = liveAudioTrack?.id || '';

  // Bind audio-only MediaStream ONLY when the actual audio track ID changes
  // and wake up playback whenever the remote track unmutes (e.g. peer turns mic on later)
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return undefined;

    if (!liveAudioTrack) {
      boundTrackIdRef.current = '';
      el.srcObject = null;
      closeWebAudio(webAudioRef);
      return undefined;
    }

    if (boundTrackIdRef.current !== trackId) {
      boundTrackIdRef.current = trackId;
      const audioOnlyStream = new MediaStream([liveAudioTrack]);
      el.srcObject = audioOnlyStream;
      closeWebAudio(webAudioRef);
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
      if (webAudioRef.current?.ctx?.state === 'suspended') {
        webAudioRef.current.ctx.resume().catch(() => {});
      }
    };

    tryPlay();
    liveAudioTrack.addEventListener?.('unmute', tryPlay);
    return () => {
      liveAudioTrack.removeEventListener?.('unmute', tryPlay);
    };
  }, [liveAudioTrack, trackId, unlockSignal, onAutoplayBlocked]);

  // Apply volume (0..1 native, >1..2.5 via Web Audio compressor + gain boost)
  // Critical safety rule: NEVER mute <audio> unless AudioContext is confirmed 'running'
  useEffect(() => {
    const el = audioRef.current;
    if (!el || !liveAudioTrack) return;

    const clamped = Math.max(0, Math.min(2.5, Number(volumeGain ?? 1)));

    if (clamped <= 1) {
      closeWebAudio(webAudioRef);
      el.muted = clamped === 0;
      el.volume = clamped;
      return;
    }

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

        // Keep fallback <audio> active if OS/Safari suspends AudioContext
        ctx.onstatechange = () => {
          if (!audioRef.current) return;
          if (ctx.state === 'running') {
            audioRef.current.muted = true;
          } else {
            audioRef.current.muted = false;
            audioRef.current.volume = 1;
          }
        };

        webAudioRef.current = { ctx, source, compressor, gain };
      } else {
        webAudioRef.current.gain.gain.value = clamped;
      }

      const ctx = webAudioRef.current.ctx;
      if (ctx.state === 'running') {
        el.muted = true;
        el.volume = 1;
      } else {
        // Keep native <audio> unmuted until AudioContext actually resumes
        el.muted = false;
        el.volume = 1;
        ctx
          .resume()
          .then(() => {
            if (audioRef.current && webAudioRef.current?.ctx === ctx && ctx.state === 'running') {
              audioRef.current.muted = true;
            }
          })
          .catch(() => {
            // Stay safely on native <audio> fallback at 100%
            if (audioRef.current) {
              audioRef.current.muted = false;
              audioRef.current.volume = 1;
            }
          });
      }
    } catch {
      el.muted = false;
      el.volume = 1;
    }
  }, [volumeGain, liveAudioTrack, unlockSignal, onAutoplayBlocked]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      closeWebAudio(webAudioRef);
    };
  }, []);

  return (
    <audio
      ref={audioRef}
      data-peer-audio={socketId}
      autoPlay
      playsInline
    />
  );
}

export default function RemoteAudioLayer({
  remoteStreams,
  volumeGain = 1,
  unlockSignal = 0,
  onAutoplayBlocked,
}) {
  const entries = Object.entries(remoteStreams || {});
  if (!entries.length) return null;

  return (
    <div
      aria-hidden="true"
      style={{
        position: 'fixed',
        width: 0,
        height: 0,
        opacity: 0,
        overflow: 'hidden',
        pointerEvents: 'none',
      }}
    >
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
