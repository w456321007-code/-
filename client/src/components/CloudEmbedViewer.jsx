import { useEffect, useMemo, useState } from 'react';
import {
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Globe,
  Presentation,
  RefreshCw,
} from 'lucide-react';

const EMBED_META = {
  'embed/google-doc': {
    label: 'Google 文件（Word 即時共編）',
    color: '#2563eb',
    bg: '#eff6ff',
    Icon: FileText,
    supportsMinimal: true,
    supportsPresent: false,
  },
  'embed/google-sheet': {
    label: 'Google 試算表（Excel 即時共編）',
    color: '#15803d',
    bg: '#f0fdf4',
    Icon: FileSpreadsheet,
    supportsMinimal: true,
    supportsPresent: false,
  },
  'embed/google-slide': {
    label: 'Google 簡報（PPT 即時共編）',
    color: '#b45309',
    bg: '#fffbeb',
    Icon: Presentation,
    supportsMinimal: true,
    supportsPresent: true,
  },
  'embed/google-drive': {
    label: 'Google 雲端檔案',
    color: '#0f5c5c',
    bg: '#e6f2f1',
    Icon: Globe,
    supportsMinimal: false,
    supportsPresent: false,
  },
  'embed/ms-office': {
    label: 'Microsoft 365 線上共編',
    color: '#0369a1',
    bg: '#f0f9ff',
    Icon: Globe,
    supportsMinimal: false,
    supportsPresent: false,
  },
};

export default function CloudEmbedViewer({ doc }) {
  const [viewMode, setViewMode] = useState('edit'); // 'edit' | 'minimal' | 'present'
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    setViewMode('edit');
    setReloadNonce(0);
  }, [doc.id]);

  const meta = EMBED_META[doc.mime_type] || EMBED_META['embed/google-drive'];
  const Icon = meta.Icon;
  const baseUrl = doc.embed_url || '';

  const iframeSrc = useMemo(() => {
    if (!baseUrl) return '';
    try {
      const u = new URL(baseUrl);
      if (meta.supportsPresent && viewMode === 'present') {
        u.pathname = u.pathname.replace(/\/edit$/, '/present');
        u.searchParams.delete('rm');
      } else if (meta.supportsMinimal && viewMode === 'minimal') {
        u.searchParams.set('rm', 'minimal');
      } else {
        u.searchParams.delete('rm');
      }
      if (reloadNonce > 0) {
        u.searchParams.set('_r', String(reloadNonce));
      }
      return u.toString();
    } catch {
      return baseUrl;
    }
  }, [baseUrl, meta.supportsMinimal, meta.supportsPresent, viewMode, reloadNonce]);

  return (
    <div className="cloud-embed-shell">
      <div className="cloud-embed-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span
            className="badge"
            style={{
              background: meta.bg,
              color: meta.color,
              borderColor: `${meta.color}33`,
              fontWeight: 700,
            }}
          >
            <Icon size={13} /> {meta.label}
          </span>
          <strong style={{ fontSize: 13.5, color: 'var(--ink-primary)' }}>
            {doc.original_name}
          </strong>
        </div>

        <div className="toolbar-group">
          {meta.supportsMinimal && (
            <div className="segmented">
              <button
                type="button"
                className={viewMode === 'edit' ? 'active' : ''}
                onClick={() => setViewMode('edit')}
                title="顯示完整工具列進行多人即時編輯"
              >
                完整編輯
              </button>
              <button
                type="button"
                className={viewMode === 'minimal' ? 'active' : ''}
                onClick={() => setViewMode('minimal')}
                title="隱藏頂部選單，獲得更大的文件編輯空間"
              >
                精簡模式
              </button>
              {meta.supportsPresent && (
                <button
                  type="button"
                  className={viewMode === 'present' ? 'active' : ''}
                  onClick={() => setViewMode('present')}
                  title="切換為簡報放映模式"
                >
                  簡報放映
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setReloadNonce((n) => n + 1)}
            title="重新載入嵌入式共編畫面"
          >
            <RefreshCw size={13} /> 重載
          </button>

          <a
            className="btn btn-sm btn-soft"
            style={{ textDecoration: 'none' }}
            href={baseUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="在新瀏覽器分頁開啟原檔（若無法登入或無法編輯時可使用）"
          >
            <ExternalLink size={13} /> 新分頁開啟
          </a>
        </div>
      </div>

      <iframe
        key={`${doc.id}-${viewMode}-${reloadNonce}`}
        className="cloud-embed-iframe"
        src={iframeSrc}
        title={doc.original_name}
        allow="clipboard-read; clipboard-write; fullscreen"
        allowFullScreen
      />

      <div className="cloud-embed-statusbar">
        <span>
          多人即時共編提示：檔案擁有者請於 Google 雲端硬碟點右上角「共用」→ 設為「知道連結的使用者 → 編輯者」，所有人即可直接在此畫面同步修改並自動存檔。若 Safari 無法編輯，請點右上角「新分頁開啟」。
        </span>
      </div>
    </div>
  );
}
