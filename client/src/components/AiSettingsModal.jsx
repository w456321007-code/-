import { useState } from 'react';
import { FileAudio, Globe, KeyRound, Sparkles, X } from 'lucide-react';
import {
  PROVIDER_LABELS,
  SUMMARY_MODELS,
  TRANSCRIBE_MODELS,
} from '../utils/api.js';

const KEY_PLACEHOLDERS = {
  gemini: 'AIza...',
  openai: 'sk-...',
  claude: 'sk-ant-...',
  groq: 'gsk_...',
  custom: '選填（若本機 Ollama 可留空）',
};

export default function AiSettingsModal({ config, serverEnvKeys, onSave, onClose }) {
  const [summaryProvider, setSummaryProvider] = useState(config.summaryProvider || 'builtin');
  const [summaryModel, setSummaryModel] = useState(config.summaryModel || 'builtin');
  const [transcribeProvider, setTranscribeProvider] = useState(
    config.transcribeProvider || 'gemini',
  );
  const [transcribeModel, setTranscribeModel] = useState(
    config.transcribeModel || 'gemini-2.5-flash',
  );
  const [keys, setKeys] = useState({
    gemini: config.keys?.gemini || '',
    openai: config.keys?.openai || '',
    claude: config.keys?.claude || '',
    groq: config.keys?.groq || '',
    custom: config.keys?.custom || '',
  });
  const [customBaseUrl, setCustomBaseUrl] = useState(config.customBaseUrl || '');

  const handleSummaryProviderChange = (nextProvider) => {
    setSummaryProvider(nextProvider);
    const first = SUMMARY_MODELS[nextProvider]?.[0]?.id || '';
    setSummaryModel(first);
  };

  const handleTranscribeProviderChange = (nextProvider) => {
    setTranscribeProvider(nextProvider);
    const first = TRANSCRIBE_MODELS[nextProvider]?.[0]?.id || '';
    setTranscribeModel(first);
  };

  const updateKey = (providerId, val) => {
    setKeys((prev) => ({ ...prev, [providerId]: val }));
  };

  // Show API key fields only for providers currently selected (deduplicated)
  const neededKeyProviders = Array.from(
    new Set([summaryProvider, transcribeProvider].filter((p) => p && p !== 'builtin')),
  );

  const summaryPresets = SUMMARY_MODELS[summaryProvider] || [];
  const summaryIsCustomModel =
    summaryProvider === 'custom' ||
    (summaryPresets.length > 0 && !summaryPresets.some((m) => m.id === summaryModel));

  const transcribePresets = TRANSCRIBE_MODELS[transcribeProvider] || [];
  const transcribeIsCustomModel =
    transcribeProvider === 'custom' ||
    (transcribePresets.length > 0 && !transcribePresets.some((m) => m.id === transcribeModel));

  const handleSave = (e) => {
    e.preventDefault();
    const trimmedKeys = {};
    for (const [k, v] of Object.entries(keys)) {
      trimmedKeys[k] = (v || '').trim();
    }
    onSave({
      summaryProvider,
      summaryModel: summaryModel.trim() || summaryPresets[0]?.id || '',
      transcribeProvider,
      transcribeModel: transcribeModel.trim() || transcribePresets[0]?.id || '',
      keys: trimmedKeys,
      customBaseUrl: customBaseUrl.trim(),
    });
    onClose();
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="ai-modal-title">
      <div className="modal-card" style={{ maxWidth: 560, maxHeight: '90vh', display: 'flex', flexDirection: 'column' }}>
        <div className="modal-header">
          <h2 id="ai-modal-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sparkles size={18} color="var(--accent)" /> 多模型 AI 引擎自由切換設定
          </h2>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label="關閉">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}>
          <div className="modal-body" style={{ overflowY: 'auto' }}>
            {/* Section 1: Summary Model */}
            <div style={{ padding: 12, borderRadius: 10, border: '1px solid var(--border)', background: 'var(--surface-elevated)', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--accent)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <Sparkles size={14} /> 一、會議重點整理模型（摘要・決議・待辦）
              </div>
              <div className="form-grid-2">
                <div className="field">
                  <label htmlFor="select-summary-provider">供應商</label>
                  <select
                    id="select-summary-provider"
                    className="select"
                    value={summaryProvider}
                    onChange={(e) => handleSummaryProviderChange(e.target.value)}
                  >
                    <option value="builtin">內建智慧規則（免費免 Key）</option>
                    <option value="gemini">Google Gemini</option>
                    <option value="openai">OpenAI</option>
                    <option value="claude">Anthropic Claude</option>
                    <option value="groq">Groq（Llama / GPT-OSS）</option>
                    <option value="custom">自訂 OpenAI 相容端點</option>
                  </select>
                </div>

                {summaryProvider !== 'builtin' && (
                  <div className="field">
                    <label htmlFor="select-summary-model">模型版本</label>
                    {summaryProvider !== 'custom' ? (
                      <select
                        id="select-summary-model"
                        className="select"
                        value={summaryIsCustomModel ? '__custom__' : summaryModel}
                        onChange={(e) => {
                          if (e.target.value === '__custom__') {
                            setSummaryModel('');
                          } else {
                            setSummaryModel(e.target.value);
                          }
                        }}
                      >
                        {summaryPresets.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                        <option value="__custom__">手動輸入其他模型名稱...</option>
                      </select>
                    ) : (
                      <input
                        id="select-summary-model"
                        className="input"
                        placeholder="例：anthropic/claude-3.5-sonnet"
                        value={summaryModel}
                        onChange={(e) => setSummaryModel(e.target.value)}
                      />
                    )}
                  </div>
                )}
              </div>

              {summaryProvider !== 'builtin' && summaryProvider !== 'custom' && summaryIsCustomModel && (
                <div className="field">
                  <label htmlFor="input-summary-custom-model">自訂模型 ID</label>
                  <input
                    id="input-summary-custom-model"
                    className="input"
                    placeholder="輸入完整模型 ID，例如 gemini-2.5-pro 或 gpt-4.1"
                    value={summaryModel}
                    onChange={(e) => setSummaryModel(e.target.value)}
                  />
                </div>
              )}
            </div>

            {/* Section 2: Audio Transcription Model */}
            <div style={{ padding: 12, borderRadius: 10, border: '1px solid var(--border)', background: 'var(--surface-elevated)', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--accent)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <FileAudio size={14} /> 二、錄音檔精準轉逐字稿模型（事後轉錄用）
              </div>
              <div className="form-grid-2">
                <div className="field">
                  <label htmlFor="select-stt-provider">語音轉錄供應商</label>
                  <select
                    id="select-stt-provider"
                    className="select"
                    value={transcribeProvider}
                    onChange={(e) => handleTranscribeProviderChange(e.target.value)}
                  >
                    <option value="gemini">Google Gemini（音檔直轉）</option>
                    <option value="openai">OpenAI Whisper / GPT-4o</option>
                    <option value="groq">Groq Whisper（超快免費額度）</option>
                    <option value="custom">自訂 Whisper 相容端點</option>
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="select-stt-model">轉錄模型</label>
                  {transcribeProvider !== 'custom' ? (
                    <select
                      id="select-stt-model"
                      className="select"
                      value={transcribeIsCustomModel ? '__custom__' : transcribeModel}
                      onChange={(e) => {
                        if (e.target.value === '__custom__') {
                          setTranscribeModel('');
                        } else {
                          setTranscribeModel(e.target.value);
                        }
                      }}
                    >
                      {transcribePresets.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                      <option value="__custom__">手動輸入其他模型...</option>
                    </select>
                  ) : (
                    <input
                      id="select-stt-model"
                      className="input"
                      placeholder="例：whisper-1"
                      value={transcribeModel}
                      onChange={(e) => setTranscribeModel(e.target.value)}
                    />
                  )}
                </div>
              </div>

              {transcribeProvider !== 'custom' && transcribeIsCustomModel && (
                <div className="field">
                  <label htmlFor="input-stt-custom-model">自訂轉錄模型 ID</label>
                  <input
                    id="input-stt-custom-model"
                    className="input"
                    placeholder="例如 whisper-large-v3-turbo"
                    value={transcribeModel}
                    onChange={(e) => setTranscribeModel(e.target.value)}
                  />
                </div>
              )}
            </div>

            {/* Section 3: Custom Base URL + Required API Keys */}
            {neededKeyProviders.includes('custom') && (
              <div className="field">
                <label htmlFor="input-custom-base-url">
                  <Globe size={14} /> 自訂端點 Base URL（OpenRouter / Ollama / vLLM）
                  {serverEnvKeys?.custom && <span className="badge badge-accent">伺服器已設定</span>}
                </label>
                <input
                  id="input-custom-base-url"
                  className="input"
                  placeholder="例：https://openrouter.ai/api/v1"
                  value={customBaseUrl}
                  onChange={(e) => setCustomBaseUrl(e.target.value)}
                />
              </div>
            )}

            {neededKeyProviders.map((prov) => (
              <div key={prov} className="field">
                <label htmlFor={`input-key-${prov}`}>
                  <KeyRound size={14} /> {PROVIDER_LABELS[prov]} API Key
                  {serverEnvKeys?.[prov] && (
                    <span className="badge badge-accent">伺服器環境變數已設定</span>
                  )}
                </label>
                <input
                  id={`input-key-${prov}`}
                  className="input"
                  type="password"
                  placeholder={
                    serverEnvKeys?.[prov]
                      ? '留空則自動使用伺服器預設金鑰'
                      : KEY_PLACEHOLDERS[prov] || '輸入 API Key'
                  }
                  value={keys[prov] || ''}
                  onChange={(e) => updateKey(prov, e.target.value)}
                />
              </div>
            ))}

            <p className="helper-note">
              可同時在 Render 後台設定多組環境變數（<code>GEMINI_API_KEY</code>、<code>OPENAI_API_KEY</code>、<code>ANTHROPIC_API_KEY</code>、<code>GROQ_API_KEY</code>），或於此處暫存至瀏覽器分頁，隨時自由混搭不同模型（例如：Groq Whisper 轉逐字稿＋Claude／Gemini Pro 寫會議摘要）。
            </p>
          </div>

          <div className="modal-footer">
            <button type="button" className="btn" onClick={onClose}>
              取消
            </button>
            <button id="btn-save-ai-config" type="submit" className="btn btn-primary">
              套用模型設定
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
