import { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { Download, Highlighter, Search, Sheet, Trash2, X } from 'lucide-react';
import { documentFileUrl } from '../utils/api.js';

const MAX_ROWS = 800;
const MAX_COLS = 60;

function colIndexToLetter(idx) {
  let n = idx + 1;
  let str = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    str = String.fromCharCode(65 + rem) + str;
    n = Math.floor((n - 1) / 26);
  }
  return str;
}

function parseSheetGrid(ws) {
  if (!ws || !ws['!ref']) {
    return { rows: [], colCount: 0, totalRows: 0, truncated: false, merges: new Map(), skip: new Set() };
  }
  const range = XLSX.utils.decode_range(ws['!ref']);
  const totalRows = range.e.r - range.s.r + 1;
  const rowCount = Math.min(totalRows, MAX_ROWS);
  const colCount = Math.min(range.e.c - range.s.c + 1, MAX_COLS);
  const truncated = totalRows > MAX_ROWS || range.e.c - range.s.c + 1 > MAX_COLS;

  const merges = new Map();
  const skip = new Set();
  for (const m of ws['!merges'] || []) {
    const r0 = m.s.r - range.s.r;
    const c0 = m.s.c - range.s.c;
    const r1 = Math.min(m.e.r - range.s.r, rowCount - 1);
    const c1 = Math.min(m.e.c - range.s.c, colCount - 1);
    if (r0 < 0 || c0 < 0 || r0 >= rowCount || c0 >= colCount) continue;
    const rowSpan = r1 - r0 + 1;
    const colSpan = c1 - c0 + 1;
    if (rowSpan > 1 || colSpan > 1) {
      merges.set(`${r0}:${c0}`, { rowSpan, colSpan });
      for (let r = r0; r <= r1; r += 1) {
        for (let c = c0; c <= c1; c += 1) {
          if (r !== r0 || c !== c0) skip.add(`${r}:${c}`);
        }
      }
    }
  }

  const rows = [];
  for (let r = 0; r < rowCount; r += 1) {
    const rowCells = [];
    for (let c = 0; c < colCount; c += 1) {
      const addr = XLSX.utils.encode_cell({ r: range.s.r + r, c: range.s.c + c });
      const cell = ws[addr];
      const text = cell ? XLSX.utils.format_cell(cell) : '';
      const isNum = Boolean(cell && cell.t === 'n');
      rowCells.push({ text, isNum, addr });
    }
    rows.push(rowCells);
  }

  return { rows, colCount, totalRows, truncated, merges, skip };
}

function selectionCovers(sel, r, c) {
  if (!sel || sel.mode === 'clear') return false;
  if (sel.mode === 'row') {
    const rMin = Math.min(sel.startRow, sel.endRow ?? sel.startRow);
    const rMax = Math.max(sel.startRow, sel.endRow ?? sel.startRow);
    return r >= rMin && r <= rMax;
  }
  if (sel.mode === 'col') {
    const cMin = Math.min(sel.startCol, sel.endCol ?? sel.startCol);
    const cMax = Math.max(sel.startCol, sel.endCol ?? sel.startCol);
    return c >= cMin && c <= cMax;
  }
  const rMin = Math.min(sel.startRow, sel.endRow ?? sel.startRow);
  const rMax = Math.max(sel.startRow, sel.endRow ?? sel.startRow);
  const cMin = Math.min(sel.startCol, sel.endCol ?? sel.startCol);
  const cMax = Math.max(sel.startCol, sel.endCol ?? sel.startCol);
  return r >= rMin && r <= rMax && c >= cMin && c <= cMax;
}

export default function ExcelViewer({
  doc,
  token,
  socket,
  annotations = [],
  canAnnotate = true,
  isHost = false,
  activeSheetIndex, // 1-based
  onSheetChange,
  onSheetCount,
  zoom,
}) {
  const [workbook, setWorkbook] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [highlight, setHighlight] = useState(null);
  const [dragSel, setDragSel] = useState(null);

  const tableRef = useRef(null);
  const isMouseDraggingRef = useRef(false);
  const dragSelRef = useRef(null);
  const didMouseDownRef = useRef(false);

  // Load Excel / CSV file
  useEffect(() => {
    let cancelled = false;
    const abortCtrl = new AbortController();
    setLoading(true);
    setError('');
    setWorkbook(null);

    const url = documentFileUrl(doc.id, token);
    fetch(url, { signal: abortCtrl.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then((buf) => {
        if (cancelled) return;
        const isCsv =
          doc.mime_type === 'text/csv' || doc.original_name.toLowerCase().endsWith('.csv');
        let wb;
        if (isCsv) {
          const text = new TextDecoder('utf-8').decode(buf);
          wb = XLSX.read(text, { type: 'string' });
        } else {
          wb = XLSX.read(new Uint8Array(buf), { type: 'array' });
        }
        setWorkbook(wb);
        onSheetCount?.(Math.max(1, wb.SheetNames?.length || 1));
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled || err?.name === 'AbortError') return;
        setError(err.message || 'Excel 檔案解析失敗');
        setLoading(false);
      });

    return () => {
      cancelled = true;
      abortCtrl.abort();
    };
  }, [doc.id, doc.mime_type, doc.original_name, token, onSheetCount]);

  // Listen to synced cell/row/col/range highlight from room
  useEffect(() => {
    if (!socket) return;
    const onHighlighted = (payload) => {
      if (payload.documentId !== doc.id) return;
      if (payload.mode === 'clear') {
        setHighlight(null);
        return;
      }
      setHighlight(payload);

      // Gently scroll focused cell/row into view when another participant highlights it
      if (payload.socketId !== socket.id && tableRef.current) {
        const targetRow = payload.startRow ?? 0;
        const targetCol = payload.startCol ?? 0;
        const el =
          tableRef.current.querySelector(`[data-rc="${targetRow}:${targetCol}"]`) ||
          tableRef.current.querySelector(`[data-row="${targetRow}"]`);
        el?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
      }
    };
    socket.on('sheet:highlighted', onHighlighted);
    return () => socket.off('sheet:highlighted', onHighlighted);
  }, [socket, doc.id]);

  const sheetNames = workbook?.SheetNames || [];
  const safeSheetIdx = Math.min(Math.max(1, activeSheetIndex || 1), Math.max(1, sheetNames.length));
  const activeSheetName = sheetNames[safeSheetIdx - 1] || '';

  const grid = useMemo(() => {
    if (!workbook || !activeSheetName) return null;
    return parseSheetGrid(workbook.Sheets[activeSheetName]);
  }, [workbook, activeSheetName]);

  const sheetMarks = useMemo(
    () => annotations.filter((a) => a.type === 'sheet-mark'),
    [annotations],
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const matchCount = useMemo(() => {
    if (!grid || !normalizedQuery) return 0;
    let count = 0;
    for (const row of grid.rows) {
      for (const cell of row) {
        if (cell.text && cell.text.toLowerCase().includes(normalizedQuery)) {
          count += 1;
        }
      }
    }
    return count;
  }, [grid, normalizedQuery]);

  const activeHighlight = dragSel
    ? { ...dragSel, documentId: doc.id, sheetIndex: safeSheetIdx }
    : highlight &&
        highlight.documentId === doc.id &&
        Number(highlight.sheetIndex) === safeSheetIdx
      ? highlight
      : null;

  const formatSelectionLabel = (sel) => {
    if (!sel || sel.mode === 'clear') return '';
    if (sel.mode === 'row') {
      const r1 = Math.min(sel.startRow, sel.endRow ?? sel.startRow) + 1;
      const r2 = Math.max(sel.startRow, sel.endRow ?? sel.startRow) + 1;
      return r1 === r2 ? `第 ${r1} 列` : `第 ${r1}～${r2} 列`;
    }
    if (sel.mode === 'col') {
      const c1 = colIndexToLetter(Math.min(sel.startCol, sel.endCol ?? sel.startCol));
      const c2 = colIndexToLetter(Math.max(sel.startCol, sel.endCol ?? sel.startCol));
      return c1 === c2 ? `${c1} 欄` : `${c1}～${c2} 欄`;
    }
    const rMin = Math.min(sel.startRow, sel.endRow ?? sel.startRow);
    const rMax = Math.max(sel.startRow, sel.endRow ?? sel.startRow);
    const cMin = Math.min(sel.startCol, sel.endCol ?? sel.startCol);
    const cMax = Math.max(sel.startCol, sel.endCol ?? sel.startCol);
    const startAddr = `${colIndexToLetter(cMin)}${rMin + 1}`;
    const endAddr = `${colIndexToLetter(cMax)}${rMax + 1}`;
    return startAddr === endAddr ? startAddr : `${startAddr}:${endAddr}`;
  };

  const emitHighlight = (sel) => {
    if (!sel || !canAnnotate) return;
    const normalizedMode =
      sel.mode === 'range' &&
      sel.startRow === (sel.endRow ?? sel.startRow) &&
      sel.startCol === (sel.endCol ?? sel.startCol)
        ? 'cell'
        : sel.mode;
    const normalized = { ...sel, mode: normalizedMode };
    const label = formatSelectionLabel(normalized);
    socket?.emit('sheet:highlight', {
      documentId: doc.id,
      sheetIndex: safeSheetIdx,
      mode: normalized.mode,
      startRow: normalized.startRow,
      startCol: normalized.startCol,
      endRow: normalized.endRow ?? normalized.startRow,
      endCol: normalized.endCol ?? normalized.startCol,
      label,
    });
  };

  const emitHighlightRef = useRef(emitHighlight);
  emitHighlightRef.current = emitHighlight;

  // Finish drag-range selection on global mouseup
  useEffect(() => {
    const onUp = () => {
      if (!isMouseDraggingRef.current) return;
      isMouseDraggingRef.current = false;
      const finalSel = dragSelRef.current;
      dragSelRef.current = null;
      setDragSel(null);
      if (finalSel) {
        emitHighlightRef.current(finalSel);
      }
      // Reset didMouseDown on next tick so trailing click event is ignored
      window.setTimeout(() => {
        didMouseDownRef.current = false;
      }, 0);
    };
    window.addEventListener('mouseup', onUp);
    return () => window.removeEventListener('mouseup', onUp);
  }, []);

  const handleRowHeaderMouseDown = (r, e) => {
    if (e.button !== 0 || !canAnnotate) return;
    didMouseDownRef.current = true;
    isMouseDraggingRef.current = true;
    const next = { mode: 'row', startRow: r, endRow: r, startCol: 0, endCol: 0 };
    dragSelRef.current = next;
    setDragSel(next);
  };

  const handleRowHeaderMouseEnter = (r) => {
    if (!isMouseDraggingRef.current || dragSelRef.current?.mode !== 'row') return;
    const next = { ...dragSelRef.current, endRow: r };
    dragSelRef.current = next;
    setDragSel(next);
  };

  const handleRowHeaderTap = (r) => {
    if (!canAnnotate) return;
    if (didMouseDownRef.current) {
      didMouseDownRef.current = false;
      return;
    }
    emitHighlight({ mode: 'row', startRow: r, endRow: r, startCol: 0, endCol: 0 });
  };

  const handleColHeaderMouseDown = (c, e) => {
    if (e.button !== 0 || !canAnnotate) return;
    didMouseDownRef.current = true;
    isMouseDraggingRef.current = true;
    const next = { mode: 'col', startRow: 0, endRow: 0, startCol: c, endCol: c };
    dragSelRef.current = next;
    setDragSel(next);
  };

  const handleColHeaderMouseEnter = (c) => {
    if (!isMouseDraggingRef.current || dragSelRef.current?.mode !== 'col') return;
    const next = { ...dragSelRef.current, endCol: c };
    dragSelRef.current = next;
    setDragSel(next);
  };

  const handleColHeaderTap = (c) => {
    if (!canAnnotate) return;
    if (didMouseDownRef.current) {
      didMouseDownRef.current = false;
      return;
    }
    emitHighlight({ mode: 'col', startRow: 0, endRow: 0, startCol: c, endCol: c });
  };

  const handleCellMouseDown = (r, c, e) => {
    if (e.button !== 0 || !canAnnotate) return;
    didMouseDownRef.current = true;
    isMouseDraggingRef.current = true;
    const next = { mode: 'range', startRow: r, startCol: c, endRow: r, endCol: c };
    dragSelRef.current = next;
    setDragSel(next);
  };

  const handleCellMouseEnter = (r, c) => {
    if (!isMouseDraggingRef.current || dragSelRef.current?.mode !== 'range') return;
    const next = { ...dragSelRef.current, endRow: r, endCol: c };
    dragSelRef.current = next;
    setDragSel(next);
  };

  const handleCellTap = (r, c) => {
    if (!canAnnotate) return;
    // Handles pure touch taps on tablets cleanly without overwriting desktop drag ranges
    if (didMouseDownRef.current) {
      didMouseDownRef.current = false;
      return;
    }
    emitHighlight({ mode: 'cell', startRow: r, startCol: c, endRow: r, endCol: c });
  };

  const handleClearFocus = () => {
    if (!canAnnotate) return;
    setHighlight(null);
    socket?.emit('sheet:highlight', {
      documentId: doc.id,
      sheetIndex: safeSheetIdx,
      mode: 'clear',
    });
  };

  const handleApplyPersistentMark = (markColor) => {
    if (!canAnnotate || !activeHighlight || activeHighlight.mode === 'clear') return;
    socket?.emit('annotation:add', {
      documentId: doc.id,
      page: safeSheetIdx,
      type: 'sheet-mark',
      data: {
        mode: activeHighlight.mode,
        startRow: activeHighlight.startRow,
        startCol: activeHighlight.startCol,
        endRow: activeHighlight.endRow ?? activeHighlight.startRow,
        endCol: activeHighlight.endCol ?? activeHighlight.startCol,
        color: markColor,
      },
    });
  };

  const handleClearSheetMarks = () => {
    if (!isHost || !sheetMarks.length) return;
    if (!window.confirm('確定要清除目前這個工作表的所有永久反白標記嗎？')) return;
    socket?.emit('annotation:clear', {
      documentId: doc.id,
      page: safeSheetIdx,
    });
  };

  const getPersistentMarkColorHex = (r, c) => {
    for (let i = sheetMarks.length - 1; i >= 0; i -= 1) {
      const m = sheetMarks[i].data;
      if (selectionCovers(m, r, c)) {
        if (m.color === 'none') return '';
        if (m.color === 'green') return '#bbf7d0';
        if (m.color === 'red') return '#fecaca';
        return '#fef08a';
      }
    }
    return '';
  };

  const getPersistentMarkClass = (r, c) => {
    // Latest mark wins; 'none' clears persistent mark for those cells
    for (let i = sheetMarks.length - 1; i >= 0; i -= 1) {
      const m = sheetMarks[i].data;
      if (selectionCovers(m, r, c)) {
        if (m.color === 'none') return '';
        return `excel-mark-${m.color || 'yellow'}`;
      }
    }
    return '';
  };

  const handleExportHighlightedTable = () => {
    if (!grid) return;
    const esc = (s) =>
      String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    const bodyRows = grid.rows
      .map((row, r) => {
        const tds = row
          .map((cell, c) => {
            const key = `${r}:${c}`;
            if (grid.skip.has(key)) return '';
            const merge = grid.merges.get(key);
            const bg = getPersistentMarkColorHex(r, c);
            const attrs = [
              merge?.rowSpan > 1 ? `rowspan="${merge.rowSpan}"` : '',
              merge?.colSpan > 1 ? `colspan="${merge.colSpan}"` : '',
              bg ? `style="background:${bg};"` : '',
            ]
              .filter(Boolean)
              .join(' ');
            return `<td ${attrs}>${esc(cell.text)}</td>`;
          })
          .join('');
        return `<tr><th style="background:#f3f1ec;">${r + 1}</th>${tds}</tr>`;
      })
      .join('\n');
    const headerCells = Array.from({ length: grid.colCount })
      .map((_, c) => `<th style="background:#f3f1ec;">${colIndexToLetter(c)}</th>`)
      .join('');
    const html = `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>${esc(doc.original_name)} - ${esc(activeSheetName)}</title><style>body{font-family:"Noto Sans TC",sans-serif;padding:16px;}table{border-collapse:collapse;font-size:13px;}th,td{border:1px solid #cbd5e1;padding:6px 10px;white-space:nowrap;}</style></head><body><h3>${esc(doc.original_name)} — ${esc(activeSheetName)}（含會議反白標記）</h3><table><thead><tr><th style="background:#e9e6df;">#</th>${headerCells}</tr></thead><tbody>${bodyRows}</tbody></table></body></html>`;
    const blob = new Blob([`\uFEFF${html}`], { type: 'application/vnd.ms-excel;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const baseName = (doc.original_name || 'sheet').replace(/\.[^.]+$/, '');
    a.href = url;
    a.download = `${baseName}-${activeSheetName}-反白紀錄.xls`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  if (loading) {
    return (
      <div className="excel-shell" style={{ alignItems: 'center', justifyContent: 'center', padding: 48 }}>
        <div style={{ fontSize: 14, color: 'var(--ink-secondary)' }}>正在解析 Excel 工作表...</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="excel-shell" style={{ alignItems: 'center', justifyContent: 'center', padding: 48 }}>
        <div className="alert-error">無法開啟試算表：{error}</div>
      </div>
    );
  }

  const fontSizePx = Math.round((13 * zoom) / 100);
  const focusLabel = activeHighlight ? formatSelectionLabel(activeHighlight) : '';

  return (
    <div className="excel-shell">
      <div className="excel-topbar">
        <div className="excel-sheet-tabs" role="tablist">
          {sheetNames.map((name, idx) => (
            <button
              key={name}
              type="button"
              role="tab"
              aria-selected={idx + 1 === safeSheetIdx}
              className={`excel-sheet-tab ${idx + 1 === safeSheetIdx ? 'active' : ''}`}
              onClick={() => onSheetChange?.(idx + 1)}
            >
              <Sheet size={13} /> {name}
            </button>
          ))}
        </div>

        <div className="excel-tools">
          {!canAnnotate && (
            <span className="badge badge-amber" style={{ fontSize: 11.5 }}>
              主持人已鎖定標註
            </span>
          )}

          {activeHighlight && focusLabel && (
            <span className="excel-focus-banner">
              <span>
                {activeHighlight.by ? `${activeHighlight.by} 正在講：` : '已選取：'}
                {focusLabel}
              </span>
              {canAnnotate && (
                <button
                  type="button"
                  onClick={handleClearFocus}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    padding: 0,
                    display: 'inline-flex',
                    color: 'inherit',
                  }}
                  title="取消目前反白聚焦"
                >
                  <X size={13} />
                </button>
              )}
            </span>
          )}

          {/* Persistent highlight mark buttons */}
          {canAnnotate && (
            <div className="toolbar-group" style={{ gap: 4 }} title="將目前選取的列／格永久加上底色反白標記">
              <span style={{ fontSize: 11.5, color: 'var(--ink-muted)', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                <Highlighter size={12} /> 永久反白：
              </span>
              {[
                { id: 'yellow', label: '黃', bg: '#fde047' },
                { id: 'green', label: '綠', bg: '#86efac' },
                { id: 'red', label: '紅', bg: '#fca5a5' },
                { id: 'none', label: '無色', bg: '#ffffff' },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className="btn btn-sm"
                  disabled={!activeHighlight}
                  onClick={() => handleApplyPersistentMark(m.id)}
                  style={{
                    height: 26,
                    padding: '0 8px',
                    fontSize: 11.5,
                    background: m.bg,
                    borderColor: 'rgba(0,0,0,0.16)',
                    color: '#1f2937',
                  }}
                  title={
                    m.id === 'none'
                      ? '移除目前選取列／格的永久反白底色'
                      : `將目前選取的列／格標記為${m.label}色`
                  }
                >
                  {m.label}
                </button>
              ))}
              {isHost && sheetMarks.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm btn-icon"
                  style={{ width: 26, height: 26 }}
                  onClick={handleClearSheetMarks}
                  title="（僅主持人）清除本工作表所有永久反白標記"
                >
                  <Trash2 size={12} />
                </button>
              )}
            </div>
          )}

          <div style={{ position: 'relative', width: 160 }}>
            <Search
              size={13}
              style={{
                position: 'absolute',
                left: 8,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--ink-muted)',
              }}
            />
            <input
              className="input"
              style={{ padding: '5px 8px 5px 26px', fontSize: 12 }}
              placeholder="搜尋表格內容..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          {normalizedQuery && (
            <span className="badge badge-amber">{matchCount} 筆符合</span>
          )}

          {sheetMarks.length > 0 && (
            <button
              type="button"
              className="btn btn-sm btn-soft"
              onClick={handleExportHighlightedTable}
              title="下載保留所有黃／綠／紅永久反白底色的 Excel 檔案"
            >
              <Download size={13} /> 匯出反白表
            </button>
          )}

          <a
            className="btn btn-sm"
            style={{ textDecoration: 'none' }}
            href={documentFileUrl(doc.id, token)}
            download={doc.original_name}
            title="下載原始試算表"
          >
            <Download size={13} /> 原檔
          </a>
        </div>
      </div>

      <div className="excel-scroll">
        {!grid || grid.rows.length === 0 ? (
          <div style={{ padding: 36, textAlign: 'center', color: 'var(--ink-muted)', fontSize: 13.5 }}>
            此工作表目前沒有資料。
          </div>
        ) : (
          <table
            ref={tableRef}
            className={`excel-table ${dragSel ? 'is-dragging' : ''}`}
            style={{ fontSize: `${fontSizePx}px` }}
          >
            <thead>
              <tr>
                <th className="excel-corner">#</th>
                {Array.from({ length: grid.colCount }).map((_, c) => {
                  const colActive =
                    activeHighlight &&
                    activeHighlight.mode !== 'row' &&
                    c >= Math.min(activeHighlight.startCol, activeHighlight.endCol ?? activeHighlight.startCol) &&
                    c <= Math.max(activeHighlight.startCol, activeHighlight.endCol ?? activeHighlight.startCol);
                  return (
                    <th
                      key={c}
                      className={`excel-col-head ${colActive ? 'active' : ''}`}
                      onMouseDown={(e) => handleColHeaderMouseDown(c, e)}
                      onMouseEnter={() => handleColHeaderMouseEnter(c)}
                      onClick={() => handleColHeaderTap(c)}
                      title={`點擊或拖曳反白整欄 ${colIndexToLetter(c)}`}
                    >
                      {colIndexToLetter(c)}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {grid.rows.map((row, r) => {
                const rowActive =
                  activeHighlight &&
                  activeHighlight.mode !== 'col' &&
                  r >= Math.min(activeHighlight.startRow, activeHighlight.endRow ?? activeHighlight.startRow) &&
                  r <= Math.max(activeHighlight.startRow, activeHighlight.endRow ?? activeHighlight.startRow);
                const isSingleCellGuide =
                  activeHighlight &&
                  (activeHighlight.mode === 'cell' || activeHighlight.mode === 'range') &&
                  rowActive;
                return (
                  <tr
                    key={r}
                    data-row={r}
                    className={isSingleCellGuide ? 'excel-row-guide' : ''}
                  >
                    <td
                      className={`excel-row-head ${rowActive ? 'active' : ''}`}
                      onMouseDown={(e) => handleRowHeaderMouseDown(r, e)}
                      onMouseEnter={() => handleRowHeaderMouseEnter(r)}
                      onClick={() => handleRowHeaderTap(r)}
                      title={`點擊或拖曳反白整列（第 ${r + 1} 列）`}
                    >
                      {r + 1}
                    </td>
                    {row.map((cell, c) => {
                      const key = `${r}:${c}`;
                      if (grid.skip.has(key)) return null;
                      const merge = grid.merges.get(key);
                      const isSelected = selectionCovers(activeHighlight, r, c);
                      const isPrimary =
                        activeHighlight &&
                        activeHighlight.mode !== 'row' &&
                        activeHighlight.mode !== 'col' &&
                        activeHighlight.startRow === r &&
                        activeHighlight.startCol === c;
                      const colGuide =
                        activeHighlight &&
                        (activeHighlight.mode === 'cell' || activeHighlight.mode === 'range') &&
                        c >= Math.min(activeHighlight.startCol, activeHighlight.endCol ?? activeHighlight.startCol) &&
                        c <= Math.max(activeHighlight.startCol, activeHighlight.endCol ?? activeHighlight.startCol);
                      const isMatch =
                        normalizedQuery &&
                        cell.text &&
                        cell.text.toLowerCase().includes(normalizedQuery);
                      const markClass = getPersistentMarkClass(r, c);
                      return (
                        <td
                          key={c}
                          data-rc={key}
                          rowSpan={merge?.rowSpan}
                          colSpan={merge?.colSpan}
                          className={[
                            cell.isNum ? 'excel-num' : '',
                            markClass,
                            colGuide && !isSelected ? 'excel-col-guide' : '',
                            isSelected ? 'excel-cell-selected' : '',
                            isPrimary ? 'excel-cell-primary' : '',
                            isMatch ? 'excel-cell-match' : '',
                          ]
                            .filter(Boolean)
                            .join(' ')}
                          onMouseDown={(e) => handleCellMouseDown(r, c, e)}
                          onMouseEnter={() => handleCellMouseEnter(r, c)}
                          onClick={() => handleCellTap(r, c)}
                          title={`點擊反白 ${cell.addr}（按住拖曳可反白多格；點左側列號可反白整列）`}
                        >
                          {cell.text}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="excel-statusbar">
        <span>
          操作提示：點左側<strong>列號</strong>反白整列 · 點上方<strong>欄標</strong>反白整欄 · 點擊或拖曳儲存格反白指定格，全房即時同步（{activeSheetName}，共 {grid?.totalRows || 0} 列）
        </span>
        {grid?.truncated && (
          <span style={{ color: 'var(--amber)' }}>
            為維持流暢度，已顯示前 {MAX_ROWS} 列 × {MAX_COLS} 欄
          </span>
        )}
      </div>
    </div>
  );
}
