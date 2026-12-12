import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { build } from 'vite';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { assembleDocument, pdfLines } from '../src/sentences.js';
import { pageGraphics, visualBlocks } from '../src/page-graphics.js';
import { demoInfo, demoPath } from '../src/demo-document.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const output = resolve(process.argv[2] ?? join(root, 'dist-offline', 'judu-reader.html'));
const html = await readFile(join(root, 'index.html'), 'utf8');
const svg = await readFile(join(root, 'public', 'mark.svg'));
const stylesheets = ['./style.css', './pdf-reading-view.css', './reader-fonts.css'];
const fontSheets = ['@fontsource/arimo/latin-400.css', '@fontsource/tinos/latin-400.css',
  'lxgw-wenkai-lite-webfont/lxgwwenkailite-regular.css'];
async function inlineFontSheet(file) {
  const path = join(root, 'node_modules', file);
  let css = (await readFile(path, 'utf8')).replace(/,\s*url\([^)]*\.woff['"]?\) format\('woff'\)/g, '');
  const assets = await Promise.all([...css.matchAll(/url\(['"]?(\.\/[^)'"\s]+\.woff2)['"]?\)/g)]
    .map(async match => [match[0], await readFile(join(dirname(path), match[1]), 'base64')]));
  for (const [url, data] of assets) css = css.replace(url, 'url(data:font/woff2;base64,' + data + ')');
  return css;
}
const stylesheet = (await Promise.all([
  ...stylesheets.map(file => readFile(join(root, 'src', file), 'utf8')),
  ...fontSheets.map(inlineFontSheet),
])).join('\n');
const demoBytes = await readFile(join(root, 'public', demoPath));
async function compileDemo() {
  const document = await getDocument({
    data: new Uint8Array(demoBytes),
    cMapUrl: join(root, 'public', 'runtime', 'cmaps') + '/',
    cMapPacked: true,
    standardFontDataUrl: join(root, 'public', 'runtime', 'standard_fonts') + '/',
    isEvalSupported: false,
    verbosity: 0,
  }).promise;
  try {
    const pages = [];
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      const viewport = page.getViewport({ scale: 1 });
      const { items } = await page.getTextContent();
      const { width, height } = viewport;
      const lines = pdfLines(items, viewport);
      const blocks = visualBlocks(await pageGraphics(page, viewport), lines, width, height);
      pages.push({ number, lines, width, height, blocks });
      page.cleanup();
    }
    return assembleDocument(pages, {
      ...demoInfo,
      pageCount: document.numPages,
    });
  } finally {
    await document.destroy();
  }
}

const bundle = await build({
  root,
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  plugins: [{
    name: 'judu-offline',
    enforce: 'pre',
    resolveId(id) {
      if (id === './resources.js') return join(root, 'src', 'resources-offline.js');
      if (stylesheets.includes(id) || fontSheets.includes(id)) {
        return '\0judu-offline-css';
      }
    },
    load(id) {
      if (id === '\0judu-offline-css') return 'export {};';
    },
  }],
  build: {
    write: false,
    target: 'es2020',
    lib: { entry: join(root, 'src', 'main.js'), name: 'Judu', formats: ['iife'] },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});

const main = bundle[0].output.find(entry => entry.type === 'chunk' && entry.isEntry);
if (!main) throw new Error('No browser executable was produced.');

const embedded = {
  'mark.svg': svg.toString('base64'),
  'demo.pdf': demoBytes.toString('base64'),
  demoReading: await compileDemo(),
};

for (const directory of ['cmaps', 'standard_fonts', 'wasm']) {
  const path = join(root, 'public', 'runtime', directory);
  for (const file of await readdir(path, { withFileTypes: true })) {
    if (file.isFile() && /\.(?:bcmap|pfb|ttf|wasm)$/iu.test(file.name)) {
      embedded[directory + '/' + file.name] = await readFile(join(path, file.name), 'base64');
    }
  }
}

for (const file of [
  'worker.min.js',
  'langs/chi_sim.traineddata.gz', 'langs/chi_tra.traineddata.gz', 'langs/eng.traineddata.gz',
]) {
  embedded['ocr/' + file] = await readFile(join(root, 'public', 'runtime', 'ocr', file), 'base64');
}
for (const file of ['tesseract-core-lstm.js', 'tesseract-core-lstm.wasm']) {
  embedded['ocr/' + file] = await readFile(join(root, 'node_modules', 'tesseract.js-core', file), 'base64');
}

const licenses = await Promise.all([
  'pdfjs-dist/LICENSE',
  'tesseract.js/LICENSE.md',
  'tesseract.js-core/LICENSE',
  'lucide-static/LICENSE',
  'fflate/LICENSE',
  'pdf-lib/LICENSE.md',
  '@fontsource/arimo/LICENSE',
  '@fontsource/tinos/LICENSE',
  'lxgw-wenkai-lite-webfont/OFL.txt',
].map(file => readFile(join(root, 'node_modules', file), 'utf8')));

const safeScript = main.code.replace(/<\/script/giu, '<\\/script');
const replacement = [
  '<script type="application/json" id="judu-assets">' + JSON.stringify(embedded).replace(/</gu, '\\u003c') + '</script>',
  '<script>' + safeScript + '</script>',
].join('\n');
const file = html
  .replace('href="./mark.svg"', 'href="data:image/svg+xml;base64,' + embedded['mark.svg'] + '"')
  .replace('</head>', () => '  <style>\n' + stylesheet + '\n  </style>\n</head>')
  .replace('    <script type="module" src="/src/main.js"></script>', () => replacement)
  .replace('</body>', '<script type="text/plain" id="judu-licenses">\n' +
    licenses.join('\n\n').replace(/<\/script/giu, '&lt;/script') + '\n</script>\n</body>');

await mkdir(dirname(output), { recursive: true });
await writeFile(output, file);
process.stdout.write(output + ' (' + Buffer.byteLength(file) + ' bytes)\n');
