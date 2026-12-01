import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Eraser,
  ExternalLink,
  Eye,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  Globe,
  Hand,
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
  Presentation,
  RotateCcw,
  RotateCw,
  Sparkles,
  Trash2,
  Undo2,
  Unlock,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  addCloudEmbedDocument,
  deleteDocumentFile,
  documentFileUrl,
  uploadDocumentFile,
} from '../utils/api.js';
import {
  sliceStrokeByEraserPath,
  strokeHitByEraserSegment,
} from '../utils/eraserGeometry.js';
import CloudEmbedViewer from './CloudEmbedViewer.jsx';

const ExcelViewer = lazy(() => import('./ExcelViewer.jsx'));

function detectCloudLinkPreview(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:') return null;
    const host = u.hostname.toLowerCase();
    if (host === 'docs.google.com') {
      if (/\/document\/(?:u\/\d+\/)?d\//.test(u.pathname))
        return { label: '偵測到：Google 文件（Word 共編）', color: '#2563eb' };
      if (/\/spreadsheets\/(?:u\/\d+\/)?d\//.test(u.pathname))
        return { label: '偵測到：Google 試算表（Excel 共編）', color: '#15803d' };
      if (/\/presentation\/(?:u\/\d+\/)?d\//.test(u.pathname))
        return { label: '偵測到：Google 簡報（PPT 共編）', color: '#b45309' };
    }
    if (host === 'drive.google.com') return { label: '偵測到：Google 雲端硬碟檔案', color: '#0f5c5c' };
    if (
      host === 'onedrive.live.com' ||
      host === '1drv.ms' ||
      host === 'office.live.com' ||
      host === 'view.officeapps.live.com' ||
      host.endsWith('.sharepoint.com')
    ) {
      return { label: '偵測到：Microsoft 365／OneDrive 共編', color: '#0369a1' };
    }
  } catch {
    return null;
  }
  return null;
}

let pdfjsLibPromise = null;
async function loadPdfJs() {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]).then(([lib, workerMod]) => {
      lib.GlobalWorkerOptions.workerSrc = workerMod.default;
      return lib;
    });
  }
  return pdfjsLibPromise;
}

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
  annotationsLocked = false,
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
  const [pinchScale, setPinchScale] = useState(1);
  const [uploading, setUploading] = useState(false);
  const [deletingDocId, setDeletingDocId] = useState(null);
  const [embedModalOpen, setEmbedModalOpen] = useState(false);
  const [embedUrl, setEmbedUrl] = useState('');
  const [embedTitle, setEmbedTitle] = useState('');
  const [addingEmbed, setAddingEmbed] = useState(false);
  const [pdfLoading, setPdfLoading] = useState(false);

  // Annotation state
  const [tool, setTool] = useState('pointer'); // 'pointer' | 'laser' | 'pen' | 'highlight' | 'eraser-precision' | 'eraser-stroke' | 'pin'
  const [eraserMode, setEraserMode] = useState('eraser-precision');
  const [eraserMenuOpen, setEraserMenuOpen] = useState(false);
  const [color, setColor] = useState(STROKE_COLORS[0]);
  const [eraserSizePx, setEraserSizePx] = useState(18);
  const [eraserCursor, setEraserCursor] = useState(null); // { x, y }
  const [draftPoints, setDraftPoints] = useState(null);
  const [precisionPreview, setPrecisionPreview] = useState(null); // { hiddenIds: Set, previewStrokes: [] }
  const [laserTrails, setLaserTrails] = useState({}); // { [key]: { label, documentId, page, points: [{x,y,t}], active } }
  const [pendingPin, setPendingPin] = useState(null); // { x, y }
  const [pinText, setPinText] = useState('');
  const [draggingPin, setDraggingPin] = useState(null); // { id, x, y }

  const fileInputRef = useRef(null);
  const pdfDocRef = useRef(null);
  const pdfCanvasRef = useRef(null);
  const viewportRef = useRef(null);
  const frameRef = useRef(null);
  const eraserMenuRef = useRef(null);
  const pinDragRef = useRef(null);
  const lastCursorEmitRef = useRef(0);
  const lastLaserEmitRef = useRef(0);
  const isLaserDownRef = useRef(false);
  const zoomRef = useRef(zoom);
  const pinchStateRef = useRef(null);
  const isPinchingRef = useRef(false);
  const mousePanRef = useRef(null);
  const activeEraserPathRef = useRef(null);
  const strokeErasedIdsRef = useRef(new Set());
  const activeTouchPointerIdRef = useRef(null);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  // Close eraser dropdown on outside click
  useEffect(() => {
    if (!eraserMenuOpen) return;
    const onDocDown = (e) => {
      if (eraserMenuRef.current && !eraserMenuRef.current.contains(e.target)) {
        setEraserMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', onDocDown);
    return () => document.removeEventListener('pointerdown', onDocDown);
  }, [eraserMenuOpen]);

  // Listen for remote laser pointer trails
  useEffect(() => {
    if (!socket) return;
    const onLaserMoved = (payload) => {
      const key = payload.socketId;
      if (!key) return;
      const now = Date.now();
      setLaserTrails((prev) => {
        const existing = prev[key];
        if (!payload.active) {
          if (!existing) return prev;
          return { ...prev, [key]: { ...existing, active: false } };
        }
        const samePage =
          existing &&
          existing.documentId === payload.documentId &&
          Number(existing.page) === Number(payload.page);
        const basePts = samePage ? existing.points.slice(-45) : [];
        return {
          ...prev,
          [key]: {
            label: `[${payload.department}] ${payload.name}`,
            documentId: payload.documentId,
            page: Number(payload.page || 1),
            active: true,
            tip: { x: payload.x, y: payload.y },
            points: [...basePts, { x: payload.x, y: payload.y, t: now }],
          },
        };
      });
    };
    socket.on('laser:moved', onLaserMoved);
    return () => socket.off('laser:moved', onLaserMoved);
  }, [socket]);

  // Smoothly fade out laser trails older than 1.1 seconds
  const hasLaserTrails = Object.keys(laserTrails).length > 0;
  useEffect(() => {
    if (!hasLaserTrails) return;
    const timer = window.setInterval(() => {
      const cutoff = Date.now() - 1100;
      setLaserTrails((prev) => {
        let changed = false;
        const next = {};
        for (const [k, entry] of Object.entries(prev)) {
          const fresh = entry.points.filter((p) => p.t >= cutoff);
          if (fresh.length !== entry.points.length) changed = true;
          if (fresh.length > 0 || entry.active) {
            next[k] = fresh.length === entry.points.length ? entry : { ...entry, points: fresh };
          } else {
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 55);
    return () => clearInterval(timer);
  }, [hasLaserTrails]);

  const activeDoc = useMemo(
    () => documents.find((d) => d.id === activeDocumentId) || documents[0] || null,
    [documents, activeDocumentId],
  );

  const isHost = me?.role === 'host';
  const canBroadcastSync = !hostSyncOnly || isHost;
  const canAnnotate = isHost || !annotationsLocked;
  const isPdf = activeDoc?.mime_type === 'application/pdf';
  const isCloudEmbed = Boolean(activeDoc?.mime_type?.startsWith('embed/'));
  const isSpreadsheet = Boolean(
    activeDoc &&
      !isCloudEmbed &&
      ([
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.ms-excel',
        'text/csv',
        'application/csv',
      ].includes(activeDoc.mime_type) ||
        /\.(xlsx|xls|csv)$/i.test(activeDoc.original_name || '')),
  );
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

  // If host locks whiteboard while a non-host has a drawing tool active, switch them to Move mode
  useEffect(() => {
    if (!canAnnotate && tool !== 'pointer') {
      setTool('pointer');
      setPendingPin(null);
      setEraserMenuOpen(false);
    }
  }, [canAnnotate, tool]);

  // Load PDF document when activeDoc changes (pdfjs-dist is dynamically imported on demand)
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

    Promise.all([
      loadPdfJs(),
      fetch(url, { signal: abortCtrl.signal }).then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      }),
    ])
      .then(([pdfjsLib, buf]) => {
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
    const isOfficeConvert = /\.(docx?|pptx?)$/i.test(file.name);
    setUploading(true);
    if (isOfficeConvert) {
      onToast?.(`正在將「${file.name}」自動轉為 PDF，請稍候幾秒...`);
    }
    try {
      const res = await uploadDocumentFile(room.code, token, file);
      setStageMode('document');
      onToast?.(
        res?.convertedFromOffice
          ? `已將「${file.name}」自動轉為 PDF 並同步至全房`
          : `已上傳並同步文件「${file.name}」`,
        'success',
      );
    } catch (err) {
      onToast?.(err.message || '檔案上傳失敗', 'error');
    } finally {
      setUploading(false);
    }
  };

  const canDeleteDocument = (doc) =>
    isHost ||
    (doc.uploaded_by_department === me.department && doc.uploaded_by_name === me.name);

  const handleDeleteDocument = async (doc) => {
    if (!doc || deletingDocId) return;
    const ok = window.confirm(
      `確定要刪除文件「${doc.original_name}」嗎？\n此檔案及該文件上的所有標註與反白記錄將會一併移除。`,
    );
    if (!ok) return;
    setDeletingDocId(doc.id);
    try {
      await deleteDocumentFile(room.code, token, doc.id);
    } catch (err) {
      onToast?.(err.message || '刪除文件失敗', 'error');
    } finally {
      setDeletingDocId(null);
    }
  };

  const handleAddCloudEmbed = async (e) => {
    e.preventDefault();
    if (!embedUrl.trim() || addingEmbed) return;
    setAddingEmbed(true);
    try {
      const res = await addCloudEmbedDocument(room.code, token, {
        url: embedUrl.trim(),
        title: embedTitle.trim(),
      });
      setStageMode('document');
      setEmbedModalOpen(false);
      setEmbedUrl('');
      setEmbedTitle('');
      onToast?.(
        `已嵌入「${res?.document?.original_name || '雲端共編文件'}」並同步至全房`,
        'success',
      );
    } catch (err) {
      onToast?.(err.message || '無法新增雲端共編連結', 'error');
    } finally {
      setAddingEmbed(false);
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

  // Multi-touch two-finger pinch-to-zoom + two-finger pan (tablets) & trackpad pinch-to-zoom (Mac/Windows)
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || stageMode !== 'document' || !activeDoc || isSpreadsheet) return;

    const getTouchDist = (t1, t2) =>
      Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
    const getTouchMid = (t1, t2) => ({
      x: (t1.clientX + t2.clientX) / 2,
      y: (t1.clientY + t2.clientY) / 2,
    });

    const onTouchStart = (e) => {
      if (e.touches.length === 2) {
        // Two fingers immediately switch into pinch-zoom + pan and cancel any 1-finger stroke
        e.preventDefault();
        isPinchingRef.current = true;
        setDraftPoints(null);
        activeEraserPathRef.current = null;
        setPrecisionPreview(null);

        const dist = getTouchDist(e.touches[0], e.touches[1]);
        const mid = getTouchMid(e.touches[0], e.touches[1]);
        pinchStateRef.current = {
          startDist: Math.max(10, dist),
          startZoom: zoomRef.current,
          lastZoom: zoomRef.current,
          startMidX: mid.x,
          startMidY: mid.y,
          startScrollLeft: viewport.scrollLeft,
          startScrollTop: viewport.scrollTop,
        };
      }
    };

    const onTouchMove = (e) => {
      if (e.touches.length === 2 && pinchStateRef.current) {
        e.preventDefault();
        const st = pinchStateRef.current;
        const dist = getTouchDist(e.touches[0], e.touches[1]);
        const mid = getTouchMid(e.touches[0], e.touches[1]);
        const rawScale = dist / st.startDist;
        const nextZoom = Math.round(
          Math.min(300, Math.max(50, st.startZoom * rawScale)),
        );
        st.lastZoom = nextZoom;
        setPinchScale(nextZoom / st.startZoom);

        // Simultaneous two-finger pan
        viewport.scrollLeft = st.startScrollLeft - (mid.x - st.startMidX);
        viewport.scrollTop = st.startScrollTop - (mid.y - st.startMidY);
      }
    };

    const finishPinch = (e) => {
      if (pinchStateRef.current && (!e.touches || e.touches.length < 2)) {
        const st = pinchStateRef.current;
        const ratio = st.lastZoom / st.startZoom;
        const curScrollLeft = viewport.scrollLeft;
        const curScrollTop = viewport.scrollTop;
        const vpRect = viewport.getBoundingClientRect();
        const focalX = st.startMidX - vpRect.left;
        const focalY = st.startMidY - vpRect.top;

        pinchStateRef.current = null;
        setPinchScale(1);
        setZoom(st.lastZoom);

        window.requestAnimationFrame(() => {
          viewport.scrollLeft = Math.max(0, (curScrollLeft + focalX) * ratio - focalX);
          viewport.scrollTop = Math.max(0, (curScrollTop + focalY) * ratio - focalY);
        });

        window.setTimeout(() => {
          isPinchingRef.current = false;
        }, 80);
      }
    };

    // MacBook / Windows trackpad two-finger pinch fires wheel events with ctrlKey === true
    const onWheel = (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const prevZoom = zoomRef.current;
      const factor = 1 - e.deltaY * 0.008;
      const nextZoom = Math.round(Math.min(300, Math.max(50, prevZoom * factor)));
      if (nextZoom === prevZoom) return;

      const ratio = nextZoom / prevZoom;
      const rect = viewport.getBoundingClientRect();
      const focalX = e.clientX - rect.left;
      const focalY = e.clientY - rect.top;
      const prevLeft = viewport.scrollLeft;
      const prevTop = viewport.scrollTop;

      zoomRef.current = nextZoom;
      setZoom(nextZoom);
      window.requestAnimationFrame(() => {
        viewport.scrollLeft = Math.max(0, (prevLeft + focalX) * ratio - focalX);
        viewport.scrollTop = Math.max(0, (prevTop + focalY) * ratio - focalY);
      });
    };

    // Prevent Safari page-level gesture zoom inside the document viewport
    const preventSafariGesture = (e) => e.preventDefault();

    viewport.addEventListener('touchstart', onTouchStart, { passive: false });
    viewport.addEventListener('touchmove', onTouchMove, { passive: false });
    viewport.addEventListener('touchend', finishPinch);
    viewport.addEventListener('touchcancel', finishPinch);
    viewport.addEventListener('wheel', onWheel, { passive: false });
    viewport.addEventListener('gesturestart', preventSafariGesture, { passive: false });
    viewport.addEventListener('gesturechange', preventSafariGesture, { passive: false });

    return () => {
      viewport.removeEventListener('touchstart', onTouchStart);
      viewport.removeEventListener('touchmove', onTouchMove);
      viewport.removeEventListener('touchend', finishPinch);
      viewport.removeEventListener('touchcancel', finishPinch);
      viewport.removeEventListener('wheel', onWheel);
      viewport.removeEventListener('gesturestart', preventSafariGesture);
      viewport.removeEventListener('gesturechange', preventSafariGesture);
    };
  }, [stageMode, activeDoc]);

  const getNormalizedPoint = (e) => {
    const rect = frameRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return null;
    const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    return { x: Number(x.toFixed(4)), y: Number(y.toFixed(4)) };
  };

  const getEraserMetrics = () => {
    const rect = frameRef.current?.getBoundingClientRect();
    if (!rect || rect.height === 0) return { radiusY: 0.02, aspect: 1 };
    const aspect = rect.width / rect.height;
    const radiusY = (eraserSizePx / 2) / rect.height;
    return { radiusY: Math.max(0.006, radiusY), aspect };
  };

  const runStrokeEraserAt = (fromPt, toPt) => {
    const { radiusY, aspect } = getEraserMetrics();
    const hitRadius = Math.max(radiusY, 0.014);
    for (const ann of pageAnnotations) {
      if (ann.type !== 'stroke' && ann.type !== 'highlight') continue;
      if (strokeErasedIdsRef.current.has(ann.id)) continue;
      const pts = ann.data?.points;
      if (strokeHitByEraserSegment(pts, fromPt, toPt, hitRadius, aspect)) {
        strokeErasedIdsRef.current.add(ann.id);
        socket?.emit('annotation:delete', { annotationId: ann.id });
      }
    }
  };

  const computePrecisionPreview = (eraserPath) => {
    const { radiusY, aspect } = getEraserMetrics();
    const hiddenIds = new Set();
    const previewStrokes = [];
    const addItems = [];
    const removeIds = [];

    for (const ann of pageAnnotations) {
      if (ann.type !== 'stroke' && ann.type !== 'highlight') continue;
      const pts = ann.data?.points;
      if (!pts?.length) continue;
      const extraRadius = ann.type === 'highlight' ? radiusY * 1.3 : radiusY;
      const { changed, segments } = sliceStrokeByEraserPath(
        pts,
        eraserPath,
        extraRadius,
        aspect,
      );
      if (changed) {
        hiddenIds.add(ann.id);
        removeIds.push(ann.id);
        segments.forEach((seg, idx) => {
          previewStrokes.push({
            id: `${ann.id}-prev-${idx}`,
            type: ann.type,
            color: ann.data?.color || '#0F5C5C',
            points: seg,
          });
          addItems.push({
            documentId: ann.documentId,
            page: ann.page,
            type: ann.type,
            data: { ...ann.data, points: seg },
            authorDepartment: ann.authorDepartment,
            authorName: ann.authorName,
          });
        });
      }
    }
    return { hiddenIds, previewStrokes, removeIds, addItems };
  };

  const handlePointerDown = (e) => {
    if (!activeDoc || isPinchingRef.current) return;
    if (e.target?.closest?.('.pin-marker')) return;
    // Ignore secondary touch pointers during multi-touch
    if (e.pointerType === 'touch' && !e.isPrimary) return;

    const pt = getNormalizedPoint(e);
    if (!pt) return;

    // In pointer/pan mode: mouse drag pans the zoomed document smoothly; touch uses native scrolling
    if (tool === 'pointer') {
      if (e.pointerType === 'mouse' && e.button === 0 && viewportRef.current) {
        e.currentTarget.setPointerCapture?.(e.pointerId);
        mousePanRef.current = {
          startX: e.clientX,
          startY: e.clientY,
          scrollLeft: viewportRef.current.scrollLeft,
          scrollTop: viewportRef.current.scrollTop,
        };
      }
      return;
    }

    if (!canAnnotate) {
      return;
    }

    if (tool === 'laser') {
      activeTouchPointerIdRef.current = e.pointerId;
      isLaserDownRef.current = true;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      const now = Date.now();
      setLaserTrails((prev) => ({
        ...prev,
        __local__: {
          label: `[${me.department}] ${me.name}`,
          documentId: activeDoc.id,
          page: displayedPage,
          active: true,
          tip: pt,
          points: [{ x: pt.x, y: pt.y, t: now }],
        },
      }));
      socket?.emit('laser:move', {
        documentId: activeDoc.id,
        page: displayedPage,
        x: pt.x,
        y: pt.y,
        active: true,
      });
      return;
    }

    if (tool === 'pin') {
      setPendingPin(pt);
      setPinText('');
      return;
    }

    if (tool === 'pen' || tool === 'highlight') {
      activeTouchPointerIdRef.current = e.pointerId;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      setDraftPoints([pt]);
      return;
    }

    if (tool === 'eraser-stroke') {
      activeTouchPointerIdRef.current = e.pointerId;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      strokeErasedIdsRef.current = new Set();
      activeEraserPathRef.current = [pt];
      setEraserCursor(pt);
      runStrokeEraserAt(pt, pt);
      return;
    }

    if (tool === 'eraser-precision') {
      activeTouchPointerIdRef.current = e.pointerId;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      activeEraserPathRef.current = [pt];
      setEraserCursor(pt);
      const preview = computePrecisionPreview([pt]);
      if (preview.removeIds.length > 0) {
        setPrecisionPreview({
          hiddenIds: preview.hiddenIds,
          previewStrokes: preview.previewStrokes,
        });
      }
    }
  };

  const handlePointerMove = (e) => {
    if (!activeDoc || isPinchingRef.current) return;

    // Mouse drag panning in pointer mode
    if (tool === 'pointer' && mousePanRef.current && viewportRef.current) {
      const dx = e.clientX - mousePanRef.current.startX;
      const dy = e.clientY - mousePanRef.current.startY;
      viewportRef.current.scrollLeft = mousePanRef.current.scrollLeft - dx;
      viewportRef.current.scrollTop = mousePanRef.current.scrollTop - dy;
      return;
    }

    const pt = getNormalizedPoint(e);
    if (!pt) return;

    if (tool === 'eraser-precision' || tool === 'eraser-stroke') {
      setEraserCursor(pt);
    }

    if (tool === 'laser') {
      const now = Date.now();
      const drawingTrail = isLaserDownRef.current;
      setLaserTrails((prev) => {
        const existing = prev.__local__;
        const samePage =
          existing &&
          existing.documentId === activeDoc.id &&
          Number(existing.page) === Number(displayedPage);
        const basePts = samePage ? existing.points.slice(-45) : [];
        return {
          ...prev,
          __local__: {
            label: `[${me.department}] ${me.name}`,
            documentId: activeDoc.id,
            page: displayedPage,
            active: true,
            tip: pt,
            points: drawingTrail ? [...basePts, { x: pt.x, y: pt.y, t: now }] : basePts,
          },
        };
      });
      if (now - lastLaserEmitRef.current > 32) {
        lastLaserEmitRef.current = now;
        socket?.emit('laser:move', {
          documentId: activeDoc.id,
          page: displayedPage,
          x: pt.x,
          y: pt.y,
          active: true,
        });
      }
      return;
    }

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

    if (activeTouchPointerIdRef.current !== null && e.pointerId !== activeTouchPointerIdRef.current) {
      return;
    }

    if (draftPoints) {
      setDraftPoints((prev) => {
        if (!prev) return null;
        const last = prev[prev.length - 1];
        const dist = Math.hypot(pt.x - last.x, pt.y - last.y);
        if (dist < 0.0025) return prev;
        return [...prev, pt];
      });
      return;
    }

    if (tool === 'eraser-stroke' && activeEraserPathRef.current) {
      const prevPt = activeEraserPathRef.current[activeEraserPathRef.current.length - 1];
      activeEraserPathRef.current.push(pt);
      runStrokeEraserAt(prevPt, pt);
      return;
    }

    if (tool === 'eraser-precision' && activeEraserPathRef.current) {
      const prevPt = activeEraserPathRef.current[activeEraserPathRef.current.length - 1];
      if (Math.hypot(pt.x - prevPt.x, pt.y - prevPt.y) >= 0.0025) {
        activeEraserPathRef.current.push(pt);
        const preview = computePrecisionPreview(activeEraserPathRef.current);
        if (preview.removeIds.length > 0) {
          setPrecisionPreview({
            hiddenIds: preview.hiddenIds,
            previewStrokes: preview.previewStrokes,
          });
        }
      }
    }
  };

  const handlePointerUp = () => {
    mousePanRef.current = null;
    activeTouchPointerIdRef.current = null;

    if (!activeDoc) return;

    if (isLaserDownRef.current) {
      isLaserDownRef.current = false;
      setLaserTrails((prev) => {
        if (!prev.__local__) return prev;
        return { ...prev, __local__: { ...prev.__local__, active: false } };
      });
      socket?.emit('laser:move', {
        documentId: activeDoc.id,
        page: displayedPage,
        active: false,
      });
      return;
    }

    if (draftPoints) {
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
      return;
    }

    if (tool === 'eraser-stroke' && activeEraserPathRef.current) {
      activeEraserPathRef.current = null;
      strokeErasedIdsRef.current = new Set();
      return;
    }

    if (tool === 'eraser-precision' && activeEraserPathRef.current) {
      const path = activeEraserPathRef.current;
      activeEraserPathRef.current = null;
      const result = computePrecisionPreview(path);
      setPrecisionPreview(null);
      if (result.removeIds.length > 0) {
        socket?.emit('annotation:replace', {
          removeIds: result.removeIds,
          addItems: result.addItems,
        });
      }
    }
  };

  const handlePointerLeave = () => {
    mousePanRef.current = null;
    isLaserDownRef.current = false;
    setEraserCursor(null);
    setLaserTrails((prev) => {
      if (!prev.__local__) return prev;
      return { ...prev, __local__: { ...prev.__local__, active: false } };
    });
    if (activeDoc) {
      socket?.emit('laser:move', {
        documentId: activeDoc.id,
        page: displayedPage,
        active: false,
      });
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
    if (!isHost || !activeDoc || pageAnnotations.length === 0) return;
    if (!window.confirm('確定要清除目前這一頁的所有標註與評論釘點嗎？')) return;
    socket?.emit('annotation:clear', {
      documentId: activeDoc.id,
      page: displayedPage,
    });
  };

  const handleExportAnnotatedPng = async () => {
    if (!activeDoc || isSpreadsheet || !frameRef.current) return;
    try {
      const baseEl =
        frameRef.current.querySelector('canvas.pdf-render-canvas') ||
        frameRef.current.querySelector('img');
      if (!baseEl) {
        onToast?.('文件尚未載入完成，請稍候再試。', 'error');
        return;
      }

      const cssW = baseEl.clientWidth || frameRef.current.clientWidth || 880;
      const cssH = baseEl.clientHeight || frameRef.current.clientHeight || 600;
      const dpr = Math.min(2, window.devicePixelRatio || 1.5);
      const outW = Math.max(1, Math.round(cssW * dpr));
      const outH = Math.max(1, Math.round(cssH * dpr));

      const out = document.createElement('canvas');
      out.width = outW;
      out.height = outH;
      const ctx = out.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, outW, outH);

      // 1. Draw base document (PDF canvas or image)
      ctx.drawImage(baseEl, 0, 0, outW, outH);

      // 2. Draw all strokes & highlighter paths
      for (const ann of pageAnnotations) {
        if (ann.type !== 'stroke' && ann.type !== 'highlight') continue;
        const pts = ann.data?.points;
        if (!Array.isArray(pts) || pts.length === 0) continue;
        const isHl = ann.type === 'highlight';
        ctx.save();
        ctx.strokeStyle = ann.data?.color || '#0F5C5C';
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.globalAlpha = isHl ? 0.36 : 0.92;
        ctx.lineWidth = (isHl ? 18 : 3.2) * dpr;
        ctx.beginPath();
        pts.forEach((p, idx) => {
          const px = p.x * outW;
          const py = p.y * outH;
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        if (pts.length === 1) {
          ctx.lineTo(pts[0].x * outW + 0.5, pts[0].y * outH + 0.5);
        }
        ctx.stroke();
        ctx.restore();
      }

      // 3. Draw pinned comments
      for (const ann of pageAnnotations) {
        if (ann.type !== 'pin') continue;
        const px = Number(ann.data?.x || 0) * outW;
        const py = Number(ann.data?.y || 0) * outH;
        const author = `[${ann.authorDepartment}] ${ann.authorName}`;
        const text = String(ann.data?.text || '');

        ctx.save();
        // Anchor dot
        ctx.beginPath();
        ctx.arc(px, py, 5 * dpr, 0, Math.PI * 2);
        ctx.fillStyle = '#d97706';
        ctx.fill();
        ctx.lineWidth = 2 * dpr;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();

        // Comment bubble above anchor
        ctx.font = `600 ${11 * dpr}px "Noto Sans TC", sans-serif`;
        const authorW = ctx.measureText(author).width;
        ctx.font = `400 ${12 * dpr}px "Noto Sans TC", sans-serif`;
        const textW = ctx.measureText(text).width;
        const padX = 9 * dpr;
        const padY = 6 * dpr;
        const boxW = Math.min(260 * dpr, Math.max(authorW, textW) + padX * 2);
        const boxH = 38 * dpr;
        const bx = Math.min(outW - boxW - 6 * dpr, Math.max(6 * dpr, px));
        const by = Math.max(6 * dpr, py - boxH - 4 * dpr);

        ctx.fillStyle = '#fffbeb';
        ctx.strokeStyle = '#d97706';
        ctx.lineWidth = 1.5 * dpr;
        ctx.beginPath();
        ctx.roundRect?.(bx, by, boxW, boxH, 8 * dpr);
        if (!ctx.roundRect) ctx.rect(bx, by, boxW, boxH);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#b45309';
        ctx.font = `700 ${10.5 * dpr}px "Noto Sans TC", sans-serif`;
        ctx.fillText(author, bx + padX, by + padY + 10 * dpr, boxW - padX * 2);

        ctx.fillStyle = '#1f2937';
        ctx.font = `400 ${12 * dpr}px "Noto Sans TC", sans-serif`;
        ctx.fillText(text, bx + padX, by + padY + 25 * dpr, boxW - padX * 2);
        ctx.restore();
      }

      const dataUrl = out.toDataURL('image/png');
      const a = document.createElement('a');
      const baseName = (activeDoc.original_name || 'document').replace(/\.[^.]+$/, '');
      a.href = dataUrl;
      a.download = `${baseName}-第${displayedPage}頁-標註紀錄.png`;
      a.click();
      onToast?.(`已匯出「${baseName}」第 ${displayedPage} 頁含標註圖檔。`, 'success');
    } catch (err) {
      onToast?.(`匯出標註圖檔失敗：${err.message}`, 'error');
    }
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
              accept="application/pdf,image/*,.doc,.docx,.ppt,.pptx,.xlsx,.xls,.csv"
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
              <Upload size={14} /> {uploading ? '上傳／轉檔中...' : '上傳文件'}
            </button>

            <button
              id="btn-add-cloud-embed"
              type="button"
              className="btn btn-sm"
              onClick={() => setEmbedModalOpen(true)}
              title="嵌入 Google 文件／試算表／簡報或 Microsoft 365 連結進行線上多人即時編輯"
            >
              <Globe size={14} /> 雲端共編
            </button>

            {activeDoc && !isSpreadsheet && !isCloudEmbed && (
              <>
                {canAnnotate ? (
                  <>
                    <div className="segmented">
                      <button
                        id="btn-tool-move"
                        type="button"
                        className={tool === 'pointer' ? 'active' : ''}
                        onClick={() => {
                          setTool('pointer');
                          setEraserMenuOpen(false);
                        }}
                        title="單指／滑鼠拖曳移動放大後的文件"
                      >
                        <Hand size={14} /> 移動
                      </button>
                      <button
                        id="btn-tool-laser"
                        type="button"
                        className={tool === 'laser' ? 'active' : ''}
                        onClick={() => {
                          setTool('laser');
                          setEraserMenuOpen(false);
                        }}
                        title="雷射筆：拖曳畫出即時同步的紅色雷射光點與自動淡出軌跡"
                      >
                        <Crosshair size={14} /> 雷射筆
                      </button>
                      <button
                        type="button"
                        className={tool === 'pen' ? 'active' : ''}
                        onClick={() => {
                          setTool('pen');
                          setEraserMenuOpen(false);
                        }}
                        title="畫筆標註（兩指可隨時縮放與移動）"
                      >
                        <Pen size={14} /> 畫筆
                      </button>
                      <button
                        type="button"
                        className={tool === 'highlight' ? 'active' : ''}
                        onClick={() => {
                          setTool('highlight');
                          setEraserMenuOpen(false);
                        }}
                        title="螢光筆重點"
                      >
                        <Highlighter size={14} /> 螢光筆
                      </button>

                      {/* Eraser Dropdown */}
                      <div ref={eraserMenuRef} className="tool-dropdown-wrap">
                        <button
                          id="btn-tool-eraser-dropdown"
                          type="button"
                          className={
                            tool === 'eraser-precision' || tool === 'eraser-stroke' ? 'active' : ''
                          }
                          onClick={() => {
                            if (tool !== 'eraser-precision' && tool !== 'eraser-stroke') {
                              setTool(eraserMode);
                              setEraserMenuOpen(true);
                            } else {
                              setEraserMenuOpen((v) => !v);
                            }
                          }}
                          title="切換精準擦子或筆畫擦子"
                        >
                          <Eraser size={14} />
                          {eraserMode === 'eraser-stroke' ? '筆畫擦子' : '精準擦子'}
                          <ChevronDown size={13} />
                        </button>

                        {eraserMenuOpen && (
                          <div className="tool-dropdown-menu" role="menu">
                            <button
                              id="btn-tool-eraser-precision"
                              type="button"
                              role="menuitem"
                              className={`tool-dropdown-item ${
                                tool === 'eraser-precision' ? 'active' : ''
                              }`}
                              onClick={() => {
                                setEraserMode('eraser-precision');
                                setTool('eraser-precision');
                                setEraserMenuOpen(false);
                              }}
                            >
                              <strong>
                                <Eraser size={13} /> 精準擦子
                              </strong>
                              <small>只擦除碰到的局部筆跡，其餘段落保留</small>
                            </button>

                            <div className="tool-dropdown-sizes">
                              <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>精準擦子粗細</span>
                              <div style={{ display: 'flex', gap: 4 }}>
                                {[
                                  { label: '小', px: 10 },
                                  { label: '中', px: 18 },
                                  { label: '大', px: 30 },
                                ].map((sz) => (
                                  <button
                                    key={sz.px}
                                    type="button"
                                    className={`btn btn-sm ${
                                      eraserSizePx === sz.px ? 'btn-soft' : ''
                                    }`}
                                    style={{ height: 24, padding: '0 8px', fontSize: 11.5 }}
                                    onClick={() => {
                                      setEraserSizePx(sz.px);
                                      setEraserMode('eraser-precision');
                                      setTool('eraser-precision');
                                    }}
                                  >
                                    {sz.label}
                                  </button>
                                ))}
                              </div>
                            </div>

                            <button
                              id="btn-tool-eraser-stroke"
                              type="button"
                              role="menuitem"
                              className={`tool-dropdown-item ${
                                tool === 'eraser-stroke' ? 'active' : ''
                              }`}
                              onClick={() => {
                                setEraserMode('eraser-stroke');
                                setTool('eraser-stroke');
                                setEraserMenuOpen(false);
                              }}
                            >
                              <strong>
                                <MousePointer2 size={13} /> 筆畫擦子
                              </strong>
                              <small>滑過線條即整筆快速刪除</small>
                            </button>
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        className={tool === 'pin' ? 'active' : ''}
                        onClick={() => {
                          setTool('pin');
                          setEraserMenuOpen(false);
                        }}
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
                    {isHost && (
                      <button
                        type="button"
                        className="btn btn-sm btn-icon"
                        onClick={handleClearPage}
                        title="（僅主持人）清空本頁所有標註"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </>
                ) : (
                  <span className="badge badge-amber" title="主持人已鎖定白板標註與雷射筆，目前僅供瀏覽">
                    <Lock size={11} /> 白板已鎖定（僅瀏覽）
                  </span>
                )}

                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={handleExportAnnotatedPng}
                  title="將目前這頁文件連同所有畫筆標註與釘選評論匯出為 PNG 圖片"
                >
                  <Camera size={14} /> 匯出標註圖
                </button>
              </>
            )}

            {activeDoc && isHost && !isCloudEmbed && (
              <button
                id="btn-toggle-annotations-lock"
                type="button"
                className={`btn btn-sm ${annotationsLocked ? 'btn-danger' : ''}`}
                onClick={() =>
                  socket?.emit('room:annotations-lock', {
                    annotationsLocked: !annotationsLocked,
                  })
                }
                title="鎖定後僅主持人可畫筆標註、雷射筆、釘選評論與反白 Excel，防止他人亂畫"
              >
                {annotationsLocked ? <Lock size={13} /> : <Unlock size={13} />}
                {annotationsLocked ? '白板已鎖定' : '鎖定白板'}
              </button>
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
            {documents.map((doc) => {
              const deletable = canDeleteDocument(doc);
              const docIsEmbed = doc.mime_type?.startsWith('embed/');
              return (
                <div
                  key={doc.id}
                  className={`doc-pill ${doc.id === activeDoc.id ? 'active' : ''}`}
                >
                  <button
                    type="button"
                    className="doc-pill-main"
                    onClick={() => selectDocument(doc.id)}
                    title={`${doc.original_name}（由 [${doc.uploaded_by_department}] ${doc.uploaded_by_name} ${docIsEmbed ? '嵌入共編' : '上傳'}）`}
                  >
                    {docIsEmbed ? (
                      <Globe size={13} style={{ flexShrink: 0, color: 'var(--accent)' }} />
                    ) : (
                      <FileText size={13} style={{ flexShrink: 0 }} />
                    )}
                    <span>{doc.original_name}</span>
                  </button>
                  {deletable && (
                    <button
                      type="button"
                      className="doc-pill-del"
                      disabled={deletingDocId === doc.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteDocument(doc);
                      }}
                      title={`刪除文件「${doc.original_name}」`}
                      aria-label={`刪除文件 ${doc.original_name}`}
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
              );
            })}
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

            {!isCloudEmbed && (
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
            )}

            {isHost ? (
              <button
                id="btn-toggle-host-sync-lock"
                type="button"
                className={`btn btn-sm ${hostSyncOnly ? 'btn-primary' : ''}`}
                onClick={() =>
                  socket?.emit('room:host-sync-only', { hostSyncOnly: !hostSyncOnly })
                }
                title="鎖定後僅主持人可帶領全員翻頁與切換文件，其他成員仍可自行獨立瀏覽"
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

            {!isSpreadsheet && !isCloudEmbed && (
              <>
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
              </>
            )}

            {!isCloudEmbed && (
              <>
                <button
                  type="button"
                  className="btn btn-sm btn-icon"
                  onClick={() => setZoom((z) => Math.max(50, z - 20))}
                  aria-label="縮小"
                >
                  <ZoomOut size={14} />
                </button>
                <span style={{ fontSize: 12, fontFamily: 'var(--font-mono)', minWidth: 42, textAlign: 'center' }}>
                  {Math.round(zoom * pinchScale)}%
                </span>
                <button
                  type="button"
                  className="btn btn-sm btn-icon"
                  onClick={() => setZoom((z) => Math.min(300, z + 20))}
                  aria-label="放大"
                >
                  <ZoomIn size={14} />
                </button>
              </>
            )}
          </div>
        </div>
      )}

      <div
        ref={viewportRef}
        className={`stage-viewport ${
          stageMode === 'document' && (isCloudEmbed || isSpreadsheet) ? 'embed-mode' : ''
        }`}
      >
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
            <h2>上傳文件或嵌入雲端共編，開始同步討論</h2>
            <p>
              支援上傳 PDF、Word、PowerPoint、Excel 與圖片檔；也可以直接嵌入 <strong>Google 文件／試算表／簡報</strong> 或 Microsoft 365 連結，讓全房在會議室裡直接多人即時編輯！
            </p>
            <div className="empty-doc-actions">
              <button
                type="button"
                className="btn btn-primary"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={15} /> 上傳 PDF／Office／圖片
              </button>
              <button
                type="button"
                className="btn btn-soft"
                onClick={() => setEmbedModalOpen(true)}
              >
                <Globe size={15} /> 嵌入 Google 共編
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
        ) : isCloudEmbed ? (
          <CloudEmbedViewer doc={activeDoc} />
        ) : isSpreadsheet ? (
          <Suspense
            fallback={
              <div className="excel-shell" style={{ alignItems: 'center', justifyContent: 'center', padding: 48 }}>
                <div style={{ fontSize: 14, color: 'var(--ink-secondary)' }}>正在載入試算表檢視器...</div>
              </div>
            }
          >
            <ExcelViewer
              doc={activeDoc}
              token={token}
              socket={socket}
              annotations={pageAnnotations}
              canAnnotate={canAnnotate}
              isHost={isHost}
              activeSheetIndex={displayedPage}
              onSheetChange={goToPage}
              onSheetCount={setNumPages}
              zoom={zoom}
            />
          </Suspense>
        ) : (
          <div
            ref={frameRef}
            className={`doc-canvas-frame ${
              tool === 'pointer' ? 'pan-mode' : 'drawing-mode'
            }`}
            style={{
              cursor:
                tool === 'pen' || tool === 'highlight'
                  ? 'crosshair'
                  : tool === 'laser' || tool === 'eraser-precision' || tool === 'eraser-stroke'
                    ? 'none'
                    : tool === 'pin'
                      ? 'cell'
                      : 'grab',
              transform: pinchScale !== 1 ? `scale(${pinchScale})` : undefined,
            }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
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
                .filter(
                  (a) =>
                    (a.type === 'stroke' || a.type === 'highlight') &&
                    !precisionPreview?.hiddenIds?.has(a.id),
                )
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

              {precisionPreview?.previewStrokes?.map((s) => {
                const pts = (s.points || [])
                  .map((p) => `${(p.x * 1000).toFixed(1)},${(p.y * 1000).toFixed(1)}`)
                  .join(' ');
                return (
                  <polyline
                    key={s.id}
                    points={pts}
                    fill="none"
                    stroke={s.color}
                    strokeWidth={s.type === 'highlight' ? 18 : 3.2}
                    strokeOpacity={s.type === 'highlight' ? 0.34 : 0.92}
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

              {/* Glowing Fading Laser Trails */}
              {Object.entries(laserTrails)
                .filter(
                  ([, tr]) =>
                    tr.documentId === activeDoc.id &&
                    Number(tr.page) === Number(displayedPage) &&
                    tr.points.length >= 2,
                )
                .map(([key, tr]) => {
                  const pts = tr.points
                    .map((p) => `${(p.x * 1000).toFixed(1)},${(p.y * 1000).toFixed(1)}`)
                    .join(' ');
                  return (
                    <g key={`laser-${key}`}>
                      <polyline
                        points={pts}
                        fill="none"
                        stroke="#ef4444"
                        strokeWidth={9}
                        strokeOpacity={0.32}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        vectorEffect="non-scaling-stroke"
                      />
                      <polyline
                        points={pts}
                        fill="none"
                        stroke="#ef4444"
                        strokeWidth={3.5}
                        strokeOpacity={0.95}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        vectorEffect="non-scaling-stroke"
                      />
                    </g>
                  );
                })}
            </svg>

            {/* Glowing Active Laser Pointer Tips */}
            {Object.entries(laserTrails)
              .filter(
                ([, tr]) =>
                  tr.active &&
                  tr.tip &&
                  tr.documentId === activeDoc.id &&
                  Number(tr.page) === Number(displayedPage),
              )
              .map(([key, tr]) => (
                <div
                  key={`laser-tip-${key}`}
                  className="laser-tip"
                  style={{
                    left: `${tr.tip.x * 100}%`,
                    top: `${tr.tip.y * 100}%`,
                  }}
                >
                  <div className="laser-tip-dot" />
                  {key !== '__local__' && (
                    <div className="laser-tip-label">{tr.label}</div>
                  )}
                </div>
              ))}

            {(tool === 'eraser-precision' || tool === 'eraser-stroke') && eraserCursor && (
              <div
                className="eraser-cursor-ring"
                style={{
                  left: `${eraserCursor.x * 100}%`,
                  top: `${eraserCursor.y * 100}%`,
                  width: `${tool === 'eraser-stroke' ? 22 : eraserSizePx}px`,
                  height: `${tool === 'eraser-stroke' ? 22 : eraserSizePx}px`,
                }}
              />
            )}

            {/* Pinned Comments Layer */}
            <div className="pin-layer">
              {pageAnnotations
                .filter((a) => a.type === 'pin')
                .map((pin) => {
                  const isDragging = draggingPin?.id === pin.id;
                  const pinX = isDragging ? draggingPin.x : (pin.data?.x || 0);
                  const pinY = isDragging ? draggingPin.y : (pin.data?.y || 0);
                  return (
                    <div
                      key={pin.id}
                      className={`pin-marker ${isDragging ? 'dragging' : ''}`}
                      style={{
                        left: `${pinX * 100}%`,
                        top: `${pinY * 100}%`,
                      }}
                      title={canAnnotate ? '按住拖曳可調整評論位置' : undefined}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        if (!canAnnotate || e.target?.closest?.('button')) return;
                        const pt = getNormalizedPoint(e);
                        if (!pt) return;
                        e.currentTarget.setPointerCapture?.(e.pointerId);
                        pinDragRef.current = {
                          id: pin.id,
                          pointerId: e.pointerId,
                          offsetX: (pin.data?.x || 0) - pt.x,
                          offsetY: (pin.data?.y || 0) - pt.y,
                          moved: false,
                          x: pin.data?.x || 0,
                          y: pin.data?.y || 0,
                        };
                        setDraggingPin({
                          id: pin.id,
                          x: pin.data?.x || 0,
                          y: pin.data?.y || 0,
                        });
                      }}
                      onPointerMove={(e) => {
                        if (
                          !pinDragRef.current ||
                          pinDragRef.current.id !== pin.id ||
                          pinDragRef.current.pointerId !== e.pointerId
                        ) {
                          return;
                        }
                        e.stopPropagation();
                        const pt = getNormalizedPoint(e);
                        if (!pt) return;
                        const nx = Math.min(0.98, Math.max(0.01, pt.x + pinDragRef.current.offsetX));
                        const ny = Math.min(0.99, Math.max(0.04, pt.y + pinDragRef.current.offsetY));
                        pinDragRef.current.x = nx;
                        pinDragRef.current.y = ny;
                        pinDragRef.current.moved = true;
                        setDraggingPin({ id: pin.id, x: nx, y: ny });
                      }}
                      onPointerUp={(e) => {
                        if (
                          !pinDragRef.current ||
                          pinDragRef.current.id !== pin.id
                        ) {
                          return;
                        }
                        e.stopPropagation();
                        const finalDrag = pinDragRef.current;
                        pinDragRef.current = null;
                        setDraggingPin(null);
                        if (finalDrag.moved) {
                          socket?.emit('annotation:move', {
                            annotationId: pin.id,
                            x: Number(finalDrag.x.toFixed(4)),
                            y: Number(finalDrag.y.toFixed(4)),
                          });
                        }
                      }}
                      onPointerCancel={() => {
                        pinDragRef.current = null;
                        setDraggingPin(null);
                      }}
                    >
                      <div className="pin-bubble">
                        <div>
                          <strong>
                            [{pin.authorDepartment}] {pin.authorName}
                          </strong>
                          <span>{pin.data?.text}</span>
                        </div>
                        {(isHost ||
                          (canAnnotate &&
                            pin.authorDepartment === me.department &&
                            pin.authorName === me.name)) && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon"
                              style={{ width: 22, height: 22 }}
                              onPointerDown={(e) => e.stopPropagation()}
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
                      <span className="pin-anchor-dot" aria-hidden="true" />
                    </div>
                  );
                })}

              {pendingPin && (
                <div
                  className="pin-marker"
                  style={{
                    left: `${Math.min(82, Math.max(18, pendingPin.x * 100))}%`,
                    top: `${pendingPin.y * 100}%`,
                    transform:
                      pendingPin.y < 0.16
                        ? 'translate(-50%, 8px)'
                        : 'translate(-50%, -100%)',
                    zIndex: 20,
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onPointerMove={(e) => e.stopPropagation()}
                  onPointerUp={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                >
                  <form
                    onSubmit={submitPin}
                    style={{
                      background: '#fff',
                      border: '1.5px solid var(--accent)',
                      borderRadius: 10,
                      padding: 8,
                      boxShadow: 'var(--shadow-md)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      width: 260,
                    }}
                  >
                    <input
                      id="input-pin-comment"
                      className="input"
                      style={{
                        padding: '6px 8px',
                        fontSize: 13,
                        userSelect: 'text',
                        WebkitUserSelect: 'text',
                      }}
                      autoFocus
                      placeholder="輸入此處討論意見..."
                      value={pinText}
                      onChange={(e) => setPinText(e.target.value)}
                    />
                    <button
                      id="btn-submit-pin"
                      type="submit"
                      className="btn btn-primary btn-sm"
                    >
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

      {/* Cloud Co-Editing Embed Modal (Google Docs / Sheets / Slides / MS 365) */}
      {embedModalOpen && (
        <div className="modal-backdrop" onClick={() => setEmbedModalOpen(false)}>
          <div
            className="modal-card"
            style={{ maxWidth: 520 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Globe size={17} color="var(--accent)" />
                嵌入 Google／雲端 Office 多人共編
              </h2>
              <button
                type="button"
                className="btn btn-sm btn-ghost btn-icon"
                onClick={() => setEmbedModalOpen(false)}
                aria-label="關閉"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleAddCloudEmbed}>
              <div className="modal-body">
                <div>
                  <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-secondary)', marginBottom: 6 }}>
                    快速建立空白共編檔案（新分頁開啟後按「共用」貼回下方）
                  </div>
                  <div className="cloud-quick-links">
                    <a
                      className="cloud-quick-link"
                      href="https://docs.new"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <FileText size={18} color="#2563eb" />
                      <span>開新 Word</span>
                      <small>
                        docs.new <ExternalLink size={9} />
                      </small>
                    </a>
                    <a
                      className="cloud-quick-link"
                      href="https://sheets.new"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <FileSpreadsheet size={18} color="#15803d" />
                      <span>開新 Excel</span>
                      <small>
                        sheets.new <ExternalLink size={9} />
                      </small>
                    </a>
                    <a
                      className="cloud-quick-link"
                      href="https://slides.new"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <Presentation size={18} color="#b45309" />
                      <span>開新 PPT</span>
                      <small>
                        slides.new <ExternalLink size={9} />
                      </small>
                    </a>
                  </div>
                </div>

                <div className="field">
                  <label htmlFor="input-cloud-embed-url">共用連結（Google 文件／試算表／簡報／OneDrive）</label>
                  <input
                    id="input-cloud-embed-url"
                    className="input"
                    type="url"
                    required
                    autoFocus
                    placeholder="https://docs.google.com/spreadsheets/d/..."
                    value={embedUrl}
                    onChange={(e) => setEmbedUrl(e.target.value)}
                  />
                  {(() => {
                    const detected = detectCloudLinkPreview(embedUrl);
                    if (!detected) return null;
                    return (
                      <div
                        style={{
                          marginTop: 6,
                          fontSize: 12,
                          fontWeight: 700,
                          color: detected.color,
                        }}
                      >
                        ✓ {detected.label}
                      </div>
                    );
                  })()}
                </div>

                <div className="field">
                  <label htmlFor="input-cloud-embed-title">文件顯示名稱（選填）</label>
                  <input
                    id="input-cloud-embed-title"
                    className="input"
                    placeholder="例如：Q4 工程進度表、規格書定稿（留空會自動帶入）"
                    value={embedTitle}
                    onChange={(e) => setEmbedTitle(e.target.value)}
                  />
                </div>

                <div
                  style={{
                    fontSize: 12,
                    lineHeight: 1.6,
                    color: 'var(--ink-secondary)',
                    background: 'var(--bg-subtle)',
                    padding: '10px 12px',
                    borderRadius: 8,
                  }}
                >
                  <strong>多人即時編輯小提醒：</strong>
                  <br />
                  1. 在 Google 雲端硬碟可直接打開 <code>.docx</code>、<code>.xlsx</code>、<code>.pptx</code> 或新建 Google 文件。
                  <br />
                  2. 點右上角「共用」→ 改為「<strong>知道連結的使用者 → 編輯者</strong>」→ 複製連結貼到上方。
                  <br />
                  3. 貼上後全房會立即同步切換到該編輯畫面，改完內容會直接存在雲端硬碟，不怕遺失！
                </div>
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  className="btn"
                  onClick={() => setEmbedModalOpen(false)}
                >
                  取消
                </button>
                <button
                  id="btn-submit-cloud-embed"
                  type="submit"
                  className="btn btn-primary"
                  disabled={addingEmbed || !embedUrl.trim()}
                >
                  <Globe size={14} /> {addingEmbed ? '同步嵌入中...' : '嵌入並同步至全房'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
