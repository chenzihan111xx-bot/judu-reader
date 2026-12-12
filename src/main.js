import './style.css';
import './pdf-reading-view.css';
import './reader-fonts.css';
import '@fontsource/arimo/latin-400.css';
import '@fontsource/tinos/latin-400.css';
import 'lxgw-wenkai-lite-webfont/lxgwwenkailite-regular.css';
import arrowUp from 'lucide-static/icons/arrow-up.svg?raw';
import arrowDown from 'lucide-static/icons/arrow-down.svg?raw';
import check from 'lucide-static/icons/check.svg?raw';
import externalLink from 'lucide-static/icons/external-link.svg?raw';
import fileText from 'lucide-static/icons/file-text.svg?raw';
import focus from 'lucide-static/icons/focus.svg?raw';
import download from 'lucide-static/icons/download.svg?raw';
import undo from 'lucide-static/icons/undo-2.svg?raw';
import list from 'lucide-static/icons/list.svg?raw';
import minus from 'lucide-static/icons/minus.svg?raw';
import plus from 'lucide-static/icons/plus.svg?raw';
import scanText from 'lucide-static/icons/scan-text.svg?raw';
import sliders from 'lucide-static/icons/sliders-horizontal.svg?raw';
import upload from 'lucide-static/icons/upload.svg?raw';
import x from 'lucide-static/icons/x.svg?raw';
import { demo, readPdf } from './pdf.js';
import { demoReading, markUrl } from './resources.js';
import { listLibrary, loadFromLibrary, removeFromLibrary, saveToLibrary } from './library.js';
import { createPdfReadingView } from './pdf-reading-view.js';
import { createReadingAi } from './reading-ai.js';
import { createFavorites } from './favorites.js';
import { readingLayoutVersion } from './sentences.js';
import { actionButton, createSidebarDialog } from './sidebar-dialog.js';

const icon = svg => '<span class="icon" aria-hidden="true">' + svg + '</span>';
const app = document.querySelector('#app');
app.innerHTML = [
  '<header class="topbar">',
  '  <div class="brand"><img width="39" height="39" alt=""><strong>聚读</strong></div>',
  '  <div class="top-actions">',
  '    <button class="button button-icon outline-toggle" type="button" id="outline-toggle" aria-controls="sidebar" aria-expanded="false" title="文档与目录" aria-label="文档与目录">' + icon(list) + '</button>',
  '    <button class="button button-icon" type="button" id="settings-toggle" popovertarget="settings" aria-label="阅读设置" title="阅读设置">' + icon(sliders) + '</button>',
  '    <button class="button import" type="button" id="import">' + icon(upload) + '<span>导入 PDF</span></button>',
  '    <input type="file" id="file" accept="application/pdf,.pdf" hidden>',
  '  </div>',
  '</header>',
  '<div class="shell" id="shell">',
  '  <aside class="sidebar" id="sidebar" aria-label="文档和目录">',
  '    <h2 class="side-label">文档</h2>',
  '    <nav class="library" aria-label="已导入的文档" id="library"></nav>',
  '    <div class="favorites-heading"><h2>收藏</h2><button class="button button-icon" id="new-folder" type="button" popovertarget="folder-popover" aria-label="新建收藏夹" title="新建收藏夹">' + icon(plus) + '</button></div>',
  '    <nav class="favorites" id="favorites" aria-label="收藏夹"></nav>',
  '    <h2 class="outline-heading">目录</h2>',
  '    <nav class="outline" aria-label="目录" id="outline"></nav>',
  '    <section class="progress-card" aria-label="阅读进度">',
  '      <div class="progress-label"><span>阅读进度</span><strong id="percent">0%</strong></div>',
  '      <progress id="progress" value="0" max="100" aria-label="阅读进度"></progress>',
  '    </section>',
  '  </aside>',
  '  <button class="outline-backdrop" id="outline-backdrop" type="button" aria-label="关闭目录"></button>',
  '  <main class="workspace" id="workspace">',
  '    <div class="heading-area">',
  '      <div class="heading-row"><h1 id="chapter">开篇</h1><div class="heading-actions">',
  '        <a class="button source-link" id="source-link" target="_blank" rel="noopener" hidden><span>查看原 PDF</span>' + icon(externalLink) + '</a>',
  '      </div></div>',
  '    </div>',
  '    <section class="reading-area" aria-label="原版 PDF 逐句阅读" id="reading-area">',
  '      <div class="reading-panel" id="reading-panel"></div>',
  '      <p class="reader-sr-only" id="sentence" aria-live="polite" aria-atomic="true"></p>',
  '    </section>',
  '    <aside class="reading-ai" id="reading-ai" aria-label="问问 AI" hidden></aside>',
  '    <footer class="reader-footer">',
  '      <div class="footer-inner">',
  '        <button class="button calm focus-toggle" type="button" id="focus" aria-pressed="false" title="收起目录，进入专注模式">' + icon(focus) + '<span>专注模式</span></button>',
  '        <div class="transport" aria-label="逐句导航">',
  '          <button type="button" class="button transport-arrow" id="previous" title="上一句" aria-label="上一句">' + icon(arrowUp) + '</button>',
  '          <div class="counter"><strong id="current">—</strong><span class="counter-divider">/</span><span id="total">—</span></div>',
  '          <button type="button" class="button transport-arrow transport-next" id="next" title="下一句" aria-label="下一句">' + icon(arrowDown) + '</button>',
  '        </div>',
  '        <div class="annotation-actions">',
  '          <button type="button" class="button calm reader-undo" id="undo-mark" aria-label="撤销标注" title="撤销标注" disabled>' + icon(undo) + '</button>',
  '          <button type="button" class="button calm reader-save" id="save-pdf" title="保存带标注的 PDF" disabled>' + icon(download) + '<span>保存 PDF</span></button>',
  '        </div>',
  '      </div>',
  '    </footer>',
  '    <div class="loading-layer" id="loading" hidden>',
  '      <div class="loading-card">',
  '        <div class="loading-icon">' + icon(scanText) + '</div>',
  '        <p class="loading-title" id="loading-title">正在打开 PDF</p>',
  '        <p class="loading-detail" id="loading-detail"></p>',
  '        <progress id="loading-progress" max="1" aria-label="导入进度"></progress>',
  '        <button type="button" class="button calm" id="cancel">取消</button>',
  '      </div>',
  '    </div>',
  '  </main>',
  '</div>',
  '<div class="settings folder-popover" popover id="folder-popover"><form id="folder-form"><label for="folder-name">新建收藏夹</label><input id="folder-name" maxlength="40" required autofocus><button class="button import" type="submit">新建</button></form></div>',
  '<div class="settings" popover id="settings" aria-label="阅读设置">',
  '  <div class="settings-head"><h2>阅读设置</h2><button class="button button-icon close-settings" type="button" popovertarget="settings" popovertargetaction="hide" aria-label="关闭设置">' + icon(x) + '</button></div>',
  '  <div class="setting-block"><label for="reading-mode">阅读模式</label><select id="reading-mode"><option value="day">日间</option><option value="night">夜间</option><option value="eye">护眼</option></select></div>',
  '  <div class="setting-row"><span>页面缩放</span><div class="stepper"><button class="button button-icon" id="smaller" type="button" aria-label="缩小页面">' + icon(minus) + '</button><output id="zoom-size">100%</output><button class="button button-icon" id="larger" type="button" aria-label="放大页面">' + icon(plus) + '</button></div></div>',
  '  <div class="setting-block"><label for="dim">上下文可见度</label><input type="range" id="dim" min="10" max="75" step="5"><div class="range-labels"><span>更淡</span><span>更清晰</span></div></div>',
  '  <div class="setting-block"><label for="font-mode">阅读字体</label><select id="font-mode"><option value="original">原版 PDF 字体</option><option value="custom">自选字体</option></select>',
  '    <div class="reading-fonts" id="reading-fonts" hidden>',
  '      <div><label for="font-chinese">中文字体</label><select id="font-chinese"><option value="yahei">微软雅黑</option><option value="song">宋体</option><option value="kai">楷体</option></select></div>',
  '      <div><label for="font-english">英文字体</label><select id="font-english"><option value="arial">Arial</option><option value="times">Times New Roman</option></select></div>',
  '    </div>',
  '  </div>',
  '  <div class="setting-block"><label for="language">扫描识别语言</label><select id="language"><option value="simplified">简体中文与英文</option><option value="traditional">繁体中文与英文</option><option value="english">英文</option></select><button class="button calm rescan" id="rescan" type="button">' + icon(scanText) + '对当前文档重新 OCR</button></div>',
  '</div>',
  '<div id="drop-layer" class="drop-layer" hidden><div>' + icon(upload) + '<strong>松开鼠标导入 PDF</strong></div></div>',
  '<div id="toast" class="toast" hidden><span id="toast-icon"></span><span id="toast-message" role="status"></span><button type="button" class="button button-icon" id="toast-close" aria-label="关闭通知">' + icon(x) + '</button></div>',
].join('\n');
app.querySelector('.brand img').src = markUrl;

const find = id => document.getElementById(id);
const els = Object.fromEntries([
  'cancel', 'chapter', 'current', 'dim', 'drop-layer', 'file', 'focus', 'font-mode', 'font-chinese', 'font-english', 'import',
  'language', 'larger', 'loading', 'loading-detail', 'loading-progress', 'loading-title', 'next', 'outline', 'outline-backdrop', 'outline-toggle',
  'percent', 'previous', 'progress', 'reading-ai', 'reading-area', 'reading-panel', 'rescan', 'save-pdf', 'sentence', 'settings',
  'shell', 'smaller', 'source-link', 'toast', 'toast-close', 'toast-icon', 'toast-message', 'total', 'undo-mark', 'workspace', 'zoom-size',
  'library', 'reading-fonts', 'reading-mode', 'favorites', 'folder-popover', 'folder-form', 'folder-name',
].map(id => [id, find(id)]));

function storageRead(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function storageWrite(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Reading remains available when browser storage is restricted.
  }
}

const settingsKey = 'judu-settings-v1';
const settings = {
  zoom: 100,
  dim: 35,
  focus: false,
  language: 'simplified',
  readingMode: 'day',
  fontMode: 'original',
  fontChinese: 'yahei',
  fontEnglish: 'arial',
  ...storageRead(settingsKey, {}),
};
let currentDoc;
let currentSource;
let index = 0;
let pending;
let toastTimer;
let dragDepth = 0;
let navigation = 0;
const annotationDrafts = new Map();

const formatNumber = new Intl.NumberFormat('zh-CN');
const trimExtension = filename => filename.replace(/\.pdf$/iu, '');
const positionKey = source => 'judu-position-v3:' + source.key;
const activeKey = 'judu-active-document';
const hiddenDemoKey = 'judu-hide-demo';
const catalog = new Map(storageRead(hiddenDemoKey, false) ? [] : [[demo.key, demo]]);
const sessionDocuments = new Map();
const dialogs = createSidebarDialog();
let sampleReading = demoReading();

function notify(message, success = false, persist = false) {
  window.clearTimeout(toastTimer);
  if (success) {
    els['toast-icon'].innerHTML = icon(check);
  } else {
    els['toast-icon'].innerHTML = icon(fileText);
  }
  els['toast-message'].textContent = message;
  els.toast.hidden = false;
  if (!persist) toastTimer = window.setTimeout(() => { els.toast.hidden = true; }, 6500);
}

let readingReady;
const favorites = createFavorites({
  container: els.favorites,
  dialogs,
  read: () => storageRead('judu-favorites-v1', { folders: [], entries: [] }),
  write: value => storageWrite('judu-favorites-v1', value),
  filename: key => catalog.get(key)?.filename ?? (key === demo.key ? demo.filename : key.replace(/:\d+:\d+$/u, '')),
  notify,
  onRemove: (ids, folder) => pdfView.removeFavorites(ids, folder),
  async onOpen(entry) {
    if (!catalog.has(entry.key)) {
      notify(entry.key === demo.key ? '这条收藏关联的示例已移除。' : '请重新导入这份 PDF 后跳回原文。');
      return;
    }
    if (entry.key !== currentSource?.key) await selectDocument(entry.key);
    else setOutline(false);
    await readingReady;
    if (currentSource?.key === entry.key) await pdfView.jumpToFavorite(entry);
  },
});

els['folder-form'].addEventListener('submit', event => {
  event.preventDefault();
  if (!favorites.newFolder(els['folder-name'].value)) return;
  event.target.reset();
  els['folder-popover'].hidePopover();
});

const ai = createReadingAi(els['reading-ai'], {
  readSettings: () => storageRead('judu-ai-settings-v1', {}),
  saveSettings: value => storageWrite('judu-ai-settings-v1', value),
});
const pdfView = createPdfReadingView({
  panel: els['reading-panel'],
  ai,
  favorites,
  onNavigate: target => goTo(target, false),
  onStep: delta => goTo(index + delta),
  onMarks: (count, undoCount) => {
    els['save-pdf'].disabled = !count;
    els['undo-mark'].disabled = !undoCount;
  },
  readMarks: key => annotationDrafts.get(key) || storageRead('judu-annotations:' + key, []),
  saveMarks: (key, marks) => {
    annotationDrafts.set(key, marks);
    storageWrite('judu-annotations:' + key, marks);
  },
  notify,
});

function applySettings() {
  document.documentElement.dataset.readingMode = settings.readingMode;
  els['reading-mode'].value = settings.readingMode;
  const customFonts = settings.fontMode === 'custom';
  pdfView.setPresentation(settings.zoom / 100, settings.dim / 100,
    customFonts ? { chinese: settings.fontChinese, english: settings.fontEnglish } : null);
  els['font-mode'].value = settings.fontMode;
  els['font-chinese'].value = settings.fontChinese;
  els['font-english'].value = settings.fontEnglish;
  els['reading-fonts'].hidden = !customFonts;
  els['zoom-size'].textContent = settings.zoom + '%';
  els.smaller.disabled = settings.zoom <= 70;
  els.larger.disabled = settings.zoom >= 210;
  els.dim.value = settings.dim;
  els.language.value = settings.language;
  els.shell.classList.toggle('focus-mode', settings.focus);
  els.focus.setAttribute('aria-pressed', String(settings.focus));
  els.focus.setAttribute('aria-label', settings.focus ? '退出专注模式' : '专注模式');
  els.focus.title = settings.focus ? '退出专注模式' : '收起目录，进入专注模式';
  els.focus.querySelector(':scope > span:last-child').textContent = settings.focus ? '退出专注' : '专注模式';
  storageWrite(settingsKey, settings);
}

function setOutline(open) {
  els.shell.classList.toggle('outline-open', open);
  els['outline-toggle'].setAttribute('aria-expanded', String(open));
}

function buildOutline() {
  els.outline.replaceChildren();
  for (const chapter of currentDoc.chapters) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chapter-link';
    button.dataset.chapter = chapter.index;
    button.innerHTML = '<span class="chapter-name"></span><span class="chapter-page"></span>';
    button.querySelector('.chapter-name').textContent = chapter.title;
    button.querySelector('.chapter-page').textContent = chapter.page;
    button.title = chapter.title;
    button.addEventListener('click', () => {
      goTo(chapter.start);
      setOutline(false);
    });
    els.outline.append(button);
  }
}

function showActiveDocument() {
  for (const button of els.library.querySelectorAll('.library-link')) {
    if (button.dataset.key === currentSource?.key) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  }
}

function buildLibrary() {
  const scrollTop = els.library.scrollTop;
  els.library.replaceChildren();
  for (const { key, filename } of catalog.values()) {
    const row = document.createElement('div');
    row.className = 'library-entry';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'library-link';
    button.dataset.key = key;
    button.title = filename;
    button.innerHTML = icon(fileText) + '<span class="doc-name"></span>';
    button.lastElementChild.textContent = trimExtension(filename);
    button.addEventListener('click', () => selectDocument(key));
    const remove = actionButton('×', () => dialogs.confirmRemoval('移除文档',
      '将「' + filename + '」从聚读的文档列表移除？', () => removeDocument(key),
      () => els.library.querySelector('[aria-current]') ?? els.library.querySelector('.library-link') ?? els.import));
    remove.className = 'favorite-row-action library-remove';
    remove.title = '移除文档';
    remove.setAttribute('aria-label', '移除文档：' + filename);
    row.append(button, remove);
    els.library.append(row);
  }
  els.library.scrollTop = scrollTop;
  showActiveDocument();
}

async function selectDocument(key) {
  if (!catalog.has(key)) return;
  const selection = ++navigation;
  pending?.abort();
  pending = null;
  clearLoading();
  setOutline(false);
  els.toast.hidden = true;
  if (key === currentSource?.key) return;

  if (key === demo.key) {
    if (sampleReading) commitDocument(sampleReading, demo);
    else openPdf(demo);
    return;
  }

  try {
    const entry = sessionDocuments.get(key) || await loadFromLibrary(key);
    if (selection !== navigation || !catalog.has(key)) return;
    if (!entry) throw new Error('Document not found in the library.');
    if (entry.reading.layoutVersion === readingLayoutVersion) commitDocument(entry.reading, entry.source);
    else await openPdf(entry.source, { previousReading: entry.reading });
  } catch {
    if (selection === navigation && catalog.has(key)) {
      notify('无法打开书架中的「' + catalog.get(key).filename + '」。请重新导入该 PDF。', false, true);
    }
  }
}

function rememberDocument(source, reading) {
  const { key, filename } = source;
  const metadata = { key, filename, persisted: catalog.get(key)?.persisted ?? false };
  catalog.set(key, metadata);
  const entry = { source, reading };
  sessionDocuments.set(key, entry);
  buildLibrary();
  entry.saved = saveToLibrary(source, reading).then(() => {
    metadata.persisted = true;
    if (sessionDocuments.get(key) === entry) sessionDocuments.delete(key);
    return true;
  }, () => false);
  return entry.saved;
}

async function removeDocument(key) {
  const entry = catalog.get(key);
  if (!entry) return;
  if (pending?.documentKey === key) {
    pending.abort();
    pending = null;
    clearLoading();
  }
  if (key === demo.key) {
    storageWrite(hiddenDemoKey, true);
  } else {
    await sessionDocuments.get(key)?.saved;
    try {
      await removeFromLibrary(key);
    } catch {
      if (entry.persisted) throw new Error('无法移除已保存的文档，请重试。');
    }
    sessionDocuments.delete(key);
  }

  catalog.delete(key);
  buildLibrary();
  favorites.render();
  if (currentSource?.key === key || !currentDoc) {
    setEmpty();
    const next = catalog.keys().next().value;
    if (next && !pending) void selectDocument(next);
  }
  notify('已移除文档', true);
}

function updateReading(follow = true, updatePdf = true) {
  const count = currentDoc.units.length;
  const unit = currentDoc.units[index];
  const section = currentDoc.chapters.find(chapter => chapter.index === unit?.chapter);
  const page = unit?.page || 1;
  els.chapter.textContent = unit?.section || section?.title || currentDoc.title;
  if (currentSource.url) {
    els['source-link'].href = currentSource.url + '#page=' + page;
    els['source-link'].title = '在新标签页打开原 PDF 的第 ' + page + ' 页';
  }
  els.sentence.textContent = unit?.text || '';
  els.previous.disabled = index <= 0;
  els.next.disabled = index >= count - 1;
  if (updatePdf) pdfView.focus(index, follow);
  els.current.textContent = formatNumber.format(count ? index + 1 : 0);
  els.total.textContent = formatNumber.format(count);
  const percentage = count < 2 ? (count ? 100 : 0) : Math.floor(index * 100 / (count - 1));
  els.percent.textContent = percentage + '%';
  els.progress.value = percentage;
  for (const button of els.outline.children) {
    if (Number(button.dataset.chapter) === unit?.chapter) {
      button.setAttribute('aria-current', 'location');
    } else {
      button.removeAttribute('aria-current');
    }
  }
}

function goTo(target, follow = true) {
  if (!currentDoc?.units.length || pending) return;
  const nextIndex = Math.min(Math.max(0, target), currentDoc.units.length - 1);
  if (index === nextIndex) return;
  index = nextIndex;
  storageWrite(positionKey(currentSource), index);
  updateReading(follow);
}

function commitDocument(doc, source, keepProgress = true) {
  const oldSource = currentSource;
  if (!source.url && source.file) {
    try {
      source.url = URL.createObjectURL(source.file);
    } catch {
      // The text remains readable when this browser cannot show a local PDF in a new tab.
    }
  }
  currentDoc = doc;
  currentSource = source;
  const saved = keepProgress ? storageRead(positionKey(source), 0) : 0;
  index = Number.isInteger(saved) ? Math.max(0, Math.min(saved, doc.units.length - 1)) : 0;
  els['source-link'].hidden = !source.url;
  els['reading-panel'].hidden = false;
  els['reading-area'].classList.remove('empty');
  els.rescan.disabled = false;
  storageWrite(activeKey, source.key);
  showActiveDocument();
  buildOutline();
  ai.setDocument(source.key);
  updateReading(true, false);
  readingReady = pdfView.open(doc, source, index);
  if (oldSource?.file && oldSource.url && oldSource !== source) {
    URL.revokeObjectURL(oldSource.url);
    delete oldSource.url;
  }
}

function showProgress({ stage, page, total, fraction }) {
  els['loading-title'].textContent = stage === 'ocr' ? '正在识别扫描页' : '正在提取文本';
  els['loading-detail'].textContent = '第 ' + page + ' / ' + total + ' 页' + (stage === 'ocr' ? ' · 在浏览器内识别' : '');
  els['loading-progress'].value = ((page - 1) + fraction) / total;
}

function clearLoading() {
  els.loading.hidden = true;
  els.workspace.removeAttribute('aria-busy');
  els['reading-panel'].inert = false;
}

async function openPdf(source, { forceOcr = false, previousReading } = {}) {
  pending?.abort();
  const controller = Object.assign(new AbortController(), { documentKey: source.key });
  pending = controller;
  els.toast.hidden = true;
  els.loading.hidden = false;
  els.workspace.setAttribute('aria-busy', 'true');
  els['reading-panel'].inert = true;
  els['loading-title'].textContent = '正在打开 PDF';
  els['loading-detail'].textContent = source.filename;
  els['loading-progress'].removeAttribute('value');
  try {
    const result = await readPdf(source, {
      language: settings.language, forceOcr, signal: controller.signal, report: showProgress,
    });
    if (pending !== controller) return;
    if (source.sample) sampleReading = result;
    const previousUnit = previousReading?.units?.[storageRead(positionKey(source), 0)];
    if (previousUnit) {
      const updated = result.units.findIndex(unit => unit.page === previousUnit.page && unit.text === previousUnit.text);
      if (updated >= 0) storageWrite(positionKey(source), updated);
    }
    const saved = source.sample ? null : rememberDocument(source, result);
    commitDocument(result, source, !forceOcr);
    if (forceOcr) storageWrite(positionKey(source), index);
    const persisted = !saved || await saved;
    if (pending !== controller) return;
    if (result.emptyPages.length) {
      const listing = result.emptyPages.length <= 6 ? '第 ' + result.emptyPages.join('、') + ' 页' :
        result.emptyPages.length + ' 页';
      notify(listing + '没有可读文字，可点击「查看原 PDF」核对。');
    } else if (!source.sample || forceOcr) {
      if (persisted) notify(forceOcr ? '重新识别完成' : '已导入 ' + source.filename, true);
      else notify('已导入，本次打开期间可以在左栏切换。当前浏览器未能保存此 PDF。');
    }
  } catch (error) {
    if (pending !== controller || error?.name === 'AbortError') return;
    console.error(error);
    const message = String(error?.message || error);
    const knownError = error?.userMessage || /密码保护|无法启动扫描识别/u.test(message);
    const reason = knownError ? message : error?.name === 'InvalidPDFException'
      ? 'PDF 格式无效或文件不完整。'
      : '请确认文件能在浏览器的 PDF 查看器中打开，再重新导入。';
    notify('未能读取「' + source.filename + '」。' + reason, false, true);
    if (!currentDoc) setEmpty();
  } finally {
    if (pending === controller) {
      pending = null;
      clearLoading();
    }
  }
}

function setEmpty() {
  const source = currentSource;
  pdfView.closeDocument();
  if (source?.file && source.url) {
    URL.revokeObjectURL(source.url);
    delete source.url;
  }
  if (source) storageWrite(activeKey, null);
  currentSource = undefined;
  currentDoc = undefined;
  readingReady = undefined;
  index = 0;
  ai.setDocument(undefined);
  els['reading-ai'].hidden = true;
  els.chapter.textContent = '导入 PDF 开始阅读';
  els.sentence.textContent = '';
  els.current.textContent = '—';
  els.total.textContent = '—';
  els.percent.textContent = '0%';
  els.progress.value = 0;
  els.previous.disabled = true;
  els.next.disabled = true;
  els.rescan.disabled = true;
  els.outline.replaceChildren();
  els['source-link'].hidden = true;
  els['source-link'].removeAttribute('href');
  els['reading-panel'].hidden = true;
  els['reading-area'].classList.add('empty');
}

function acceptFile(file) {
  if (!file) return;
  if (!/\.pdf$/iu.test(file.name) && file.type !== 'application/pdf') {
    notify('请选择一个 PDF 文件。');
    return;
  }
  const key = [file.name, file.size, file.lastModified].join(':');
  navigation++;
  openPdf({
    file,
    key,
    title: trimExtension(file.name),
    filename: file.name,
  });
}

els.import.addEventListener('click', () => els.file.click());
els.file.addEventListener('change', () => {
  acceptFile(els.file.files[0]);
  els.file.value = '';
});
els.cancel.addEventListener('click', () => {
  pending?.abort();
  pending = null;
  clearLoading();
  if (!currentDoc) setEmpty();
});
els['toast-close'].addEventListener('click', () => { els.toast.hidden = true; });
els['outline-toggle'].addEventListener('click', () => {
  if (settings.focus) {
    settings.focus = false;
    applySettings();
  }
  setOutline(!els.shell.classList.contains('outline-open'));
});
els['outline-backdrop'].addEventListener('click', () => setOutline(false));
els.focus.addEventListener('click', () => {
  settings.focus = !settings.focus;
  setOutline(false);
  applySettings();
});
els.previous.addEventListener('click', () => goTo(index - 1));
els.next.addEventListener('click', () => goTo(index + 1));
els.smaller.addEventListener('click', () => {
  settings.zoom = Math.max(70, settings.zoom - 10);
  applySettings();
});
els.larger.addEventListener('click', () => {
  settings.zoom = Math.min(210, settings.zoom + 10);
  applySettings();
});
els.dim.addEventListener('input', () => {
  settings.dim = Number(els.dim.value);
  applySettings();
});
els.language.addEventListener('change', () => {
  settings.language = els.language.value;
  applySettings();
});
for (const [id, key] of [['reading-mode', 'readingMode'], ['font-mode', 'fontMode'], ['font-chinese', 'fontChinese'], ['font-english', 'fontEnglish']]) {
  els[id].addEventListener('change', () => {
    settings[key] = els[id].value;
    applySettings();
  });
}
els.rescan.addEventListener('click', () => {
  if (!currentSource || pending) return;
  els.settings.hidePopover();
  navigation++;
  openPdf(currentSource, { forceOcr: true });
});
els['undo-mark'].addEventListener('click', () => pdfView.undo());
els['save-pdf'].addEventListener('click', async () => {
  els['save-pdf'].disabled = true;
  try {
    await pdfView.exportPdf();
    notify('已生成带标注的 PDF', true);
  } catch (error) {
    console.error(error);
    notify('保存失败，当前标注已保留。请重试。', false, true);
  } finally {
    els['save-pdf'].disabled = !(annotationDrafts.get(currentSource?.key) ||
      storageRead('judu-annotations:' + currentSource?.key, [])).length;
  }
});

const movement = new Map([
  ['ArrowUp', -1], ['ArrowLeft', -1], ['PageUp', -1],
  ['ArrowDown', 1], ['ArrowRight', 1], ['PageDown', 1],
]);
window.addEventListener('keydown', event => {
  if (event.target.closest?.('.favorite-manager')) return;
  if (event.key === 'Escape' && els.shell.classList.contains('outline-open')) setOutline(false);
  if (event.target.closest?.('input, select, textarea, [contenteditable], #settings, .reading-popup, .reading-ai')) return;
  if (event.key === 'Escape') pdfView.closePopup();
  if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'z' && !els['undo-mark'].disabled) {
    event.preventDefault();
    pdfView.undo();
  }
  const delta = movement.get(event.key);
  if (!delta || !currentDoc || pending || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  goTo(index + delta);
});

function hasFiles(event) {
  return Array.from(event.dataTransfer.types).includes('Files');
}

window.addEventListener('dragenter', event => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  dragDepth++;
  els['drop-layer'].hidden = false;
});
window.addEventListener('dragover', event => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
});
window.addEventListener('dragleave', event => {
  if (!hasFiles(event)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) els['drop-layer'].hidden = true;
});
window.addEventListener('drop', event => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  dragDepth = 0;
  els['drop-layer'].hidden = true;
  if (!document.querySelector('.favorite-manager[open]')) acceptFile(event.dataTransfer.files[0]);
});

els.rescan.disabled = true;
els.previous.disabled = true;
els.next.disabled = true;
applySettings();
const lastDocument = storageRead(activeKey, demo.key);
buildLibrary();
favorites.render();
if (!catalog.has(demo.key)) {
  setEmpty();
} else if (sampleReading) {
  commitDocument(sampleReading, demo);
} else {
  openPdf(demo);
}
listLibrary().then(entries => {
  for (const entry of entries) {
    if (!catalog.has(entry.key)) catalog.set(entry.key, { ...entry, persisted: true });
  }
  buildLibrary();
  favorites.render();
  if (navigation === 0 && lastDocument !== demo.key && catalog.has(lastDocument)) {
    selectDocument(lastDocument);
  } else if (navigation === 0 && !catalog.has(demo.key) && !currentSource && catalog.size) {
    selectDocument(catalog.keys().next().value);
  }
}).catch(() => {});
