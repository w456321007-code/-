import { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { Download, Search, Sheet } from 'lucide-react';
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

  const merges = new Map(); // "r:c" -> { rowSpan, colSpan }
  const skip = new Set(); // "r:c" covered by a merge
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

export default function ExcelViewer({
  doc,
  token,
  socket,
  activeSheetIndex, // 1-based
  onSheetChange,
  onSheetCount,
  zoom,
}) {
  const [workbook, setWorkbook] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [highlight, setHighlight] = useState(null); // { documentId, sheetIndex, row, col, cellRef, by, color }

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

  // Listen to synced cell/row highlight from room
  useEffect(() => {
    if (!socket) return;
    const onHighlighted = (payload) => {
      if (payload.documentId === doc.id) {
        setHighlight(payload);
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

  const activeHighlight =
    highlight &&
    highlight.documentId === doc.id &&
    Number(highlight.sheetIndex) === safeSheetIdx
      ? highlight
      : null;

  const handleCellClick = (r, c, addr) => {
    socket?.emit('sheet:highlight', {
      documentId: doc.id,
      sheetIndex: safeSheetIdx,
      row: r,
      col: c,
      cellRef: addr,
    });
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
          {activeHighlight && (
            <span
              className="badge"
              style={{
                background: 'var(--accent-soft)',
                color: 'var(--accent)',
                border: '1px solid var(--accent-border)',
              }}
            >
              {activeHighlight.by} 聚焦 {activeHighlight.cellRef}
            </span>
          )}

          <div style={{ position: 'relative', width: 190 }}>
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

          <a
            className="btn btn-sm"
            style={{ textDecoration: 'none' }}
            href={documentFileUrl(doc.id, token)}
            download={doc.original_name}
            title="下載原始試算表"
          >
            <Download size={13} /> 下載原檔
          </a>
        </div>
      </div>

      <div className="excel-scroll">
        {!grid || grid.rows.length === 0 ? (
          <div style={{ padding: 36, textAlign: 'center', color: 'var(--ink-muted)', fontSize: 13.5 }}>
            此工作表目前沒有資料。
          </div>
        ) : (
          <table className="excel-table" style={{ fontSize: `${fontSizePx}px` }}>
            <thead>
              <tr>
                <th className="excel-corner">#</th>
                {Array.from({ length: grid.colCount }).map((_, c) => (
                  <th key={c} className="excel-col-head">
                    {colIndexToLetter(c)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {grid.rows.map((row, r) => {
                const isRowFocused = activeHighlight && activeHighlight.row === r;
                return (
                  <tr key={r} className={isRowFocused ? 'excel-row-focused' : ''}>
                    <td className="excel-row-head">{r + 1}</td>
                    {row.map((cell, c) => {
                      const key = `${r}:${c}`;
                      if (grid.skip.has(key)) return null;
                      const merge = grid.merges.get(key);
                      const isCellFocused =
                        activeHighlight &&
                        activeHighlight.row === r &&
                        activeHighlight.col === c;
                      const isMatch =
                        normalizedQuery &&
                        cell.text &&
                        cell.text.toLowerCase().includes(normalizedQuery);
                      return (
                        <td
                          key={c}
                          rowSpan={merge?.rowSpan}
                          colSpan={merge?.colSpan}
                          className={[
                            cell.isNum ? 'excel-num' : '',
                            isCellFocused ? 'excel-cell-focused' : '',
                            isMatch ? 'excel-cell-match' : '',
                          ]
                            .filter(Boolean)
                            .join(' ')}
                          onClick={() => handleCellClick(r, c, cell.addr)}
                          title={`點擊同步聚焦 ${cell.addr}`}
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
        <span>點擊任一儲存格可同步反白聚焦給全房成員（目前工作表：{activeSheetName}，共 {grid?.totalRows || 0} 列）</span>
        {grid?.truncated && (
          <span style={{ color: 'var(--amber)' }}>
            為維持流暢度，已顯示前 {MAX_ROWS} 列 × {MAX_COLS} 欄
          </span>
        )}
      </div>
    </div>
  );
}
