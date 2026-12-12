import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { demoPath } from './demo-document.js';

const asset = path => new URL(path, document.baseURI).href;

export const markUrl = asset('mark.svg');
export const pdfWorker = workerUrl;
export const pdfOptions = {
  cMapUrl: asset('runtime/cmaps/'),
  cMapPacked: true,
  standardFontDataUrl: asset('runtime/standard_fonts/'),
  wasmUrl: asset('runtime/wasm/'),
};

export function demoAsset() {
  return { url: asset(demoPath) };
}

export function demoReading() {
  return null;
}

export const fallbackOcr = null;

export function ocrAssets(languages) {
  return {
    languages,
    options: {
      workerPath: asset('runtime/ocr/worker.min.js'),
      langPath: asset('runtime/ocr/langs'),
      corePath: asset('runtime/ocr'),
    },
  };
}
