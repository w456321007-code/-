import { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  Download,
  FileAudio,
  Hand,
  MessageSquare,
  Mic,
  MicOff,
  Search,
  Send,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  Users,
  UserX,
  Video,
  Wand2,
  X,
} from 'lucide-react';
import {
  PROVIDER_LABELS,
  exportMarkdownUrl,
  recordingFileUrl,
  summarizeMeeting,
  transcribeRecording,
  uploadRecordingBlob,
} from '../utils/api.js';

function formatClock(ms) {
  const d = new Date(ms || Date.now());
  return d.toLocaleTimeString('zh-TW', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function formatDuration(sec) {
  const s = Math.max(0, Math.round(sec || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export default function RightSidebar({
  room,
  me,
  token,
  socket,
  participants,
  participantsHistory,
  kickedList = [],
  onMuteParticipant,
  onMuteAll,
  onKickParticipant,
  onUnbanParticipant,
  mobileOpen = false,
  onCloseMobile,
  transcripts,
  recordings,
  messages,
  summary,
  speech,
  aiConfig,
  onOpenAiSettings,
  onInsertSummaryToNotes,
  onToast,
}) {
  const [tab, setTab] = useState('transcript'); // 'transcript' | 'summary' | 'chat' | 'people'
  const [searchQuery, setSearchQuery] = useState('');
  const [tagFilter, setTagFilter] = useState('all');
  const [manualText, setManualText] = useState('');
  const [chatText, setChatText] = useState('');
  const [summarizing, setSummarizing] = useState(false);
  const [transcribingId, setTranscribingId] = useState('');
  const [uploadingAudio, setUploadingAudio] = useState(false);

  const audioUploadRef = useRef(null);

  const filteredTranscripts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return transcripts.filter((t) => {
      if (tagFilter !== 'all' && t.tag !== tagFilter) return false;
      if (!q) return true;
      return (
        t.text.toLowerCase().includes(q) ||
        t.speakerDepartment.toLowerCase().includes(q) ||
        t.speakerName.toLowerCase().includes(q)
      );
    });
  }, [transcripts, searchQuery, tagFilter]);

  const summaryProvider = aiConfig.summaryProvider || 'gemini';
  const summaryModel = aiConfig.summaryModel || 'gemini-3.8-flash';
  const transcribeProvider = aiConfig.transcribeProvider || 'gemini';
  const transcribeModel = aiConfig.transcribeModel || 'gemini-3.8-flash';

  const providerName =
    summaryProvider === 'builtin'
      ? '內建智慧整理'
      : summaryModel
        ? `${PROVIDER_LABELS[summaryProvider] || summaryProvider} · ${summaryModel}`
        : PROVIDER_LABELS[summaryProvider] || summaryProvider;

  const handleManualTranscript = (e) => {
    e.preventDefault();
    if (!manualText.trim()) return;
    socket?.emit('transcript:add', {
      text: manualText.trim(),
      source: 'manual',
      timestampMs: Date.now(),
    });
    setManualText('');
  };

  const handleSendChat = (e) => {
    e.preventDefault();
    if (!chatText.trim()) return;
    socket?.emit('chat:send', { text: chatText.trim() });
    setChatText('');
  };

  const handleSummarize = async () => {
    setSummarizing(true);
    try {
      await summarizeMeeting(room.code, token, {
        provider: summaryProvider,
        model: summaryModel,
        apiKey: aiConfig.keys?.[summaryProvider] || '',
        baseUrl: summaryProvider === 'custom' ? aiConfig.customBaseUrl : '',
      });
      setTab('summary');
      onToast?.('已完成逐字稿重點整理並同步至全房！', 'success');
    } catch (err) {
      onToast?.(err.message || '重點整理失敗', 'error');
      if (String(err.message || '').includes('API Key')) {
        onOpenAiSettings();
      }
    } finally {
      setSummarizing(false);
    }
  };

  const handleTranscribeRecording = async (recId) => {
    setTranscribingId(recId);
    try {
      const res = await transcribeRecording(room.code, token, recId, {
        provider: transcribeProvider,
        model: transcribeModel,
        apiKey: aiConfig.keys?.[transcribeProvider] || '',
        baseUrl: transcribeProvider === 'custom' ? aiConfig.customBaseUrl : '',
      });
      onToast?.(`錄音轉錄完成，共新增 ${res.count} 筆逐字稿。`, 'success');
    } catch (err) {
      onToast?.(err.message || '錄音轉錄失敗', 'error');
      if (String(err.message || '').includes('API Key')) {
        onOpenAiSettings();
      }
    } finally {
      setTranscribingId('');
    }
  };

  const handleUploadExternalAudio = async (file) => {
    if (!file) return;
    setUploadingAudio(true);
    try {
      await uploadRecordingBlob(room.code, token, file, file.name, 0);
      onToast?.(`已上傳錄音檔「${file.name}」`, 'success');
    } catch (err) {
      onToast?.(err.message || '錄音上傳失敗', 'error');
    } finally {
      setUploadingAudio(false);
    }
  };

  const maxDeptCount = useMemo(() => {
    const stats = summary?.content?.departmentStats || [];
    return Math.max(1, ...stats.map((s) => s.count || 0));
  }, [summary]);

  const raisedHandsCount = useMemo(
    () => participants.filter((p) => p.handRaised).length,
    [participants],
  );

  const sortedParticipants = useMemo(() => {
    return [...participants].sort((a, b) => {
      if (Boolean(b.handRaised) !== Boolean(a.handRaised)) {
        return b.handRaised ? 1 : -1;
      }
      if (a.role !== b.role) {
        return a.role === 'host' ? -1 : 1;
      }
      return 0;
    });
  }, [participants]);

  return (
    <aside
      className={`right-sidebar ${mobileOpen ? 'mobile-open' : ''}`}
      aria-label="會議協作側欄"
    >
      <div className="sidebar-tabs" role="tablist">
        <button
          id="sidebar-tab-transcript"
          type="button"
          className={`sidebar-tab ${tab === 'transcript' ? 'active' : ''}`}
          onClick={() => setTab('transcript')}
        >
          逐字稿
          <span className="tab-count">{transcripts.length}</span>
        </button>
        <button
          id="sidebar-tab-summary"
          type="button"
          className={`sidebar-tab ${tab === 'summary' ? 'active' : ''}`}
          onClick={() => setTab('summary')}
        >
          重點整理
        </button>
        <button
          id="sidebar-tab-chat"
          type="button"
          className={`sidebar-tab ${tab === 'chat' ? 'active' : ''}`}
          onClick={() => setTab('chat')}
        >
          討論
          <span className="tab-count">{messages.length}</span>
        </button>
        <button
          id="sidebar-tab-people"
          type="button"
          className={`sidebar-tab ${tab === 'people' ? 'active' : ''}`}
          onClick={() => setTab('people')}
        >
          與會者
          <span className="tab-count">
            {participants.length}
            {raisedHandsCount > 0 ? ` · ✋${raisedHandsCount}` : ''}
          </span>
        </button>
        {onCloseMobile && (
          <button
            type="button"
            className="sidebar-mobile-close"
            onClick={onCloseMobile}
            aria-label="關閉側欄"
            title="關閉側欄"
          >
            <X size={16} />
          </button>
        )}
      </div>

      {/* TAB 1: LIVE TRANSCRIPT & RECORDINGS */}
      {tab === 'transcript' && (
        <div className="sidebar-panel">
          <div className="sidebar-controls">
            <div className="controls-row">
              <button
                id="btn-toggle-speech-sidebar"
                type="button"
                className={`btn btn-sm ${speech.listening ? 'btn-danger' : 'btn-primary'}`}
                style={{ flex: 1 }}
                onClick={speech.toggleListening}
              >
                {speech.listening ? <MicOff size={14} /> : <Mic size={14} />}
                {speech.listening ? '停止即時語音轉錄' : '開啟即時語音逐字稿'}
              </button>
              <select
                className="select"
                style={{ width: 96, padding: '5px 8px', fontSize: 12.5 }}
                value={speech.lang}
                onChange={(e) => speech.setLang(e.target.value)}
                aria-label="語音辨識語言"
              >
                <option value="zh-TW">繁體中文</option>
                <option value="en-US">English</option>
              </select>
            </div>

            <div className="controls-row">
              <div style={{ position: 'relative', flex: 1 }}>
                <Search
                  size={13}
                  style={{
                    position: 'absolute',
                    left: 9,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    color: 'var(--ink-muted)',
                  }}
                />
                <input
                  className="input"
                  style={{ padding: '6px 10px 6px 28px', fontSize: 12.5 }}
                  placeholder="搜尋逐字稿、單位或姓名..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
              <select
                className="select"
                style={{ width: 82, padding: '6px 6px', fontSize: 12 }}
                value={tagFilter}
                onChange={(e) => setTagFilter(e.target.value)}
                aria-label="依標記篩選"
              >
                <option value="all">全部</option>
                <option value="decision">決議</option>
                <option value="action">待辦</option>
              </select>
            </div>
          </div>

          <div className="sidebar-scroll">
            {filteredTranscripts.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '28px 12px', color: 'var(--ink-muted)', fontSize: 13 }}>
                尚未有逐字稿紀錄。
                <br />
                點選上方「開啟即時語音逐字稿」邊講邊轉錄，或直接於下方手動記錄發言重點。
              </div>
            ) : (
              filteredTranscripts.map((item) => (
                <article
                  key={item.id}
                  className={`transcript-item tag-${item.tag}`}
                >
                  <div className="transcript-meta">
                    <div className="transcript-speaker">
                      <span className="transcript-dept">{item.speakerDepartment}</span>
                      {item.speakerName}
                    </div>
                    <span className="transcript-time">
                      {formatClock(item.timestampMs)}
                    </span>
                  </div>
                  <p className="transcript-text">{item.text}</p>
                  <div className="transcript-actions">
                    <button
                      type="button"
                      className={`mini-tag-btn ${
                        item.tag === 'decision' ? 'active-decision' : ''
                      }`}
                      onClick={() =>
                        socket?.emit('transcript:update', {
                          id: item.id,
                          tag: item.tag === 'decision' ? 'normal' : 'decision',
                        })
                      }
                    >
                      決議
                    </button>
                    <button
                      type="button"
                      className={`mini-tag-btn ${
                        item.tag === 'action' ? 'active-action' : ''
                      }`}
                      onClick={() =>
                        socket?.emit('transcript:update', {
                          id: item.id,
                          tag: item.tag === 'action' ? 'normal' : 'action',
                        })
                      }
                    >
                      待辦
                    </button>
                    {(me.role === 'host' ||
                      (item.speakerDepartment === me.department &&
                        item.speakerName === me.name)) && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon"
                        style={{ marginLeft: 'auto', width: 24, height: 24 }}
                        onClick={() => socket?.emit('transcript:delete', { id: item.id })}
                        title="刪除此筆逐字稿"
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                </article>
              ))
            )}
          </div>

          {/* Recordings Drawer */}
          <div className="recordings-box">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span style={{ fontSize: 12.5, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <FileAudio size={14} color="var(--accent)" /> 會議錄音檔（{recordings.length}）
              </span>
              <input
                ref={audioUploadRef}
                type="file"
                accept="audio/*"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleUploadExternalAudio(file);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                className="btn btn-sm"
                style={{ height: 26, fontSize: 11.5, padding: '0 8px' }}
                disabled={uploadingAudio}
                onClick={() => audioUploadRef.current?.click()}
              >
                <Upload size={12} /> {uploadingAudio ? '上傳中...' : '匯入音檔'}
              </button>
            </div>

            {recordings.length === 0 ? (
              <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--ink-muted)' }}>
                點擊下方「開始錄音」可錄製多方語音並自動保存於此。
              </p>
            ) : (
              recordings.map((rec) => (
                <div key={rec.id} className="recording-card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                    <strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {rec.original_name}
                    </strong>
                    <span className="transcript-time">
                      {rec.duration_sec > 0 ? formatDuration(rec.duration_sec) : '音檔'}
                    </span>
                  </div>
                  <audio controls src={recordingFileUrl(rec.id, token)} preload="metadata" />
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                      [{rec.recorded_by_department}] {rec.recorded_by_name}
                    </span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <a
                        className="btn btn-sm"
                        style={{ height: 25, fontSize: 11.5, padding: '0 8px', textDecoration: 'none' }}
                        href={recordingFileUrl(rec.id, token)}
                        download={rec.original_name}
                      >
                        <Download size={12} />
                      </a>
                      <button
                        type="button"
                        className="btn btn-sm btn-soft"
                        style={{ height: 25, fontSize: 11.5, padding: '0 8px' }}
                        disabled={transcribingId === rec.id}
                        onClick={() => handleTranscribeRecording(rec.id)}
                      >
                        <Wand2 size={12} />
                        {transcribingId === rec.id ? '轉錄中...' : 'AI 轉逐字稿'}
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          <form className="sidebar-footer" onSubmit={handleManualTranscript}>
            <input
              id="input-manual-transcript"
              className="input"
              style={{ padding: '7px 10px', fontSize: 13 }}
              placeholder={`以 [${me.department}] ${me.name} 補充逐字稿...`}
              value={manualText}
              onChange={(e) => setManualText(e.target.value)}
            />
            <button type="submit" className="btn btn-primary btn-sm" style={{ height: 36 }}>
              新增
            </button>
          </form>
        </div>
      )}

      {/* TAB 2: AI MEETING SUMMARY & EXPORT */}
      {tab === 'summary' && (
        <div className="sidebar-panel">
          <div className="sidebar-controls">
            <div className="controls-row">
              <button
                id="btn-generate-summary"
                type="button"
                className="btn btn-primary btn-sm"
                style={{ flex: 1 }}
                disabled={summarizing}
                onClick={handleSummarize}
              >
                <Sparkles size={14} />
                {summarizing ? '正在整理逐字稿...' : `一鍵整理重點（${providerName}）`}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={onOpenAiSettings}
              >
                引擎設定
              </button>
            </div>

            <div className="controls-row">
              <button
                type="button"
                className="btn btn-sm btn-soft"
                style={{ flex: 1 }}
                disabled={!summary}
                onClick={onInsertSummaryToNotes}
              >
                匯入共筆文件
              </button>
              <a
                className="btn btn-sm"
                style={{ flex: 1, textDecoration: 'none' }}
                href={exportMarkdownUrl(room.code, token)}
              >
                <Download size={14} /> 匯出完整 .md
              </a>
            </div>
          </div>

          <div className="sidebar-scroll">
            {!summary ? (
              <div style={{ textAlign: 'center', padding: '32px 14px', color: 'var(--ink-muted)', fontSize: 13.5, lineHeight: 1.65 }}>
                點擊上方「一鍵整理重點」，系統將自動彙整目前所有的會議逐字稿與共筆內容，歸納出會議摘要、各單位發言統計、決議事項與待辦清單。
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--ink-muted)' }}>
                  <span>{summary.content?.engineLabel || summary.provider}</span>
                  <span>整理者：{summary.createdBy}</span>
                </div>

                <section className="summary-section">
                  <h3>
                    <Sparkles size={14} /> 會議摘要
                  </h3>
                  <p>{summary.content?.summary}</p>
                </section>

                {summary.content?.departmentStats?.length > 0 && (
                  <section className="summary-section">
                    <h3>
                      <Users size={14} /> 各單位發言分布
                    </h3>
                    {summary.content.departmentStats.map((stat) => (
                      <div key={stat.department} className="stat-bar-row">
                        <span style={{ minWidth: 72, fontWeight: 600 }}>{stat.department}</span>
                        <div className="stat-bar-track">
                          <div
                            className="stat-bar-fill"
                            style={{ width: `${Math.round((stat.count / maxDeptCount) * 100)}%` }}
                          />
                        </div>
                        <span className="transcript-time">{stat.count} 筆</span>
                      </div>
                    ))}
                  </section>
                )}

                <section className="summary-section">
                  <h3>
                    <ClipboardList size={14} /> 討論重點
                  </h3>
                  {summary.content?.keyPoints?.length ? (
                    <ul className="summary-list">
                      {summary.content.keyPoints.map((pt, i) => (
                        <li key={i}>{pt}</li>
                      ))}
                    </ul>
                  ) : (
                    <p style={{ color: 'var(--ink-muted)' }}>尚無討論重點</p>
                  )}
                </section>

                <section className="summary-section">
                  <h3>
                    <CheckCircle2 size={14} /> 決議事項
                  </h3>
                  {summary.content?.decisions?.length ? (
                    <ul className="summary-list">
                      {summary.content.decisions.map((d, i) => (
                        <li key={i}>{d}</li>
                      ))}
                    </ul>
                  ) : (
                    <p style={{ color: 'var(--ink-muted)' }}>尚未歸納出明確決議（可在逐字稿標記「決議」）</p>
                  )}
                </section>

                <section className="summary-section">
                  <h3>
                    <ClipboardList size={14} color="var(--amber)" /> 待辦清單（Action Items）
                  </h3>
                  {summary.content?.actionItems?.length ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {summary.content.actionItems.map((item, i) => (
                        <div key={i} className="action-card">
                          <div>{item.task}</div>
                          <div className="action-card-meta">
                            <span>負責：{item.owner || '待指定'}</span>
                            <span>期限：{item.due || '待確認'}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p style={{ color: 'var(--ink-muted)' }}>尚無待辦項目（可在逐字稿標記「待辦」）</p>
                  )}
                </section>
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: CHAT */}
      {tab === 'chat' && (
        <div className="sidebar-panel">
          <div className="sidebar-scroll">
            {messages.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '30px 12px', color: 'var(--ink-muted)', fontSize: 13 }}>
                <MessageSquare size={22} style={{ marginBottom: 8, opacity: 0.5 }} />
                <div>可在此傳送文字訊息、補充連結或投票表決。</div>
              </div>
            ) : (
              messages.map((m) => {
                const isMine =
                  m.senderDepartment === me.department && m.senderName === me.name;
                return (
                  <div key={m.id} className={`chat-bubble ${isMine ? 'mine' : ''}`}>
                    <div className="transcript-meta">
                      <div className="transcript-speaker">
                        <span className="transcript-dept">{m.senderDepartment}</span>
                        {m.senderName}
                      </div>
                      <span className="transcript-time">
                        {formatClock(new Date(m.createdAt).getTime())}
                      </span>
                    </div>
                    <p className="transcript-text">{m.text}</p>
                  </div>
                );
              })
            )}
          </div>
          <form className="sidebar-footer" onSubmit={handleSendChat}>
            <input
              id="input-chat-message"
              className="input"
              style={{ padding: '7px 10px', fontSize: 13 }}
              placeholder="輸入討論訊息..."
              value={chatText}
              onChange={(e) => setChatText(e.target.value)}
            />
            <button type="submit" className="btn btn-primary btn-sm" style={{ height: 36 }}>
              <Send size={14} />
            </button>
          </form>
        </div>
      )}

      {/* TAB 4: PARTICIPANTS */}
      {tab === 'people' && (
        <div className="sidebar-panel">
          <div className="sidebar-scroll">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-secondary)' }}>
                目前在線成員（{participants.length}）
              </div>
              {me.role === 'host' && participants.length > 1 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ height: 26, padding: '0 8px', fontSize: 11.5 }}
                  onClick={() => onMuteAll?.()}
                  title="一鍵將所有非主持人成員的麥克風靜音"
                >
                  <MicOff size={12} /> 全員靜音
                </button>
              )}
            </div>
            {sortedParticipants.map((p) => {
              const isMe = p.socketId === socket?.id;
              const canModerate = me.role === 'host' && !isMe && p.role !== 'host';
              return (
                <div key={p.socketId} className="participant-row">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                    <div
                      className="participant-avatar-sm"
                      style={{ background: p.color || '#0F5C5C' }}
                    >
                      {(p.name || '?').slice(0, 1)}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 13.5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                        <span>{p.name}</span>
                        {isMe && (
                          <span style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                            (我)
                          </span>
                        )}
                        {p.role === 'host' && (
                          <span className="badge badge-accent" style={{ fontSize: 10.5 }}>
                            主持人
                          </span>
                        )}
                        {p.handRaised && (
                          <span className="badge badge-amber" style={{ fontSize: 10.5 }}>
                            <Hand size={10} /> 舉手
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>{p.department}</div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                    {p.isRecording && <span className="badge badge-danger">錄音中</span>}
                    {p.micOn ? (
                      <Mic size={15} color="var(--accent)" />
                    ) : (
                      <MicOff size={15} color="var(--ink-muted)" />
                    )}
                    {p.camOn && <Video size={15} color="var(--accent)" />}
                    {canModerate && p.micOn && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ height: 26, padding: '0 7px', fontSize: 11.5 }}
                        onClick={() => onMuteParticipant?.(p)}
                        title={`將 [${p.department}] ${p.name} 靜音`}
                      >
                        <MicOff size={12} />
                      </button>
                    )}
                    {canModerate && (
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        style={{ height: 26, padding: '0 8px', fontSize: 11.5 }}
                        onClick={() => onKickParticipant?.(p)}
                        title={`將 [${p.department}] ${p.name} 移出會議室`}
                      >
                        <UserX size={12} /> 移出
                      </button>
                    )}
                  </div>
                </div>
              );
            })}

            {me.role === 'host' && kickedList.length > 0 && (
              <>
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--danger)', marginTop: 12 }}>
                  已移出／禁止重進名單（{kickedList.length}）
                </div>
                {kickedList.map((item) => (
                  <div key={item.key} className="participant-row">
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>
                        [{item.department}] {item.name}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                        已移出，目前無法自行重進
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ height: 26, padding: '0 8px', fontSize: 11.5, flexShrink: 0 }}
                      onClick={() => onUnbanParticipant?.(item)}
                      title="解除封鎖，允許該成員重新輸入密碼進房"
                    >
                      <UserCheck size={12} /> 允許重進
                    </button>
                  </div>
                ))}
              </>
            )}

            {participantsHistory.length > 0 && (
              <>
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-secondary)', marginTop: 12 }}>
                  本次會議簽到紀錄（含所有單位）
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {participantsHistory.map((h, i) => (
                    <span key={i} className="badge">
                      [{h.department}] {h.name}
                    </span>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
