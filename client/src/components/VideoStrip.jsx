import { useEffect, useRef, useState } from 'react';
import {
  Hand,
  Maximize2,
  Mic,
  MicOff,
  MonitorUp,
  RefreshCw,
  UserX,
  VideoOff,
  WifiOff,
  X,
} from 'lucide-react';

function MediaTile({
  participant,
  stream,
  isLocal,
  peerState,
  canModerate,
  onMute,
  onKick,
  onReconnect,
  onSpotlight,
}) {
  const videoRef = useRef(null);

  const videoTracks = stream
    ? stream.getVideoTracks().filter((t) => t.readyState === 'live')
    : [];
  const hasVideo =
    videoTracks.length > 0 &&
    (isLocal ? true : participant.camOn !== false || participant.screenOn === true);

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

  const initials = (participant.name || '?').slice(0, 2);
  const showConnBadge = !isLocal && (peerState === 'reconnecting' || peerState === 'failed');

  return (
    <div
      className={`participant-tile ${participant.isSpeaking ? 'speaking' : ''} ${
        participant.handRaised ? 'hand-raised' : ''
      }`}
    >
      {/* Top-left badges: hand raised / screen sharing / connection recovery */}
      {(participant.handRaised || participant.screenOn || showConnBadge) && (
        <div className="tile-top-badges">
          {participant.handRaised && (
            <span className="tile-badge tile-badge-hand" title="舉手請求發言">
              <Hand size={11} /> 舉手
            </span>
          )}
          {participant.screenOn && (
            <span className="tile-badge tile-badge-screen" title="正在分享螢幕">
              <MonitorUp size={11} /> 螢幕
            </span>
          )}
          {!isLocal && peerState === 'reconnecting' && (
            <span className="tile-badge tile-badge-reconnecting" title="正在自動重新建立語音／視訊連線">
              <RefreshCw size={10} className="spin" /> 重連中
            </span>
          )}
          {!isLocal && peerState === 'failed' && (
            <button
              type="button"
              className="tile-badge tile-badge-failed"
              onClick={(e) => {
                e.stopPropagation();
                onReconnect?.(participant.socketId);
              }}
              title="與此成員的語音連線受阻（可能是防火牆或瞬斷），點擊重新連線"
            >
              <WifiOff size={10} /> 重試語音
            </button>
          )}
        </div>
      )}

      {/* Top-right action buttons */}
      <div className="tile-actions">
        {hasVideo && (
          <button
            type="button"
            className="tile-action-btn"
            onClick={() => onSpotlight?.({ participant, stream, isLocal })}
            title="放大檢視畫面"
            aria-label="放大檢視畫面"
          >
            <Maximize2 size={12} />
          </button>
        )}
        {canModerate && participant.micOn && (
          <button
            type="button"
            className="tile-action-btn"
            onClick={() => onMute?.(participant)}
            title={`將 [${participant.department}] ${participant.name} 靜音`}
            aria-label={`靜音 ${participant.name}`}
          >
            <MicOff size={12} />
          </button>
        )}
        {canModerate && (
          <button
            type="button"
            className="tile-action-btn danger"
            onClick={() => onKick?.(participant)}
            title={`將 [${participant.department}] ${participant.name} 移出會議室`}
            aria-label={`移出 ${participant.name}`}
          >
            <UserX size={12} />
          </button>
        )}
      </div>

      {hasVideo ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          style={participant.screenOn ? { objectFit: 'contain', background: '#0f172a' } : undefined}
          onClick={() => onSpotlight?.({ participant, stream, isLocal })}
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
          {!participant.camOn && !participant.screenOn && <VideoOff size={12} color="#cbd5e1" />}
        </span>
      </div>
    </div>
  );
}

function SpotlightModal({ spotlight, onClose }) {
  const videoRef = useRef(null);
  useEffect(() => {
    const el = videoRef.current;
    if (el && spotlight?.stream) {
      el.srcObject = spotlight.stream;
      el.play?.().catch(() => {});
    }
  }, [spotlight]);

  if (!spotlight) return null;
  const { participant, isLocal } = spotlight;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ maxWidth: 'min(92vw, 1080px)', background: '#0f172a', borderColor: '#334155' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header" style={{ color: '#f8fafc', borderColor: '#334155' }}>
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15 }}>
            {participant.screenOn && <MonitorUp size={16} color="#5eead4" />}
            [{participant.department}] {participant.name}
            {isLocal ? ' (我)' : ''}
            {participant.screenOn ? ' — 螢幕分享中' : ''}
          </h2>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            style={{ color: '#e2e8f0' }}
            onClick={onClose}
          >
            <X size={16} /> 關閉
          </button>
        </div>
        <div style={{ padding: 12, display: 'flex', justifyContent: 'center', background: '#020617' }}>
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            style={{ maxWidth: '100%', maxHeight: '76vh', borderRadius: 8, objectFit: 'contain' }}
          />
        </div>
      </div>
    </div>
  );
}

export default function VideoStrip({
  participants,
  mySocketId,
  isHost = false,
  onMuteParticipant,
  onKickParticipant,
  peerStates = {},
  onReconnectPeer,
  localStream,
  remoteStreams,
}) {
  const [spotlightSocketId, setSpotlightSocketId] = useState(null);

  if (!participants.length) return null;

  const spotlightParticipant = spotlightSocketId
    ? participants.find((p) => p.socketId === spotlightSocketId)
    : null;
  const spotlightStream = spotlightParticipant
    ? spotlightParticipant.socketId === mySocketId
      ? localStream
      : remoteStreams[spotlightParticipant.socketId]
    : null;

  return (
    <>
      <div className="video-strip" aria-label="與會者語音與視訊列">
        {participants.map((p) => {
          const isLocal = p.socketId === mySocketId;
          const stream = isLocal ? localStream : remoteStreams[p.socketId];
          const canModerate = Boolean(isHost && !isLocal && p.role !== 'host');
          return (
            <MediaTile
              key={p.socketId}
              participant={p}
              stream={stream}
              isLocal={isLocal}
              peerState={peerStates[p.socketId]}
              canModerate={canModerate}
              onMute={onMuteParticipant}
              onKick={onKickParticipant}
              onReconnect={onReconnectPeer}
              onSpotlight={() => setSpotlightSocketId(p.socketId)}
            />
          );
        })}
      </div>

      {spotlightParticipant && spotlightStream && (
        <SpotlightModal
          spotlight={{
            participant: spotlightParticipant,
            stream: spotlightStream,
            isLocal: spotlightParticipant.socketId === mySocketId,
          }}
          onClose={() => setSpotlightSocketId(null)}
        />
      )}
    </>
  );
}
