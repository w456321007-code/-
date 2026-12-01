import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Eye,
  FileText,
  KeyRound,
  Lock,
  LogIn,
  Mic,
  PlusCircle,
  RefreshCw,
  Sparkles,
  User,
  Users,
} from 'lucide-react';
import {
  createRoom,
  fetchRecentRooms,
  joinRoom,
  loadUserProfile,
  saveUserProfile,
} from '../utils/api.js';

function formatRelativeTime(iso) {
  if (!iso) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (diffMin < 1) return '剛剛建立';
  if (diffMin < 60) return `${diffMin} 分鐘前`;
  const hrs = Math.floor(diffMin / 60);
  if (hrs < 24) return `${hrs} 小時前`;
  return new Date(iso).toLocaleDateString('zh-TW');
}

export default function Lobby({ initialRoomCode = '', onEnterRoom }) {
  const initialProfile = loadUserProfile();
  const [mode, setMode] = useState(initialRoomCode ? 'join' : 'create');
  const [title, setTitle] = useState('');
  const [roomCode, setRoomCode] = useState(initialRoomCode);
  const [password, setPassword] = useState('');
  const [department, setDepartment] = useState(initialProfile.department);
  const [name, setName] = useState(initialProfile.name);
  const [isListed, setIsListed] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [recentRooms, setRecentRooms] = useState([]);
  const [refreshingRooms, setRefreshingRooms] = useState(false);
  const [serverWaking, setServerWaking] = useState(false);

  const passwordInputRef = useRef(null);

  const refreshRooms = useCallback(async (showSpinner = false) => {
    if (showSpinner) setRefreshingRooms(true);
    let wakeTimer = null;
    if (!showSpinner) {
      wakeTimer = window.setTimeout(() => setServerWaking(true), 1500);
    }
    try {
      const res = await fetchRecentRooms();
      setRecentRooms(res.rooms || []);
      setServerWaking(false);
    } catch {
      // ignore transient network errors
    } finally {
      if (wakeTimer) clearTimeout(wakeTimer);
      if (showSpinner) setRefreshingRooms(false);
    }
  }, []);

  useEffect(() => {
    refreshRooms(false);
    const timer = window.setInterval(() => refreshRooms(false), 10000);
    return () => clearInterval(timer);
  }, [refreshRooms]);

  useEffect(() => {
    if (initialRoomCode) {
      setMode('join');
      setRoomCode(initialRoomCode);
    }
  }, [initialRoomCode]);

  const handleSelectRoom = (code) => {
    setMode('join');
    setRoomCode(code);
    setError('');
    window.setTimeout(() => {
      passwordInputRef.current?.focus();
    }, 30);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (!department.trim()) {
      setError('請輸入您的單位名稱（例如：研發部、專案企劃組）。');
      return;
    }
    if (!name.trim()) {
      setError('請輸入您的姓名或顯示名稱。');
      return;
    }
    if (!password.trim()) {
      setError('請輸入房間密碼。');
      return;
    }

    saveUserProfile({ department, name });
    setLoading(true);
    try {
      if (mode === 'create') {
        const res = await createRoom({
          title: title.trim() || '線上文件討論會議',
          password: password.trim(),
          department: department.trim(),
          name: name.trim(),
          isListed,
        });
        onEnterRoom(res);
      } else {
        if (!roomCode.trim()) {
          setError('請輸入會議室代碼。');
          setLoading(false);
          return;
        }
        const res = await joinRoom({
          code: roomCode.trim(),
          password: password.trim(),
          department: department.trim(),
          name: name.trim(),
        });
        onEnterRoom(res);
      }
    } catch (err) {
      setError(err.message || '無法進入會議室，請稍後再試。');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="lobby-page">
      <header className="lobby-header">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <FileText size={20} />
          </div>
          <div>
            <div className="brand-name">DocMeet 會議同步室</div>
            <div className="brand-sub">文件同步討論 · 會議錄音 · 逐字稿重點整理</div>
          </div>
        </div>
        <span className="badge badge-accent">
          <Lock size={13} /> 密碼驗證進房
        </span>
      </header>

      <main className="lobby-main">
        <section className="lobby-intro">
          <h1>讓跨單位討論聚焦在同一份文件上</h1>
          <p className="lead">
            開啟加密會議室，與會者輸入密碼並登記單位與名稱即可加入。所有人同步檢視
            PDF、簡報、Word、Excel 與共筆文件，會議過程自動錄音並整理成帶發言單位標記的逐字稿與會議紀要。
          </p>

          {/* Prominent Active & Cached Rooms Directory */}
          <div className="recent-rooms-box" style={{ marginBottom: 22 }}>
            <div className="recent-rooms-header">
              <h2 style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Users size={15} color="var(--accent)" />
                目前線上與暫存會議室（點擊直接帶入代碼）
              </h2>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span className="badge badge-accent">{recentRooms.length} 間</span>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  style={{ height: 26, padding: '0 8px', fontSize: 12 }}
                  disabled={refreshingRooms}
                  onClick={() => refreshRooms(true)}
                  title="立即重新整理房間列表"
                >
                  <RefreshCw size={13} /> 重新整理
                </button>
              </div>
            </div>

            {serverWaking ? (
              <div style={{ fontSize: 13, color: 'var(--amber)', padding: '10px 4px', fontWeight: 600 }}>
                正在喚醒雲端伺服器中，初次啟動約需 15～30 秒，請稍候...
              </div>
            ) : recentRooms.length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--ink-muted)', padding: '10px 4px' }}>
                目前尚無公開暫存的會議室，可直接於右側建立新會議（設為公開的房間會即時出現在這裡，仍需密碼才能進入）。
              </div>
            ) : (
              <div className="recent-list">
                {recentRooms.map((r) => (
                  <button
                    key={r.code}
                    type="button"
                    className="recent-item"
                    onClick={() => handleSelectRoom(r.code)}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                        <span className="recent-title">{r.title}</span>
                        {r.isLocked && (
                          <span className="badge badge-danger" style={{ fontSize: 11 }}>
                            <Lock size={10} /> 已鎖定
                          </span>
                        )}
                        {r.onlineCount > 0 ? (
                          <span className="badge badge-accent" style={{ fontSize: 11 }}>
                            進行中 · {r.onlineCount} 人
                          </span>
                        ) : (
                          <span className="badge" style={{ fontSize: 11 }}>
                            無人・暫存中
                          </span>
                        )}
                      </div>
                      <div className="recent-meta">
                        主持人：[{r.hostDepartment}] {r.hostName}
                        {r.docCount > 0 ? ` · ${r.docCount} 份文件` : ''}
                        {r.transcriptCount > 0 ? ` · ${r.transcriptCount} 筆逐字稿` : ''}
                        {` · ${formatRelativeTime(r.createdAt)}`}
                      </div>
                    </div>
                    <span className="recent-code">{r.code}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="feature-list">
            <div className="feature-row">
              <div className="feature-icon">
                <FileText size={18} />
              </div>
              <div>
                <h3>同步文件檢視、旋轉方向、標註與共筆</h3>
                <p>
                  上傳 PDF 或圖片即可全員同步翻頁與旋轉方向，支援主持人鎖定控頁、畫筆標註、釘選意見與即時共筆。
                </p>
              </div>
            </div>

            <div className="feature-row">
              <div className="feature-icon">
                <Mic size={18} />
              </div>
              <div>
                <h3>WebRTC 語音視訊通話＋會議錄音</h3>
                <p>
                  內建即時語音與可選開關視訊，會議錄音自動保存於房間，隨時回放、下載或轉錄逐字稿。
                </p>
              </div>
            </div>

            <div className="feature-row">
              <div className="feature-icon">
                <Sparkles size={18} />
              </div>
              <div>
                <h3>即時逐字稿與多模型重點整理</h3>
                <p>
                  支援瀏覽器免費即時語音辨識，亦支援自由切換 Gemini、OpenAI、Claude、Groq 等多模型整理並匯出 Markdown。
                </p>
              </div>
            </div>
          </div>
        </section>

        <section className="auth-card" aria-label="會議室進入表單">
          <div className="auth-tabs" role="tablist">
            <button
              id="tab-create-room"
              type="button"
              role="tab"
              aria-selected={mode === 'create'}
              className={`auth-tab ${mode === 'create' ? 'active' : ''}`}
              onClick={() => {
                setMode('create');
                setError('');
              }}
            >
              <PlusCircle size={16} /> 開啟新會議
            </button>
            <button
              id="tab-join-room"
              type="button"
              role="tab"
              aria-selected={mode === 'join'}
              className={`auth-tab ${mode === 'join' ? 'active' : ''}`}
              onClick={() => {
                setMode('join');
                setError('');
              }}
            >
              <LogIn size={16} /> 輸入密碼加入
            </button>
          </div>

          <form className="auth-form" onSubmit={handleSubmit}>
            {mode === 'create' ? (
              <div className="field">
                <label htmlFor="input-room-title">會議名稱</label>
                <input
                  id="input-room-title"
                  className="input"
                  type="text"
                  placeholder="例如：第一工務所 路權協商會議"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>
            ) : (
              <div className="field">
                <label htmlFor="input-room-code">
                  會議室代碼 <span className="req">*</span>
                </label>
                <input
                  id="input-room-code"
                  className="input input-mono"
                  type="text"
                  placeholder="點左側房間帶入，或手動輸入如 AB3-9K2"
                  value={roomCode}
                  onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                  required
                />
              </div>
            )}

            <div className="field">
              <label htmlFor="input-room-password">
                <KeyRound size={14} />
                {mode === 'create' ? '設定房間密碼（至少 4 碼）' : '房間密碼'}
                <span className="req">*</span>
              </label>
              <input
                ref={passwordInputRef}
                id="input-room-password"
                className="input"
                type="password"
                placeholder={mode === 'create' ? '請設定進房密碼，分享給與會者' : '請輸入主持人提供的密碼'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={mode === 'create' ? 4 : 1}
                required
              />
            </div>

            {mode === 'create' && (
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 13,
                  color: 'var(--ink-secondary)',
                  cursor: 'pointer',
                  userSelect: 'none',
                }}
              >
                <input
                  id="checkbox-room-listed"
                  type="checkbox"
                  checked={isListed}
                  onChange={(e) => setIsListed(e.target.checked)}
                  style={{ accentColor: 'var(--accent)', width: 15, height: 15 }}
                />
                <Eye size={14} color="var(--accent)" />
                <span>顯示於首頁會議室清單（取消勾選則隱藏，僅能靠代碼加入）</span>
              </label>
            )}

            <div className="form-divider">
              <Users size={13} /> 與會者身分登記（顯示於標註與逐字稿）
            </div>

            <div className="form-grid-2">
              <div className="field">
                <label htmlFor="input-department">
                  <Building2 size={14} /> 單位 <span className="req">*</span>
                </label>
                <input
                  id="input-department"
                  className="input"
                  type="text"
                  placeholder="例如：第一工務所、資訊處"
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="input-name">
                  <User size={14} /> 名稱 <span className="req">*</span>
                </label>
                <input
                  id="input-name"
                  className="input"
                  type="text"
                  placeholder="例如：王小明"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </div>
            </div>

            {error && (
              <div className="alert-error" role="alert">
                <AlertCircle size={16} style={{ flexShrink: 0 }} />
                <span>{error}</span>
              </div>
            )}

            <button
              id="btn-submit-lobby"
              type="submit"
              className="btn btn-primary btn-lg"
              disabled={loading}
            >
              {loading
                ? '驗證並進入中...'
                : mode === 'create'
                  ? '建立加密會議室並進入'
                  : '驗證密碼並加入會議'}
            </button>

            <p className="helper-note">
              密碼於伺服器以加密雜湊驗證，絕不明文儲存。進入會議室後可隨時複製邀請連結，主持人也可一鍵結束並刪除房間。
            </p>
          </form>
        </section>
      </main>
    </div>
  );
}
