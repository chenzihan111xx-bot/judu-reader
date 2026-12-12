import { cp, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const assets = join(root, 'public', 'runtime');
await mkdir(join(assets, 'ocr', 'langs'), { recursive: true });

const files = {
  'pdfjs-dist/cmaps': 'cmaps',
  'pdfjs-dist/standard_fonts': 'standard_fonts',
  'pdfjs-dist/wasm': 'wasm',
  'tesseract.js/dist/worker.min.js': 'ocr/worker.min.js',
  'tesseract.js/dist/worker.min.js.LICENSE.txt': 'ocr/worker.min.js.LICENSE.txt',
  'tesseract.js-core/tesseract-core-lstm.wasm.js': 'ocr/tesseract-core-lstm.wasm.js',
  'tesseract.js-core/tesseract-core-simd-lstm.wasm.js': 'ocr/tesseract-core-simd-lstm.wasm.js',
  'tesseract.js-core/LICENSE': 'ocr/LICENSE',
};

for (const language of ['eng', 'chi_sim', 'chi_tra']) {
  const file = `${language}.traineddata.gz`;
  files[`@tesseract.js-data/${language}/4.0.0_best_int/${file}`] = `ocr/langs/${file}`;
}

await Promise.all(
  Object.entries(files).map(([source, target]) =>
    cp(join(root, 'node_modules', source), join(assets, target), { recursive: true })
  )
);

await import('./create-demo.mjs');
