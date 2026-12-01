import { useEffect, useRef } from 'react';
import { Mic, MicOff, VideoOff } from 'lucide-react';

function MediaTile({ participant, stream, isLocal }) {
  const videoRef = useRef(null);
  const audioRef = useRef(null);

  const videoTracks = stream
    ? stream.getVideoTracks().filter((t) => t.readyState === 'live')
    : [];
  const hasVideo = videoTracks.length > 0 && (isLocal ? true : participant.camOn !== false);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (stream && hasVideo) {
      el.srcObject = stream;
      el.play?.().catch(() => {});
    } else {
      el.srcObject = null;
    }
  }, [stream, hasVideo]);

  useEffect(() => {
    const el = audioRef.current;
    if (!isLocal && el && stream) {
      el.srcObject = stream;
      el.play?.().catch(() => {});
    }
  }, [stream, isLocal]);

  const initials = (participant.name || '?').slice(0, 2);

  return (
    <div className={`participant-tile ${participant.isSpeaking ? 'speaking' : ''}`}>
      {hasVideo ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          onLoadedMetadata={(e) => e.currentTarget.play?.().catch(() => {})}
        />
      ) : (
        <div
          className="tile-avatar"
          style={{ background: participant.color || '#0F5C5C' }}
        >
          {initials}
        </div>
      )}

      {!isLocal && stream && <audio ref={audioRef} autoPlay playsInline />}

      <div className="tile-label">
        <span title={`[${participant.department}] ${participant.name}`}>
          [{participant.department}] {participant.name}
          {isLocal ? ' (我)' : ''}
        </span>
        <span className="tile-status-icons">
          {participant.micOn ? (
            <Mic size={12} color="#5eead4" />
          ) : (
            <MicOff size={12} color="#f87171" />
          )}
          {!participant.camOn && <VideoOff size={12} color="#cbd5e1" />}
        </span>
      </div>
    </div>
  );
}

export default function VideoStrip({
  participants,
  mySocketId,
  localStream,
  remoteStreams,
}) {
  if (!participants.length) return null;

  return (
    <div className="video-strip" aria-label="與會者語音與視訊列">
      {participants.map((p) => {
        const isLocal = p.socketId === mySocketId;
        const stream = isLocal ? localStream : remoteStreams[p.socketId];
        return (
          <MediaTile
            key={p.socketId}
            participant={p}
            stream={stream}
            isLocal={isLocal}
          />
        );
      })}
    </div>
  );
}
