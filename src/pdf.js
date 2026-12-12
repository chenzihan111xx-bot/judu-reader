import { getDocument, GlobalWorkerOptions, PasswordResponses } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { demoAsset, fallbackOcr, ocrAssets, pdfOptions, pdfWorker } from './resources.js';
import { assembleDocument, ocrLines, pdfLines } from './sentences.js';
import { readBytes } from './file-bytes.js';
import { pageGraphics, scannedRules, visualBlocks } from './page-graphics.js';
import { demoInfo } from './demo-document.js';
import { readingPdfBytes } from './pdf-watermarks.js';

if (pdfWorker) GlobalWorkerOptions.workerSrc = pdfWorker;

export function openPdfDocument(input) {
  return getDocument({ ...input, ...pdfOptions, isEvalSupported: false });
}

export const demo = {
  ...demoInfo,
  ...demoAsset(),
};

const languages = {
  simplified: ['chi_sim', 'eng'],
  traditional: ['chi_tra', 'eng'],
  english: ['eng'],
};

function glyphCount(lines) {
  return lines.reduce((count, line) => count + (line.text.match(/[\p{L}\p{N}]/gu)?.length ?? 0), 0);
}

function assertActive(signal) {
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
}

function interruptible(task, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Cancelled', 'AbortError'));
      return;
    }
    const abort = () => reject(new DOMException('Cancelled', 'AbortError'));
    signal.addEventListener('abort', abort, { once: true });
    task.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

async function startOcr(language, signal, logger) {
  const codes = languages[language] || languages.simplified;
  assertActive(signal);
  let engine;
  let expired = false;
  let deadline;
  try {
    const { createWorker, OEM } = await import('tesseract.js');
    assertActive(signal);
    const assets = ocrAssets(codes);
    const failed = new Promise((_, reject) => {
      deadline = setTimeout(() => reject(new Error('OCR worker startup timed out.')), 10000);
    });
    let rejectWorker;
    const workerError = new Promise((_, reject) => { rejectWorker = reject; });
    const initialization = createWorker(assets.languages, OEM.LSTM_ONLY, {
      ...assets.options,
      workerBlobURL: false,
      logger,
      errorHandler: error => rejectWorker(new Error(String(error))),
    });
    initialization.then(created => {
      if (expired || signal.aborted) return created.terminate();
    }).catch(() => {});
    engine = await interruptible(Promise.race([initialization, failed, workerError]), signal);
  } catch (error) {
    expired = true;
    assertActive(signal);
    if (!fallbackOcr) throw error;
    engine = await fallbackOcr(codes, signal);
  } finally {
    clearTimeout(deadline);
  }

  try {
    await interruptible(engine.setParameters({ tessedit_pageseg_mode: '3', preserve_interword_spaces: '0' }), signal);
    return engine;
  } catch (error) {
    await engine.terminate();
    throw error;
  }
}

export async function readPdf(source, { language, forceOcr, signal, report }) {
  assertActive(signal);
  const input = source.file ? { data: (await readingPdfBytes(await readBytes(source.file), source.file)).slice() } : { url: source.url };
  assertActive(signal);

  const loading = openPdfDocument(input);
  let locked = false;
  let worker;
  let ocrPage = 0;
  let render;
  let ocrCount = 0;
  const emptyPages = [];

  const cancel = () => {
    render?.cancel();
    loading.destroy().catch(() => {});
    worker?.terminate().catch(() => {});
  };
  signal.addEventListener('abort', cancel, { once: true });
  loading.onPassword = (_update, reason) => {
    locked = reason === PasswordResponses.NEED_PASSWORD || reason === PasswordResponses.INCORRECT_PASSWORD;
    loading.destroy().catch(() => {});
  };

  try {
    const pdf = await loading.promise;
    const pages = [];
    for (let number = 1; number <= pdf.numPages; number++) {
      assertActive(signal);
      report({ stage: 'text', page: number, total: pdf.numPages, fraction: 0 });
      const page = await pdf.getPage(number);
      const viewport = page.getViewport({ scale: 1 });
      const content = forceOcr ? null : await page.getTextContent();
      let lines = content ? pdfLines(content.items, viewport) : [];
      const { width, height } = viewport;
      const graphics = await pageGraphics(page, viewport).catch(() => ({
        imageBoxes: [], lines: { horizontal: [], vertical: [] },
      }));
      let recognizedPage = false;
      const glyphs = glyphCount(lines);
      const scan = forceOcr || (glyphs < 35 && (glyphs === 0 || graphics.imageBoxes.some(([x, y, right, bottom]) =>
        (right - x) * (bottom - y) >= width * height * .36)));

      if (scan) {
        ocrPage = number;
        report({ stage: 'ocr', page: number, total: pdf.numPages, fraction: 0 });
        if (!worker) {
          try {
            worker = await startOcr(language, signal, message => {
              if (signal.aborted || message.status !== 'recognizing text') return;
              report({ stage: 'ocr', page: ocrPage, total: pdf.numPages, fraction: message.progress });
            });
          } catch (cause) {
            assertActive(signal);
            throw new Error('无法启动扫描识别。请将 HTML 文件保存到电脑，再用新版 Chrome、Edge 或 Firefox 打开。', { cause });
          }
        }

        const scale = Math.min(3, 2350 / Math.max(viewport.width, viewport.height));
        const scanView = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(scanView.width);
        canvas.height = Math.ceil(scanView.height);
        try {
          render = page.render({ canvas, viewport: scanView });
          await render.promise;
          render = null;
          assertActive(signal);
          const result = await interruptible(worker.recognize(canvas, {}, { text: true, blocks: true }), signal);
          const recognized = ocrLines(result.data);
          if (recognized.length) {
            lines = recognized.map(line => ({
              ...line, x: line.x / scale, end: line.end / scale, y: line.y / scale, height: line.height / scale,
            }));
            recognizedPage = true;
            if (recognized.length >= 3) {
              const rules = scannedRules(canvas, viewport);
              graphics.lines.horizontal.push(...rules.horizontal);
              graphics.lines.vertical.push(...rules.vertical);
            }
          }
          ocrCount++;
        } finally {
          render = null;
          canvas.width = canvas.height = 0;
        }
      }

      const blocks = visualBlocks(graphics, lines, width, height);
      if (!lines.length && !blocks.length) emptyPages.push(number);
      pages.push({ number, lines, width, height, recognizedPage, blocks });
      page.cleanup();
    }

    assertActive(signal);
    return assembleDocument(pages, {
      title: source.title, sample: source.sample, pageCount: pdf.numPages, ocrCount, emptyPages,
    });
  } catch (error) {
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (locked) throw new Error('这份 PDF 有密码保护。请先解锁，再导入阅读器。');
    throw error;
  } finally {
    signal.removeEventListener('abort', cancel);
    await Promise.allSettled([loading.destroy(), worker?.terminate()]);
  }
}
