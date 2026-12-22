import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const OFFICE_PDF_CONVERT_MAX_BYTES = 15 * 1024 * 1024; // 15 MB safety cap for 512MB RAM cloud free tier
const CONVERT_TIMEOUT_MS = 45_000;

// Clean any orphaned LibreOffice temp folders left behind by previous crashes
try {
  for (const name of fs.readdirSync(os.tmpdir())) {
    if (name.startsWith('docmeet-lo-') || name.startsWith('docmeet-pdf-')) {
      fs.rmSync(path.join(os.tmpdir(), name), { recursive: true, force: true });
    }
  }
} catch {
  // ignore
}

const WORD_PPT_EXTS = new Set(['.doc', '.docx', '.ppt', '.pptx']);
const EXCEL_EXTS = new Set(['.xlsx', '.xls', '.csv']);

export function getFileExt(filename = '') {
  return path.extname(filename).toLowerCase();
}

export function isWordOrPptFile(originalName = '', mimeType = '') {
  const ext = getFileExt(originalName);
  if (WORD_PPT_EXTS.has(ext)) return true;
  return [
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ].includes(mimeType);
}

export function isExcelFile(originalName = '', mimeType = '') {
  const ext = getFileExt(originalName);
  if (EXCEL_EXTS.has(ext)) return true;
  return [
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel',
    'text/csv',
    'application/csv',
  ].includes(mimeType);
}

export function resolveSpreadsheetMime(originalName = '', mimeType = '') {
  const ext = getFileExt(originalName);
  if (ext === '.csv') return 'text/csv';
  if (ext === '.xls') return 'application/vnd.ms-excel';
  if (ext === '.xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  return mimeType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
}

// Single-concurrency FIFO queue so only one LibreOffice conversion runs at a time
let queueTail = Promise.resolve();

function enqueueConversion(fn) {
  const run = queueTail.then(fn, fn);
  queueTail = run.catch(() => {});
  return run;
}

async function findSofficeBinary() {
  for (const bin of ['soffice', 'libreoffice']) {
    try {
      await execFileAsync(bin, ['--version'], { timeout: 5000 });
      return bin;
    } catch {
      // try next
    }
  }
  return null;
}

/**
 * Converts a Word or PowerPoint file into a PDF in `outputDir` using LibreOffice headless.
 * Removes the original temp source file after conversion completes or fails.
 */
export function convertOfficeToPdf(inputPath, outputDir) {
  return enqueueConversion(async () => {
    const stat = fs.statSync(inputPath);
    if (stat.size > OFFICE_PDF_CONVERT_MAX_BYTES) {
      fs.rmSync(inputPath, { force: true });
      throw new Error(
        'Word／PPT 自動轉 PDF 單檔上限為 15 MB（避免雲端主機記憶體不足），較大簡報請先於電腦「另存為 PDF」後再上傳。',
      );
    }

    const bin = await findSofficeBinary();
    if (!bin) {
      fs.rmSync(inputPath, { force: true });
      throw new Error(
        '目前環境尚未安裝 LibreOffice 轉檔引擎（Render Docker 雲端環境已自動內建；若在本機執行請先安裝 LibreOffice 或另存為 PDF 上傳）。',
      );
    }

    const profileDir = path.join(os.tmpdir(), `docmeet-lo-${crypto.randomUUID()}`);
    const outTmpDir = path.join(os.tmpdir(), `docmeet-pdf-${crypto.randomUUID()}`);
    fs.mkdirSync(profileDir, { recursive: true });
    fs.mkdirSync(outTmpDir, { recursive: true });

    try {
      await execFileAsync(
        bin,
        [
          '--headless',
          '--nologo',
          '--nodefault',
          '--nofirststartwizard',
          `-env:UserInstallation=file://${profileDir}`,
          '--convert-to',
          'pdf',
          '--outdir',
          outTmpDir,
          inputPath,
        ],
        {
          timeout: CONVERT_TIMEOUT_MS,
          maxBuffer: 10 * 1024 * 1024,
        },
      );

      const produced = fs
        .readdirSync(outTmpDir)
        .find((f) => f.toLowerCase().endsWith('.pdf'));
      if (!produced) {
        throw new Error('Office 轉檔未產出 PDF，請確認檔案未受密碼保護或損毀。');
      }

      const finalPdfPath = path.join(outputDir, `${crypto.randomUUID()}.pdf`);
      fs.copyFileSync(path.join(outTmpDir, produced), finalPdfPath);
      const pdfStat = fs.statSync(finalPdfPath);

      return {
        filePath: finalPdfPath,
        size: pdfStat.size,
      };
    } catch (err) {
      if (err?.killed || err?.signal === 'SIGTERM') {
        throw new Error('檔案轉檔逾時（超過 45 秒），建議先在電腦另存為 PDF 再上傳。');
      }
      throw new Error(err?.message || 'Word／PPT 轉檔 PDF 失敗。');
    } finally {
      fs.rmSync(inputPath, { force: true });
      fs.rmSync(profileDir, { recursive: true, force: true });
      fs.rmSync(outTmpDir, { recursive: true, force: true });
    }
  });
}
