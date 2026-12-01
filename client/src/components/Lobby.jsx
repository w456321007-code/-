import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Building2,
  FileText,
  KeyRound,
  Lock,
  LogIn,
  Mic,
  PlusCircle,
  Sparkles,
  User,
  Users,
} from 'lucide-react';
import { createRoom, fetchRecentRooms, joinRoom } from '../utils/api.js';

export default function Lobby({ initialRoomCode = '', onEnterRoom }) {
  const [mode, setMode] = useState(initialRoomCode ? 'join' : 'create');
  const [title, setTitle] = useState('');
  const [roomCode, setRoomCode] = useState(initialRoomCode);
  const [password, setPassword] = useState('');
  const [department, setDepartment] = useState('');
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [recentRooms, setRecentRooms] = useState([]);

  useEffect(() => {
    fetchRecentRooms()
      .then((res) => setRecentRooms(res.rooms || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (initialRoomCode) {
      setMode('join');
      setRoomCode(initialRoomCode);
    }
  }, [initialRoomCode]);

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

    setLoading(true);
    try {
      if (mode === 'create') {
        const res = await createRoom({
          title: title.trim() || '線上文件討論會議',
          password: password.trim(),
          department: department.trim(),
          name: name.trim(),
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
            PDF、簡報與共筆文件，會議過程自動錄音並整理成帶發言單位標記的逐字稿與會議紀要。
          </p>

          <div className="feature-list">
            <div className="feature-row">
              <div className="feature-icon">
                <FileText size={18} />
              </div>
              <div>
                <h3>同步文件檢視、標註與共筆</h3>
                <p>
                  上傳 PDF 或圖片即可全員同步翻頁、畫筆標註、釘選討論意見與即時雷射游標，隨時切換至線上共筆整理決議。
                </p>
              </div>
            </div>

            <div className="feature-row">
              <div className="feature-icon">
                <Mic size={18} />
              </div>
              <div>
                <h3>WebRTC 語音視訊通話＋多軌混合錄音</h3>
                <p>
                  內建即時語音與可選開關視訊，錄音系統會自動混合與會者音訊並保存至房間，隨時回放或轉錄。
                </p>
              </div>
            </div>

            <div className="feature-row">
              <div className="feature-icon">
                <Sparkles size={18} />
              </div>
              <div>
                <h3>即時逐字稿與結構化重點整理</h3>
                <p>
                  支援瀏覽器免費即時語音辨識（自動標註單位與發言者），亦支援接入 Gemini／OpenAI
                  API 進行音檔精準轉錄與 AI 摘要匯出。
                </p>
              </div>
            </div>
          </div>

          {recentRooms.length > 0 && (
            <div className="recent-rooms-box">
              <div className="recent-rooms-header">
                <h2>近期建立的會議室（仍需密碼進入）</h2>
                <span className="badge">{recentRooms.length} 間</span>
              </div>
              <div className="recent-list">
                {recentRooms.map((r) => (
                  <button
                    key={r.code}
                    type="button"
                    className="recent-item"
                    onClick={() => {
                      setMode('join');
                      setRoomCode(r.code);
                      setError('');
                    }}
                  >
                    <div>
                      <div className="recent-title">{r.title}</div>
                      <div className="recent-meta">
                        主持人：[{r.hostDepartment}] {r.hostName}
                        {r.onlineCount > 0 ? ` · 目前線上 ${r.onlineCount} 人` : ''}
                      </div>
                    </div>
                    <span className="recent-code">{r.code}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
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
                  placeholder="例如：Q4 產品規格審查會議"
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
                  placeholder="例如：AB3-9K2"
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
                  placeholder="例如：資訊處、設計部"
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
              密碼於伺服器以加密雜湊驗證，絕不明文儲存。進入會議室後可隨時複製邀請連結分享給其他單位同仁。
            </p>
          </form>
        </section>
      </main>
    </div>
  );
}
