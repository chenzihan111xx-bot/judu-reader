import 'pdfjs-dist/legacy/build/pdf.worker.min.mjs';
import createTesseractCore from 'tesseract.js-core/tesseract-core-lstm.js';
import { gunzipSync } from 'fflate';
import { readBytes } from './file-bytes.js';

const data = JSON.parse(document.getElementById('judu-assets').textContent);
document.getElementById('judu-assets').remove();

function bytes(name) {
  const encoded = data[name];
  if (!encoded) throw new Error('Missing embedded asset: ' + name);
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(encoded);
  const binary = atob(encoded);
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

function objectUrl(name, type) {
  return URL.createObjectURL(new Blob([bytes(name)], { type }));
}

export const markUrl = 'data:image/svg+xml;base64,' + data['mark.svg'];
export const pdfWorker = null;

class EmbeddedCMap {
  async fetch({ name }) {
    return { cMapData: bytes('cmaps/' + name + '.bcmap'), isCompressed: true };
  }
}

class EmbeddedStandardFont {
  async fetch({ filename }) {
    return bytes('standard_fonts/' + filename);
  }
}

class EmbeddedWasm {
  async fetch({ filename }) {
    return bytes('wasm/' + filename);
  }
}

export const pdfOptions = {
  useWorkerFetch: false,
  CMapReaderFactory: EmbeddedCMap,
  StandardFontDataFactory: EmbeddedStandardFont,
  WasmFactory: EmbeddedWasm,
};

export function demoAsset() {
  const file = new Blob([bytes('demo.pdf')], { type: 'application/pdf' });
  return { file };
}

export function demoReading() {
  return data.demoReading;
}

let embeddedOcr;
const modelBase = 'https://judu-offline.invalid/models';
const coreScript = 'ocr/tesseract-core-lstm.js';
const coreBinary = 'ocr/tesseract-core-lstm.wasm';

function prepareOcr() {
  const modelUrls = {};
  for (const name of ['chi_sim', 'chi_tra', 'eng']) {
    const model = name + '.traineddata.gz';
    modelUrls[modelBase + '/' + model] = objectUrl('ocr/langs/' + model, 'application/octet-stream');
  }

  const loader = [
    'const juduModels = ' + JSON.stringify(modelUrls) + ';',
    'const originalFetch = self.fetch.bind(self);',
    'self.fetch = (path, options) => originalFetch(juduModels[path] ?? path, options);',
    '\n',
  ].join('\n');
  const wasmUrl = objectUrl(coreBinary, 'application/wasm');
  const coreLoader = [
    '\nconst juduCoreFactory = TesseractCore;',
    'globalThis.TesseractCore = options => fetch(' + JSON.stringify(wasmUrl) + ')',
    '  .then(response => response.arrayBuffer())',
    '  .then(wasmBinary => juduCoreFactory({ ...options, wasmBinary }));',
  ].join('\n');

  return {
    workerPath: URL.createObjectURL(new Blob(
      [loader, bytes('ocr/worker.min.js')], { type: 'text/javascript' },
    )),
    langPath: modelBase,
    corePath: URL.createObjectURL(new Blob(
      [bytes(coreScript), coreLoader], { type: 'text/javascript' },
    )) + '#core.js',
    cacheMethod: 'none',
  };
}

export function ocrAssets(languages) {
  embeddedOcr ??= prepareOcr();
  return { languages, options: embeddedOcr };
}

export async function fallbackOcr(languages, signal) {
  const core = await createTesseractCore({ wasmBinary: bytes(coreBinary) });
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  for (const code of languages) {
    core.FS.writeFile('/' + code + '.traineddata', gunzipSync(bytes('ocr/langs/' + code + '.traineddata.gz')));
  }

  const api = new core.TessBaseAPI();
  try {
    if (api.Init(null, languages.join('+'), 1) === -1) throw new Error('OCR initialization failed.');
  } catch (error) {
    api.delete();
    throw error;
  }

  let active = true;
  return {
    async setParameters(parameters) {
      for (const [name, value] of Object.entries(parameters)) api.SetVariable(name, String(value));
    },
    async recognize(canvas) {
      const image = await new Promise((resolve, reject) => {
        canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('无法转换扫描页图像。')), 'image/png');
      });
      const imageBytes = await readBytes(image);
      if (!active || signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      core.FS.writeFile('/input', imageBytes);
      try {
        if (api.SetImageFile(1, 0) === 1) throw new Error('无法读取扫描页图像。');
        api.Recognize(null);
        return { data: { text: api.GetUTF8Text(), tsv: api.GetTSVText() } };
      } finally {
        api.Clear();
        core.FS.unlink('/input');
      }
    },
    async terminate() {
      if (!active) return;
      active = false;
      api.End();
      api.delete();
    },
  };
}
