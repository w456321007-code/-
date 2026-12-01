import { useState } from 'react';
import { KeyRound, Sparkles, X } from 'lucide-react';

export default function AiSettingsModal({ config, serverEnvKeys, onSave, onClose }) {
  const [provider, setProvider] = useState(config.provider || 'builtin');
  const [geminiKey, setGeminiKey] = useState(config.geminiKey || '');
  const [openaiKey, setOpenaiKey] = useState(config.openaiKey || '');

  const handleSave = (e) => {
    e.preventDefault();
    onSave({
      provider,
      geminiKey: geminiKey.trim(),
      openaiKey: openaiKey.trim(),
    });
    onClose();
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="ai-modal-title">
      <div className="modal-card">
        <div className="modal-header">
          <h2 id="ai-modal-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sparkles size={18} color="var(--accent)" /> 逐字稿整理與 AI 引擎設定
          </h2>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label="關閉">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSave}>
          <div className="modal-body">
            <div className="field">
              <label htmlFor="select-ai-provider">整理與轉錄引擎</label>
              <select
                id="select-ai-provider"
                className="select"
                value={provider}
                onChange={(e) => setProvider(e.target.value)}
              >
                <option value="builtin">內建智慧規則整理（免費、免 API Key 立即可用）</option>
                <option value="gemini">Google Gemini 2.5 Flash（支援錄音檔直轉逐字稿＋AI 摘要）</option>
                <option value="openai">OpenAI Whisper + GPT-4o-mini（支援錄音檔轉錄＋AI 摘要）</option>
              </select>
            </div>

            {provider === 'gemini' && (
              <div className="field">
                <label htmlFor="input-gemini-key">
                  <KeyRound size={14} /> Gemini API Key
                  {serverEnvKeys?.gemini && <span className="badge badge-accent">伺服器已設定預設金鑰</span>}
                </label>
                <input
                  id="input-gemini-key"
                  className="input"
                  type="password"
                  placeholder={serverEnvKeys?.gemini ? '留空則使用伺服器預設金鑰' : 'AIza...'}
                  value={geminiKey}
                  onChange={(e) => setGeminiKey(e.target.value)}
                />
              </div>
            )}

            {provider === 'openai' && (
              <div className="field">
                <label htmlFor="input-openai-key">
                  <KeyRound size={14} /> OpenAI API Key
                  {serverEnvKeys?.openai && <span className="badge badge-accent">伺服器已設定預設金鑰</span>}
                </label>
                <input
                  id="input-openai-key"
                  className="input"
                  type="password"
                  placeholder={serverEnvKeys?.openai ? '留空則使用伺服器預設金鑰' : 'sk-...'}
                  value={openaiKey}
                  onChange={(e) => setOpenaiKey(e.target.value)}
                />
              </div>
            )}

            <p className="helper-note">
              即時語音逐字稿直接使用瀏覽器內建 Web Speech API，不需任何 API Key。若您需要「錄音檔事後精準轉錄」或「進階語意摘要」，可在此切換為 Gemini 或 OpenAI。前端填入的金鑰僅保存在您的瀏覽器分頁記憶中，不會寫入資料庫。
            </p>
          </div>

          <div className="modal-footer">
            <button type="button" className="btn" onClick={onClose}>
              取消
            </button>
            <button id="btn-save-ai-config" type="submit" className="btn btn-primary">
              套用設定
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
