import { useEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  ChevronLeft,
  ChevronRight,
  Eraser,
  Eye,
  FilePlus2,
  FileText,
  Highlighter,
  Link2,
  Link2Off,
  Lock,
  MapPin,
  Maximize2,
  Minimize2,
  MousePointer2,
  NotebookPen,
  Pen,
  RotateCcw,
  RotateCw,
  Sparkles,
  Trash2,
  Undo2,
  Unlock,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { documentFileUrl, uploadDocumentFile } from '../utils/api.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const STROKE_COLORS = ['#0F5C5C', '#C43734', '#D97706', '#1D4ED8', '#1A2022'];

function buildSampleBriefSvg(roomTitle) {
  const safeTitle = (roomTitle || '跨單位專案討論會議').replace(/[<>&"]/g, '');
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1120" height="720" viewBox="0 0 1120 720">
  <rect width="1120" height="720" fill="#FCFBF8"/>
  <rect x="0" y="0" width="1120" height="10" fill="#0F5C5C"/>
  <text x="64" y="88" font-family="Noto Sans TC, sans-serif" font-size="18" font-weight="600" fill="#0F5C5C">會議審查文件 · 示範簡報頁</text>
  <text x="64" y="138" font-family="Noto Sans TC, sans-serif" font-size="34" font-weight="700" fill="#1A2022">${safeTitle}</text>
  <line x1="64" y1="168" x2="1056" y2="168" stroke="#E2DDD4" stroke-width="2"/>

  <rect x="64" y="202" width="470" height="215" rx="12" fill="#FFFFFF" stroke="#E2DDD4" stroke-width="1.5"/>
  <text x="90" y="244" font-family="Noto Sans TC, sans-serif" font-size="20" font-weight="700" fill="#0F5C5C">1. 本次討論重點議程</text>
  <text x="90" y="284" font-family="Noto Sans TC, sans-serif" font-size="16" fill="#334155">• 確認各單位提交之需求規格與時程節點</text>
  <text x="90" y="320" font-family="Noto Sans TC, sans-serif" font-size="16" fill="#334155">• 檢視介面流程圖與權限控管（密碼與單位識別）</text>
  <text x="90" y="356" font-family="Noto Sans TC, sans-serif" font-size="16" fill="#334155">• 討論會議錄音、逐字稿校對與待辦追蹤流程</text>
  <text x="90" y="392" font-family="Noto Sans TC, sans-serif" font-size="15" fill="#768084">（提示：可使用上方畫筆、螢光筆或釘選評論在此直接標註）</text>

  <rect x="566" y="202" width="490" height="215" rx="12" fill="#FFFFFF" stroke="#E2DDD4" stroke-width="1.5"/>
  <text x="592" y="244" font-family="Noto Sans TC, sans-serif" font-size="20" font-weight="700" fill="#B45309">2. 專案執行時程草案</text>
  <rect x="592" y="270" width="438" height="36" rx="6" fill="#E6F2F1"/>
  <text x="608" y="294" font-family="Noto Sans TC, sans-serif" font-size="15" font-weight="600" fill="#0F5C5C">W1 - W2　需求定案與跨單位文件審查</text>
  <rect x="592" y="318" width="438" height="36" rx="6" fill="#FEF3C7"/>
  <text x="608" y="342" font-family="Noto Sans TC, sans-serif" font-size="15" font-weight="600" fill="#92400E">W3 - W4　系統開發、整合測試與壓力驗證</text>
  <rect x="592" y="366" width="438" height="36" rx="6" fill="#F1F5F9"/>
  <text x="608" y="390" font-family="Noto Sans TC, sans-serif" font-size="15" font-weight="600" fill="#334155">W5　　　 正式上線與教育訓練</text>

  <rect x="64" y="446" width="992" height="205" rx="12" fill="#FFFFFF" stroke="#E2DDD4" stroke-width="1.5"/>
  <text x="90" y="488" font-family="Noto Sans TC, sans-serif" font-size="20" font-weight="700" fill="#1A2022">3. 跨單位待確認決議區</text>
  <line x1="90" y1="510" x2="1030" y2="510" stroke="#EFECE6" stroke-width="1.5"/>
  <text x="90" y="546" font-family="Noto Sans TC, sans-serif" font-size="16" fill="#334155">□ 確認各單位聯絡窗口與最終文件核簽人</text>
  <text x="90" y="582" font-family="Noto Sans TC, sans-serif" font-size="16" fill="#334155">□ 確認會議紀錄匯出格式（Markdown / 逐字稿保存期限）</text>
  <text x="90" y="618" font-family="Noto Sans TC, sans-serif" font-size="16" fill="#334155">□ 確認下一次檢核會議時間與負責單位</text>
</svg>`;
}

function SimpleMarkdownPreview({ content }) {
  const lines = (content || '').split('\n');
  const blocks = [];
  let listItems = [];

  const flushList = (keyBase) => {
    if (listItems.length > 0) {
      blocks.push(
        <ul key={`ul-${keyBase}`}>
          {listItems.map((item, idx) => (
            <li key={idx}>{item}</li>
          ))}
        </ul>,
      );
      listItems = [];
    }
  };

  lines.forEach((raw, idx) => {
    const line = raw.trimEnd();
    if (line.startsWith('- ') || line.startsWith('* ')) {
      listItems.push(line.slice(2));
      return;
    }
    flushList(idx);
    if (!line.trim()) return;
    if (line.startsWith('### ')) {
      blocks.push(<h3 key={idx}>{line.slice(4)}</h3>);
    } else if (line.startsWith('## ')) {
      blocks.push(<h2 key={idx}>{line.slice(3)}</h2>);
    } else if (line.startsWith('# ')) {
      blocks.push(<h1 key={idx}>{line.slice(2)}</h1>);
    } else {
      blocks.push(<p key={idx}>{line}</p>);
    }
  });
  flushList('end');

  return <div className="notes-preview">{blocks}</div>;
}

function RotatedImageView({ src, alt, zoom, rotation }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    if (!rotation || rotation === 0) return;
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const baseWidth = Math.round((880 * zoom) / 100);
      const scale = baseWidth / (img.naturalWidth || 880);
      const drawW = Math.max(1, Math.round((img.naturalWidth || 880) * scale));
      const drawH = Math.max(1, Math.round((img.naturalHeight || 600) * scale));
      const swapped = rotation === 90 || rotation === 270;
      const cssW = swapped ? drawH : drawW;
      const cssH = swapped ? drawW : drawH;
      const dpr = window.devicePixelRatio || 1;

      canvas.width = Math.floor(cssW * dpr);
      canvas.height = Math.floor(cssH * dpr);
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;

      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);
      ctx.translate(cssW / 2, cssH / 2);
      ctx.rotate((rotation * Math.PI) / 180);
      ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
    };
    img.src = src;
    return () => {
      cancelled = true;
    };
  }, [src, zoom, rotation]);

  if (!rotation || rotation === 0) {
    return (
      <img
        src={src}
        alt={alt}
        draggable={false}
        style={{
          width: `${Math.round((880 * zoom) / 100)}px`,
          maxWidth: 'none',
        }}
      />
    );
  }

  return <canvas ref={canvasRef} className="pdf-render-canvas" />;
}

export default function DocumentStage({
  room,
  me,
  token,
  socket,
  documents,
  activeDocumentId,
  syncedPage,
  onSyncedPageChange,
  hostSyncOnly,
  rotations,
  onRotationsChange,
  annotations,
  remoteCursors,
  notes,
  notesMeta,
  onNotesChange,
  latestSummary,
  onToast,
}) {
  const [stageMode, setStageMode] = useState('document'); // 'document' | 'notes'
  const [notesPreview, setNotesPreview] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    if (!isFullscreen) return;
    const onEsc = (e) => {
      if (e.key === 'Escape') setIsFullscreen(false);
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [isFullscreen]);

  // Document viewer state
  const [followSync, setFollowSync] = useState(true);
  const [localPage, setLocalPage] = useState(syncedPage || 1);
  const [localRotations, setLocalRotations] = useState({});
  const [numPages, setNumPages] = useState(1);
  const [zoom, setZoom] = useState(100);
  const [uploading, setUploading] = useState(false);
  const [pdfLoading, setPdfLoading] = useState(false);

  // Annotation state
  const [tool, setTool] = useState('pointer'); // 'pointer' | 'pen' | 'highlight' | 'pin'
  const [color, setColor] = useState(STROKE_COLORS[0]);
  const [draftPoints, setDraftPoints] = useState(null);
  const [pendingPin, setPendingPin] = useState(null); // { x, y }
  const [pinText, setPinText] = useState('');

  const fileInputRef = useRef(null);
  const pdfDocRef = useRef(null);
  const pdfCanvasRef = useRef(null);
  const frameRef = useRef(null);
  const lastCursorEmitRef = useRef(0);

  const activeDoc = useMemo(
    () => documents.find((d) => d.id === activeDocumentId) || documents[0] || null,
    [documents, activeDocumentId],
  );

  const isHost = me?.role === 'host';
  const canBroadcastSync = !hostSyncOnly || isHost;
  const isPdf = activeDoc?.mime_type === 'application/pdf';
  const displayedPage = followSync ? syncedPage : localPage;
  const pageKey = activeDoc ? `${activeDoc.id}:${displayedPage}` : '';
  const currentRotation = pageKey
    ? Number(
        (followSync ? rotations?.[pageKey] : localRotations[pageKey] ?? rotations?.[pageKey]) || 0,
      )
    : 0;

  useEffect(() => {
    if (followSync) {
      setLocalPage(syncedPage || 1);
    }
  }, [syncedPage, followSync]);

  // Load PDF document when activeDoc changes
  useEffect(() => {
    let cancelled = false;
    let loadingTask = null;
    const abortCtrl = new AbortController();

    if (!activeDoc || !isPdf) {
      pdfDocRef.current = null;
      setNumPages(1);
      setPdfLoading(false);
      return;
    }

    setPdfLoading(true);
    const url = documentFileUrl(activeDoc.id, token);

    fetch(url, { signal: abortCtrl.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then((buf) => {
        if (cancelled) return null;
        loadingTask = pdfjsLib.getDocument({
          data: new Uint8Array(buf),
          cMapUrl: '/pdfjs/cmaps/',
          cMapPacked: true,
          standardFontDataUrl: '/pdfjs/standard_fonts/',
        });
        return loadingTask.promise;
      })
      .then((pdf) => {
        if (cancelled || !pdf) return;
        pdfDocRef.current = pdf;
        setNumPages(pdf.numPages || 1);
        setPdfLoading(false);
      })
      .catch((err) => {
        if (cancelled || err?.name === 'AbortError') return;
        pdfDocRef.current = null;
        setPdfLoading(false);
        onToast?.(`PDF 載入失敗：${err.message}`, 'error');
      });

    return () => {
      cancelled = true;
      abortCtrl.abort();
      loadingTask?.destroy?.().catch?.(() => {});
    };
  }, [activeDoc, isPdf, token, onToast]);

  // Render active PDF page onto canvas
  useEffect(() => {
    let renderTask = null;
    let cancelled = false;
    const pdf = pdfDocRef.current;
    const canvas = pdfCanvasRef.current;
    if (!isPdf || !pdf || !canvas || pdfLoading) return;

    const safePage = Math.min(Math.max(1, displayedPage), pdf.numPages);
    pdf
      .getPage(safePage)
      .then((page) => {
        if (cancelled) return null;
        const scale = (1.35 * zoom) / 100;
        const totalRotation = (((page.rotate || 0) + currentRotation) % 360 + 360) % 360;
        const viewport = page.getViewport({ scale, rotation: totalRotation });
        const dpr = window.devicePixelRatio || 1;
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const ctx = canvas.getContext('2d');
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        renderTask = page.render({
          canvasContext: ctx,
          canvas,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null,
        });
        return renderTask.promise;
      })
      .catch((err) => {
        if (!cancelled && err?.name !== 'RenderingCancelledException') {
          onToast?.(`PDF 頁面渲染失敗：${err.message}`, 'error');
        }
      });

    return () => {
      cancelled = true;
      renderTask?.cancel?.();
    };
  }, [isPdf, displayedPage, zoom, currentRotation, pdfLoading, activeDoc?.id, onToast]);

  const pageAnnotations = useMemo(() => {
    if (!activeDoc) return [];
    return annotations.filter(
      (a) => a.documentId === activeDoc.id && Number(a.page) === Number(displayedPage),
    );
  }, [annotations, activeDoc, displayedPage]);

  const visibleCursors = useMemo(() => {
    if (!activeDoc) return [];
    return Object.values(remoteCursors).filter(
      (c) =>
        c.active &&
        c.documentId === activeDoc.id &&
        Number(c.page) === Number(displayedPage),
    );
  }, [remoteCursors, activeDoc, displayedPage]);

  const handleUploadFile = async (file) => {
    if (!file) return;
    setUploading(true);
    try {
      await uploadDocumentFile(room.code, token, file);
      setStageMode('document');
      onToast?.(`已上傳並同步文件「${file.name}」`, 'success');
    } catch (err) {
      onToast?.(err.message || '檔案上傳失敗', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleLoadSampleBrief = async () => {
    const svg = buildSampleBriefSvg(room.title);
    const blob = new Blob([svg], { type: 'image/svg+xml' });
    const file = new File([blob], `${room.title}-示範簡報.svg`, {
      type: 'image/svg+xml',
    });
    await handleUploadFile(file);
  };

  const goToPage = (nextPage) => {
    const clamped = Math.min(Math.max(1, nextPage), numPages);
    setLocalPage(clamped);
    if (followSync && canBroadcastSync) {
      onSyncedPageChange?.(clamped);
      socket?.emit('document:page', { page: clamped });
    } else if (followSync && !canBroadcastSync) {
      // Non-host flipping page while host locked sync automatically switches to local browse
      setFollowSync(false);
    }
  };

  const rotatePage = (deltaDeg) => {
    if (!activeDoc || !pageKey) return;
    const nextAngle = ((currentRotation + deltaDeg) % 360 + 360) % 360;
    setLocalRotations((prev) => ({ ...prev, [pageKey]: nextAngle }));
    if (followSync && canBroadcastSync) {
      onRotationsChange?.((prev) => ({ ...(prev || {}), [pageKey]: nextAngle }));
      socket?.emit('document:rotate', {
        documentId: activeDoc.id,
        page: displayedPage,
        rotation: nextAngle,
      });
    } else if (followSync && !canBroadcastSync) {
      setFollowSync(false);
    }
  };

  useEffect(() => {
    if (stageMode !== 'document' || !isPdf || numPages <= 1) return;
    const onKeyDown = (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        goToPage(displayedPage + 1);
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        goToPage(displayedPage - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const selectDocument = (docId) => {
    if (!canBroadcastSync) {
      onToast?.('目前為「僅主持人控頁」模式，僅主持人可切換全員同步的文件。');
      return;
    }
    setLocalPage(1);
    onSyncedPageChange?.(1);
    socket?.emit('document:select', { documentId: docId, page: 1 });
  };

  const getNormalizedPoint = (e) => {
    const rect = frameRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return null;
    const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    return { x: Number(x.toFixed(4)), y: Number(y.toFixed(4)) };
  };

  const handlePointerDown = (e) => {
    if (!activeDoc) return;
    const pt = getNormalizedPoint(e);
    if (!pt) return;

    if (tool === 'pin') {
      setPendingPin(pt);
      setPinText('');
      return;
    }

    if (tool === 'pen' || tool === 'highlight') {
      e.currentTarget.setPointerCapture?.(e.pointerId);
      setDraftPoints([pt]);
    }
  };

  const handlePointerMove = (e) => {
    if (!activeDoc) return;
    const pt = getNormalizedPoint(e);
    if (!pt) return;

    // Throttle remote cursor broadcast
    const now = Date.now();
    if (now - lastCursorEmitRef.current > 45) {
      lastCursorEmitRef.current = now;
      socket?.emit('cursor:move', {
        documentId: activeDoc.id,
        page: displayedPage,
        x: pt.x,
        y: pt.y,
        active: true,
      });
    }

    if (draftPoints) {
      setDraftPoints((prev) => {
        if (!prev) return null;
        const last = prev[prev.length - 1];
        const dist = Math.hypot(pt.x - last.x, pt.y - last.y);
        if (dist < 0.003) return prev;
        return [...prev, pt];
      });
    }
  };

  const handlePointerUp = () => {
    if (!activeDoc || !draftPoints) return;
    if (draftPoints.length >= 2) {
      socket?.emit('annotation:add', {
        documentId: activeDoc.id,
        page: displayedPage,
        type: tool === 'highlight' ? 'highlight' : 'stroke',
        data: {
          points: draftPoints,
          color,
          width: tool === 'highlight' ? 18 : 3,
        },
      });
    }
    setDraftPoints(null);
  };

  const handlePointerLeave = () => {
    if (activeDoc) {
      socket?.emit('cursor:move', {
        documentId: activeDoc.id,
        page: displayedPage,
        active: false,
      });
    }
  };

  const submitPin = (e) => {
    e.preventDefault();
    if (!pendingPin || !pinText.trim() || !activeDoc) return;
    socket?.emit('annotation:add', {
      documentId: activeDoc.id,
      page: displayedPage,
      type: 'pin',
      data: {
        x: pendingPin.x,
        y: pendingPin.y,
        text: pinText.trim(),
      },
    });
    setPendingPin(null);
    setPinText('');
  };

  const handleUndoMine = () => {
    const mine = [...pageAnnotations]
      .reverse()
      .find(
        (a) => a.authorDepartment === me.department && a.authorName === me.name,
      );
    if (!mine) {
      onToast?.('本頁沒有您可以復原的標註。');
      return;
    }
    socket?.emit('annotation:delete', { annotationId: mine.id });
  };

  const handleClearPage = () => {
    if (!activeDoc || pageAnnotations.length === 0) return;
    if (!window.confirm('確定要清除目前這一頁的所有標註與評論釘點嗎？')) return;
    socket?.emit('annotation:clear', {
      documentId: activeDoc.id,
      page: displayedPage,
    });
  };

  const insertSummaryToNotes = () => {
    if (!latestSummary?.content?.markdown) {
      onToast?.('請先於右側「重點整理」產出會議摘要後再匯入。');
      return;
    }
    const next = `${notes.trim()}\n\n---\n\n${latestSummary.content.markdown}`;
    onNotesChange(next);
    onToast?.('已將會議重點整理匯入共筆文件。', 'success');
  };

  return (
    <div className={`doc-stage-root ${isFullscreen ? 'fullscreen' : ''}`}>
      <div className="stage-toolbar">
        <div className="toolbar-group">
          <div className="segmented" role="tablist">
            <button
              id="btn-mode-doc"
              type="button"
              role="tab"
              aria-selected={stageMode === 'document'}
              className={stageMode === 'document' ? 'active' : ''}
              onClick={() => setStageMode('document')}
            >
              <FileText size={14} /> 同步文件檢視
            </button>
            <button
              id="btn-mode-notes"
              type="button"
              role="tab"
              aria-selected={stageMode === 'notes'}
              className={stageMode === 'notes' ? 'active' : ''}
              onClick={() => setStageMode('notes')}
            >
              <NotebookPen size={14} /> 共筆討論文件
            </button>
          </div>
        </div>

        {stageMode === 'document' ? (
          <div className="toolbar-group">
            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf,image/*"
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleUploadFile(file);
                e.target.value = '';
              }}
            />
            <button
              id="btn-upload-doc"
              type="button"
              className="btn btn-sm btn-soft"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={14} /> {uploading ? '上傳中...' : '上傳 PDF／圖片'}
            </button>

            {activeDoc && (
              <>
                <div className="segmented">
                  <button
                    type="button"
                    className={tool === 'pointer' ? 'active' : ''}
                    onClick={() => setTool('pointer')}
                    title="雷射游標同步"
                  >
                    <MousePointer2 size={14} /> 指標
                  </button>
                  <button
                    type="button"
                    className={tool === 'pen' ? 'active' : ''}
                    onClick={() => setTool('pen')}
                    title="畫筆標註"
                  >
                    <Pen size={14} /> 畫筆
                  </button>
                  <button
                    type="button"
                    className={tool === 'highlight' ? 'active' : ''}
                    onClick={() => setTool('highlight')}
                    title="螢光筆重點"
                  >
                    <Highlighter size={14} /> 螢光筆
                  </button>
                  <button
                    type="button"
                    className={tool === 'pin' ? 'active' : ''}
                    onClick={() => setTool('pin')}
                    title="點擊文件釘選討論評論"
                  >
                    <MapPin size={14} /> 釘選評論
                  </button>
                </div>

                {(tool === 'pen' || tool === 'highlight') && (
                  <div className="toolbar-group" style={{ gap: 4 }}>
                    {STROKE_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        className={`color-swatch ${color === c ? 'active' : ''}`}
                        style={{ background: c }}
                        onClick={() => setColor(c)}
                        aria-label={`選擇顏色 ${c}`}
                      />
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  className="btn btn-sm btn-icon"
                  onClick={handleUndoMine}
                  title="復原我的上一筆標註"
                >
                  <Undo2 size={14} />
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-icon"
                  onClick={handleClearPage}
                  title="清除本頁標註"
                >
                  <Eraser size={14} />
                </button>
              </>
            )}

            <button
              id="btn-toggle-fullscreen"
              type="button"
              className={`btn btn-sm ${isFullscreen ? 'btn-primary' : ''}`}
              onClick={() => setIsFullscreen((v) => !v)}
              title={isFullscreen ? '退出全螢幕（或按 Esc）' : '全螢幕檢視與繪畫標註文件'}
            >
              {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              {isFullscreen ? '退出全螢幕' : '全螢幕編輯'}
            </button>
          </div>
        ) : (
          <div className="toolbar-group">
            <button
              type="button"
              className="btn btn-sm"
              onClick={insertSummaryToNotes}
            >
              <Sparkles size={14} /> 匯入 AI 重點整理
            </button>
            <button
              type="button"
              className={`btn btn-sm ${notesPreview ? 'btn-soft' : ''}`}
              onClick={() => setNotesPreview((v) => !v)}
            >
              <Eye size={14} /> {notesPreview ? '回到編輯模式' : 'Markdown 預覽'}
            </button>
            <button
              type="button"
              className={`btn btn-sm ${isFullscreen ? 'btn-primary' : ''}`}
              onClick={() => setIsFullscreen((v) => !v)}
              title={isFullscreen ? '退出全螢幕（或按 Esc）' : '全螢幕編輯共筆'}
            >
              {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              {isFullscreen ? '退出全螢幕' : '全螢幕'}
            </button>
          </div>
        )}
      </div>

      {stageMode === 'document' && activeDoc && (
        <div className="doc-subbar">
          <div className="doc-pills">
            {documents.map((doc) => (
              <button
                key={doc.id}
                type="button"
                className={`doc-pill ${doc.id === activeDoc.id ? 'active' : ''}`}
                onClick={() => selectDocument(doc.id)}
                title={`${doc.original_name}（由 [${doc.uploaded_by_department}] ${doc.uploaded_by_name} 上傳）`}
              >
                <FileText size={13} style={{ flexShrink: 0 }} />
                <span>{doc.original_name}</span>
              </button>
            ))}
          </div>

          <div className="toolbar-group">
            {isPdf && (
              <>
                <button
                  type="button"
                  className="btn btn-sm btn-icon"
                  disabled={displayedPage <= 1}
                  onClick={() => goToPage(displayedPage - 1)}
                  aria-label="上一頁"
                >
                  <ChevronLeft size={15} />
                </button>
                <span style={{ fontSize: 12.5, fontFamily: 'var(--font-mono)', minWidth: 56, textAlign: 'center' }}>
                  {displayedPage} / {numPages}
                </span>
                <button
                  type="button"
                  className="btn btn-sm btn-icon"
                  disabled={displayedPage >= numPages}
                  onClick={() => goToPage(displayedPage + 1)}
                  aria-label="下一頁"
                >
                  <ChevronRight size={15} />
                </button>
              </>
            )}

            <button
              type="button"
              className={`btn btn-sm ${followSync ? 'btn-soft' : ''}`}
              onClick={() => {
                setFollowSync((prev) => {
                  const next = !prev;
                  if (next) setLocalPage(syncedPage || 1);
                  return next;
                });
              }}
              title={
                hostSyncOnly && !isHost
                  ? '開啟時跟隨主持人頁碼；關閉可先自行瀏覽其他頁'
                  : '開啟時全員同步翻頁與旋轉；關閉可先自行瀏覽其他頁'
              }
            >
              {followSync ? <Link2 size={14} /> : <Link2Off size={14} />}
              {followSync
                ? hostSyncOnly && !isHost
                  ? '跟隨主持人中'
                  : '全員同步中'
                : `獨立瀏覽（同步第 ${syncedPage} 頁）`}
            </button>

            {isHost ? (
              <button
                id="btn-toggle-host-sync-lock"
                type="button"
                className={`btn btn-sm ${hostSyncOnly ? 'btn-primary' : ''}`}
                onClick={() =>
                  socket?.emit('room:host-sync-only', { hostSyncOnly: !hostSyncOnly })
                }
                title="鎖定後僅主持人可帶領全員翻頁與旋轉，其他成員仍可自行獨立瀏覽"
              >
                {hostSyncOnly ? <Lock size={13} /> : <Unlock size={13} />}
                {hostSyncOnly ? '僅主持人控頁' : '全員皆可控頁'}
              </button>
            ) : (
              hostSyncOnly && (
                <span className="badge badge-amber" title="主持人已鎖定同步控頁權限">
                  <Lock size={11} /> 主持人主控
                </span>
              )
            )}

            <button
              id="btn-rotate-left"
              type="button"
              className="btn btn-sm btn-icon"
              onClick={() => rotatePage(-90)}
              title="向左旋轉 90°"
              aria-label="向左旋轉 90 度"
            >
              <RotateCcw size={14} />
            </button>
            <button
              id="btn-rotate-right"
              type="button"
              className="btn btn-sm btn-icon"
              onClick={() => rotatePage(90)}
              title="向右旋轉 90°"
              aria-label="向右旋轉 90 度"
            >
              <RotateCw size={14} />
            </button>
            {currentRotation !== 0 && (
              <span style={{ fontSize: 11.5, fontFamily: 'var(--font-mono)', color: 'var(--accent)', fontWeight: 600 }}>
                {currentRotation}°
              </span>
            )}

            <button
              type="button"
              className="btn btn-sm btn-icon"
              onClick={() => setZoom((z) => Math.max(70, z - 15))}
              aria-label="縮小"
            >
              <ZoomOut size={14} />
            </button>
            <span style={{ fontSize: 12, fontFamily: 'var(--font-mono)', minWidth: 38, textAlign: 'center' }}>
              {zoom}%
            </span>
            <button
              type="button"
              className="btn btn-sm btn-icon"
              onClick={() => setZoom((z) => Math.min(175, z + 15))}
              aria-label="放大"
            >
              <ZoomIn size={14} />
            </button>
          </div>
        </div>
      )}

      <div className="stage-viewport">
        {stageMode === 'notes' ? (
          <div className="notes-workspace">
            <div className="notes-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <NotebookPen size={16} color="var(--accent)" />
                <strong style={{ fontSize: 14 }}>會議即時共筆文件</strong>
                <span className="badge badge-accent">多人即時同步</span>
              </div>
              <div className="notes-meta">
                {notesMeta?.updatedBy
                  ? `最後更新：${notesMeta.updatedBy}`
                  : '輸入內容將自動同步至房內所有成員'}
              </div>
            </div>
            {notesPreview ? (
              <SimpleMarkdownPreview content={notes} />
            ) : (
              <textarea
                id="textarea-shared-notes"
                className="notes-editor"
                value={notes}
                onChange={(e) => onNotesChange(e.target.value)}
                placeholder="在此輸入會議議程、討論筆記或決議事項（支援 Markdown 標題與條列）..."
              />
            )}
          </div>
        ) : !activeDoc ? (
          <div className="empty-doc-state">
            <div className="empty-doc-icon">
              <FilePlus2 size={26} />
            </div>
            <h2>上傳文件，開始同步討論</h2>
            <p>
              支援上傳 PDF 簡報、合約文件或圖片檔。上傳後房間內所有成員都會立即看到同一份畫面，並可同步翻頁、旋轉方向、畫重點標註、釘選評論與顯示即時雷射游標。
            </p>
            <div className="empty-doc-actions">
              <button
                type="button"
                className="btn btn-primary"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={15} /> 上傳 PDF 或圖片
              </button>
              <button
                id="btn-load-sample-doc"
                type="button"
                className="btn"
                disabled={uploading}
                onClick={handleLoadSampleBrief}
              >
                <FileText size={15} /> 載入示範簡報（快速測試）
              </button>
            </div>
          </div>
        ) : (
          <div
            ref={frameRef}
            className="doc-canvas-frame"
            style={{
              cursor:
                tool === 'pen' || tool === 'highlight'
                  ? 'crosshair'
                  : tool === 'pin'
                    ? 'cell'
                    : 'default',
            }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={handlePointerLeave}
          >
            {isPdf ? (
              <>
                {pdfLoading && (
                  <div style={{ padding: 48, fontSize: 14, color: 'var(--ink-secondary)' }}>
                    正在解析並渲染 PDF 頁面...
                  </div>
                )}
                <canvas ref={pdfCanvasRef} className="pdf-render-canvas" />
              </>
            ) : (
              <RotatedImageView
                src={documentFileUrl(activeDoc.id, token)}
                alt={activeDoc.original_name}
                zoom={zoom}
                rotation={currentRotation}
              />
            )}

            {/* Vector Annotation Overlay */}
            <svg
              className="annotation-svg"
              viewBox="0 0 1000 1000"
              preserveAspectRatio="none"
            >
              {pageAnnotations
                .filter((a) => a.type === 'stroke' || a.type === 'highlight')
                .map((a) => {
                  const pts = (a.data?.points || [])
                    .map((p) => `${(p.x * 1000).toFixed(1)},${(p.y * 1000).toFixed(1)}`)
                    .join(' ');
                  return (
                    <polyline
                      key={a.id}
                      points={pts}
                      fill="none"
                      stroke={a.data?.color || '#0F5C5C'}
                      strokeWidth={a.type === 'highlight' ? 18 : 3.2}
                      strokeOpacity={a.type === 'highlight' ? 0.34 : 0.92}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      vectorEffect="non-scaling-stroke"
                    />
                  );
                })}

              {draftPoints && draftPoints.length >= 2 && (
                <polyline
                  points={draftPoints
                    .map((p) => `${(p.x * 1000).toFixed(1)},${(p.y * 1000).toFixed(1)}`)
                    .join(' ')}
                  fill="none"
                  stroke={color}
                  strokeWidth={tool === 'highlight' ? 18 : 3.2}
                  strokeOpacity={tool === 'highlight' ? 0.34 : 0.92}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              )}
            </svg>

            {/* Pinned Comments Layer */}
            <div className="pin-layer">
              {pageAnnotations
                .filter((a) => a.type === 'pin')
                .map((pin) => (
                  <div
                    key={pin.id}
                    className="pin-marker"
                    style={{
                      left: `${(pin.data?.x || 0) * 100}%`,
                      top: `${(pin.data?.y || 0) * 100}%`,
                    }}
                  >
                    <div className="pin-bubble">
                      <div>
                        <strong>
                          [{pin.authorDepartment}] {pin.authorName}
                        </strong>
                        <span>{pin.data?.text}</span>
                      </div>
                      {pin.authorDepartment === me.department &&
                        pin.authorName === me.name && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon"
                            style={{ width: 22, height: 22 }}
                            onClick={(e) => {
                              e.stopPropagation();
                              socket?.emit('annotation:delete', {
                                annotationId: pin.id,
                              });
                            }}
                            title="刪除評論"
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                    </div>
                  </div>
                ))}

              {pendingPin && (
                <div
                  className="pin-marker"
                  style={{
                    left: `${pendingPin.x * 100}%`,
                    top: `${pendingPin.y * 100}%`,
                    zIndex: 12,
                  }}
                >
                  <form
                    onSubmit={submitPin}
                    onClick={(e) => e.stopPropagation()}
                    style={{
                      background: '#fff',
                      border: '1px solid var(--accent)',
                      borderRadius: 10,
                      padding: 8,
                      boxShadow: 'var(--shadow-md)',
                      display: 'flex',
                      gap: 6,
                      width: 240,
                    }}
                  >
                    <input
                      className="input"
                      style={{ padding: '6px 8px', fontSize: 12.5 }}
                      autoFocus
                      placeholder="輸入此處討論意見..."
                      value={pinText}
                      onChange={(e) => setPinText(e.target.value)}
                    />
                    <button type="submit" className="btn btn-primary btn-sm">
                      釘選
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setPendingPin(null)}
                    >
                      ×
                    </button>
                  </form>
                </div>
              )}
            </div>

            {/* Remote Live Cursors */}
            {visibleCursors.map((c) => (
              <div
                key={c.socketId}
                className="remote-cursor"
                style={{
                  left: `${c.x * 100}%`,
                  top: `${c.y * 100}%`,
                }}
              >
                <div
                  className="remote-cursor-dot"
                  style={{ background: c.color || '#0F5C5C' }}
                />
                <div
                  className="remote-cursor-tag"
                  style={{ background: c.color || '#0F5C5C' }}
                >
                  [{c.department}] {c.name}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
