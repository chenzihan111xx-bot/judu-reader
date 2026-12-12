import { TextLayer } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { openPdfDocument } from './pdf.js';
import { readBytes } from './file-bytes.js';
import { readingPdfBytes } from './pdf-watermarks.js';
import { markColors, quadBounds, splitHighlightQuads, uncoveredHighlightQuads } from './annotation-marks.js';
import { interpolateBands, sentenceBands, sentenceOutline } from './sentence-outline.js';
import { customTextFilter, stylePageText } from './reader-fonts.js';

const svgElement = name => document.createElementNS('http://www.w3.org/2000/svg', name);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const color = kind => 'rgb(' + markColors[kind].map(value => Math.round(value * 255)).join(' ') + ')';

function dist(rect, x, y) {
  const dx = Math.max(rect.left - x, 0, x - rect.right);
  const dy = Math.max(rect.top - y, 0, y - rect.bottom);
  return Math.hypot(dx, dy);
}

function mergeRects(rects) {
  const merged = [];
  for (const current of rects.sort((a, b) => a.top - b.top || a.left - b.left)) {
    const sameLine = merged.find(line => {
      const height = Math.min(line.bottom - line.top, current.bottom - current.top);
      return Math.min(line.bottom, current.bottom) - Math.max(line.top, current.top) > height * .59 &&
        current.left <= line.right + 5 && current.right >= line.left - 5;
    });
    if (sameLine) {
      sameLine.left = Math.min(sameLine.left, current.left);
      sameLine.right = Math.max(sameLine.right, current.right);
      sameLine.top = Math.min(sameLine.top, current.top);
      sameLine.bottom = Math.max(sameLine.bottom, current.bottom);
    } else merged.push({ left: current.left, right: current.right, top: current.top, bottom: current.bottom });
  }
  return merged;
}

function textRects(node, start, end) {
  if (!node || start >= end || end > node.length) return [];
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  return [...range.getClientRects()].filter(rect => rect.width > .25 && rect.height > 1);
}

function anchorsByPage(anchors = []) {
  const pages = new Map();
  for (const anchor of anchors) {
    if (!pages.has(anchor[0])) pages.set(anchor[0], []);
    pages.get(anchor[0]).push(anchor);
  }
  return pages;
}

function unitLocations(unit) {
  return unit.region ? new Map([[unit.page, unit]]) : anchorsByPage(unit.anchors);
}

function readUnitRects(record, anchors = []) {
  if (anchors.region) {
    const bounds = record.element.getBoundingClientRect();
    const [x0, y0, x1, y1] = anchors.region;
    return [{ left: bounds.left + x0 * bounds.width, top: bounds.top + y0 * bounds.height,
      right: bounds.left + x1 * bounds.width, bottom: bounds.top + y1 * bounds.height }];
  }
  if (!record.spans) return [];
  const rects = anchors.flatMap(([, item, start, end]) => textRects(record.spans[item]?.firstChild, start, end));
  return mergeRects(rects);
}

function appendOcrLayer(record, words) {
  const context = document.createElement('canvas').getContext('2d');
  record.layer.classList.add('reader-ocr');
  return words.map(([text, x, y, width, height]) => {
    const span = document.createElement('span');
    const pixels = height * record.viewport.height;
    context.font = pixels + 'px sans-serif';
    span.textContent = text;
    span.style.left = x * 100 + '%';
    span.style.top = y * 100 + '%';
    span.style.fontSize = pixels + 'px';
    span.style.transform = 'scaleX(' + (width * record.viewport.width / Math.max(1, context.measureText(text).width)) + ')';
    record.layer.append(span);
    return span;
  });
}

function svgShape(name, attributes = {}) {
  const shape = svgElement(name);
  for (const [key, value] of Object.entries(attributes)) shape.setAttribute(key, value);
  return shape;
}

function highlightShape(points) {
  const left = Math.min(...points.map(([x]) => x));
  const top = Math.min(...points.map(([, y]) => y));
  const width = Math.max(...points.map(([x]) => x)) - left;
  const height = Math.max(...points.map(([, y]) => y)) - top;
  return svgShape('rect', { x: left, y: top, width, height, rx: Math.min(3, height / 4, width / 2) });
}

function createPageOverlays(viewport, pageNumber) {
  const { width, height } = viewport;
  const svg = attributes => svgShape('svg', { viewBox: '0 0 ' + width + ' ' + height, 'aria-hidden': 'true', ...attributes });
  const highlights = svg({ class: 'reader-highlight-layer', fill: color('highlight') });
  const overlay = svg({ class: 'reader-page-overlay' });
  const maskId = 'reader-mask-' + pageNumber;
  const mask = svgShape('mask', { id: maskId, maskUnits: 'userSpaceOnUse', x: 0, y: 0, width, height });
  const highlightHoles = svgShape('g', { fill: 'black' });
  const guideHole = svgShape('path', { fill: 'black' });
  mask.append(svgShape('rect', { width, height, fill: 'white' }), highlightHoles, guideHole);

  const shadowId = 'reader-shadow-' + pageNumber;
  const filter = svgShape('filter', {
    id: shadowId, filterUnits: 'userSpaceOnUse', x: 0, y: 0, width, height, 'color-interpolation-filters': 'sRGB',
  });
  filter.append(
    svgShape('feGaussianBlur', { in: 'SourceAlpha', stdDeviation: 3.7 }),
    svgShape('feOffset', { dx: 0, dy: 2.4 }),
    svgShape('feComposite', { in2: 'SourceAlpha', operator: 'out', result: 'outerShadow' }),
    svgShape('feFlood', { 'flood-color': '#565656', 'flood-opacity': .32 }),
    svgShape('feComposite', { in2: 'outerShadow', operator: 'in' }),
  );
  const defs = svgShape('defs');
  defs.append(mask, filter);
  const favoriteClip = svgShape('clipPath', { id: 'reader-favorite-clip-' + pageNumber });
  defs.append(favoriteClip);
  const shade = svgShape('rect', { class: 'reader-shade', width, height, mask: 'url(#' + maskId + ')' });
  const shadow = svgShape('path', { fill: 'white', filter: 'url(#' + shadowId + ')' });
  const guide = svgShape('path', { class: 'sentence-guide' });
  const underlines = svgShape('g');
  overlay.append(defs, shade, shadow, guide, underlines);
  return { highlights, overlay, highlightHoles, guideHole, shade, shadow, guide, underlines, favoriteClip };
}

function overlapping(first, second) {
  const [a, b, c, d] = quadBounds([first]);
  const [x, y, right, top] = quadBounds([second]);
  return Math.min(c, right) - Math.max(a, x) > .12 && Math.min(d, top) - Math.max(b, y) > .12;
}

function canvasPatch(record, left, top, width, height, bold = false) {
  const canvas = document.createElement('canvas');
  const source = record.canvas;
  const sx = source.width / record.viewport.width, sy = source.height / record.viewport.height;
  canvas.width = Math.max(1, Math.ceil(width * sx));
  canvas.height = Math.max(1, Math.ceil(height * sy));
  canvas.style.cssText = 'left:' + left + 'px;top:' + top + 'px;width:' + width + 'px;height:' + height + 'px';
  const context = canvas.getContext('2d');
  context.fillStyle = 'white';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, -left * sx, -top * sy);
  if (bold) {
    context.globalCompositeOperation = 'darken';
    context.drawImage(source, -left * sx + .52 * sx, -top * sy);
    context.drawImage(source, -left * sx - .52 * sx, -top * sy);
  }
  return canvas;
}

export function createPdfReadingView({ panel, ai, favorites, onNavigate, onStep, onMarks, readMarks, saveMarks, notify }) {
  const toolbar = document.createElement('div');
  toolbar.className = 'reading-tools';
  toolbar.id = 'reading-tools';
  toolbar.hidden = true;
  toolbar.setAttribute('aria-label', '选区工具');
  toolbar.innerHTML = [
    '<button type="button" data-selection-action="highlight"><i></i>高亮</button>',
    '<button type="button" data-selection-action="comment">评论</button>',
    '<button type="button" data-selection-action="favorite">收藏</button>',
    '<button type="button" data-selection-action="translate">翻译</button>',
    '<button type="button" data-selection-action="ask">问问 AI</button>',
    '<button type="button" data-selection-action="restore" title="清除选中文字的标记">复原</button>',
  ].join('');
  const popup = document.createElement('div');
  popup.className = 'reading-popup';
  popup.hidden = true;
  document.body.append(toolbar, popup);

  let session;
  let selection;
  let popupAnchor;
  let activeRequest;
  let selectionTimer;
  let wheelTime = 0;
  let wheelDistance = 0;
  let touchStart;
  let dragging = false;
  let zoom = 1;
  let dim = .35;
  let fonts = null;
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

  function visibleAnchor(rect) {
    const bounds = panel.getBoundingClientRect();
    return rect.bottom > bounds.top && rect.top < bounds.bottom;
  }

  function place(element, anchor) {
    if (!anchor) return;
    const rect = anchor();
    if (!rect || !visibleAnchor(rect)) {
      element.style.visibility = 'hidden';
      return;
    }
    element.style.visibility = 'visible';
    const width = element.offsetWidth;
    const height = element.offsetHeight;
    const left = clamp((rect.left + rect.right - width) / 2, 8, Math.max(8, innerWidth - width - 8));
    const top = rect.bottom + height + 10 < innerHeight ? rect.bottom + 7 : Math.max(8, rect.top - height - 7);
    element.style.left = left + 'px';
    element.style.top = top + 'px';
  }

  function closePopup() {
    activeRequest?.abort();
    activeRequest = null;
    popup.hidden = true;
    popup.classList.remove('favorite-editor');
    popupAnchor = null;
    popup.replaceChildren();
  }

  function showPopup(title, anchor) {
    closePopup();
    popupAnchor = anchor;
    const head = document.createElement('div');
    head.className = 'reading-popup-heading';
    const label = document.createElement('strong');
    label.textContent = title;
    const close = document.createElement('button');
    close.type = 'button';
    close.setAttribute('aria-label', '关闭');
    close.textContent = '×';
    close.onclick = closePopup;
    head.append(label, close);
    popup.append(head);
    popup.hidden = false;
  }

  function hideSelection() {
    toolbar.hidden = true;
    selection = null;
    document.getSelection()?.removeAllRanges();
  }

  function setMarks(next, saveUndo = true, saved = session?.favorites) {
    if (!session) return;
    if (saveUndo) session.undo.push({ marks: session.marks, favorites: session.favorites });
    if (session.undo.length > 60) session.undo.shift();
    if (next !== session.marks) saveMarks(session.source.key, next);
    if (saved !== session.favorites) favorites.writeDocument(session.source.key, saved);
    session.marks = next;
    session.favorites = saved;
    for (const record of session.rendered) drawMarks(record);
    onMarks(session.marks.length, session.undo.length);
  }

  function undo() {
    const previous = session?.undo.pop();
    if (!previous) return;
    closePopup();
    setMarks(previous.marks, false, previous.favorites);
    notify('已撤销上一次标记操作', true);
  }

  function removeFavorites(ids, folder) {
    if (!session) return;
    const removed = new Set(ids);
    const retained = entry => entry.folder !== folder && !removed.has(entry.id);
    const previous = session.favorites;
    session.favorites = previous.filter(retained);

    // Keep annotation undo history without bringing back items removed in the sidebar.
    let next = { marks: session.marks, favorites: session.favorites };
    const undo = [];
    for (let index = session.undo.length - 1; index >= 0; index--) {
      const snapshot = session.undo[index];
      const kept = snapshot.favorites.filter(retained);
      if (snapshot.marks === next.marks && kept.length === next.favorites.length &&
          kept.every((entry, index) => entry === next.favorites[index])) continue;
      next = { marks: snapshot.marks, favorites: kept };
      undo.push(next);
    }
    session.undo = undo.reverse();
    if (session.favorites.length !== previous.length) {
      closePopup();
      for (const record of session.rendered) drawMarks(record);
    }
    onMarks(session.marks.length, session.undo.length);
  }

  function selectionMarks(selected) {
    const byPage = new Map(selected.regions.map(({ page, quads }) => [page, quads]));
    const touches = (page, quads) => quads.some(quad => byPage.get(page)?.some(other => overlapping(quad, other)));
    const touched = session.marks.filter(mark => touches(mark.page, mark.quads));
    const removedFavorites = session.favorites.filter(entry => entry.regions.some(({ page, quads }) => touches(page, quads)));
    return { byPage, touched, removedFavorites };
  }

  function restore(selected) {
    const { byPage, touched, removedFavorites } = selectionMarks(selected);
    if (!touched.length && !removedFavorites.length) return;
    const groups = new Set(touched.filter(mark => mark.kind !== 'highlight').map(mark => mark.group || mark.id));
    const marks = session.marks.flatMap(mark => {
      if (groups.has(mark.group || mark.id)) return [];
      if (mark.kind !== 'highlight' || !touched.includes(mark)) return [mark];
      const quads = uncoveredHighlightQuads(mark.quads, byPage.get(mark.page));
      return quads.length ? [{ ...mark, quads }] : [];
    });
    setMarks(marks, true, session.favorites.filter(entry => !removedFavorites.includes(entry)));
    notify('选中文字的标记已复原', true);
  }

  function findFavorite(selected, folder) {
    const first = selected.regions[0];
    return session.favorites.find(entry => entry.folder === folder && entry.text === selected.text &&
      entry.regions[0].page === first.page && overlapping(entry.regions[0].quads[0], first.quads[0]));
  }

  function saveFavorite(selected, folder, definition = '', definitionLanguage = 'en') {
    const existing = findFavorite(selected, folder);
    const card = definition ? { definition, definitionLanguage } : {};
    if (existing) {
      if (!definition || (existing.definition === definition && (existing.definitionLanguage ?? 'en') === definitionLanguage)) return false;
      setMarks(session.marks, true, session.favorites.map(entry => entry === existing ? { ...entry, ...card } : entry));
    } else {
      const id = 'favorite-' + Array.from(crypto.getRandomValues(new Uint32Array(3)), n => n.toString(36)).join('-');
      setMarks(session.marks, true, [...session.favorites, {
        id, key: session.source.key, folder, text: selected.text, regions: selected.regions, ...card,
      }]);
    }
    return true;
  }

  function favoriteSelection(selected) {
    showPopup('收藏选中文字', selected.anchor);
    popup.classList.add('favorite-editor');
    const current = session;
    const first = selected.regions[0];
    const record = current.records[first.page - 1];
    const bounds = clientBounds(record, first.quads[0]);
    const term = selected.text.toLowerCase();
    const nearby = bounds && current.byPage.get(first.page)?.find(([index, anchors]) =>
      current.doc.units[index].text.toLowerCase().includes(term) && readUnitRects(record, anchors).some(rect =>
        dist(rect, (bounds.left + bounds.right) / 2, (bounds.top + bounds.bottom) / 2) === 0));
    const context = nearby ? current.doc.units[nearby[0]].text.slice(0, 800) : '';
    const form = document.createElement('form');
    form.className = 'favorite-selection';
    form.innerHTML = [
      '<p class="favorite-selection-term"></p>',
      '<select aria-label="选择收藏夹"></select>',
      '<input type="text" aria-label="收藏夹名称" placeholder="收藏夹名称" maxlength="40">',
      '<label class="favorite-card-choice"><input type="checkbox">保存为单词卡</label>',
      '<div class="favorite-definition" hidden>',
      '  <label for="favorite-definition">英文释义</label>',
      '  <textarea id="favorite-definition" lang="en" rows="3" maxlength="1000" placeholder="输入英文释义"></textarea>',
      '  <button class="definition-generate" type="button">生成英文释义</button>',
      '  <p class="definition-status" role="status"></p>',
      '</div>',
      '<button type="submit">保存收藏</button>',
    ].join('');
    form.querySelector('.favorite-selection-term').textContent = selected.text;
    const select = form.querySelector('select');
    const input = form.querySelector('input[type=text]');
    const card = form.querySelector('input[type=checkbox]');
    const fields = form.querySelector('.favorite-definition');
    const definition = form.querySelector('textarea');
    const generate = form.querySelector('.definition-generate');
    const status = form.querySelector('.definition-status');
    const save = form.querySelector('button[type=submit]');
    for (const folder of favorites.folders()) select.add(new Option(folder.title, folder.id));
    select.add(new Option('新建收藏夹…', 'new'));

    function showCardFields() {
      fields.hidden = !card.checked;
      definition.required = card.checked;
      save.textContent = card.checked ? '保存单词卡' : '保存收藏';
      place(popup, popupAnchor);
    }

    function updateFolder() {
      input.hidden = select.value !== 'new';
      input.required = !input.hidden;
      const existing = findFavorite(selected, select.value);
      if (existing?.definition && !definition.value) {
        card.checked = true;
        definition.value = existing.definition;
      }
      showCardFields();
    }

    function setGenerating(generating) {
      generate.disabled = generating;
      save.disabled = generating;
      definition.readOnly = generating;
    }

    select.onchange = updateFolder;
    card.onchange = () => {
      if (!card.checked) {
        activeRequest?.abort();
        activeRequest = null;
        setGenerating(false);
        status.textContent = '';
      }
      showCardFields();
    };
    generate.onclick = async () => {
      const controller = new AbortController();
      activeRequest = controller;
      setGenerating(true);
      status.textContent = '正在生成英文释义…';
      try {
        const result = await ai.defineWord(selected.text, context, controller.signal);
        if (activeRequest === controller) {
          definition.value = result.slice(0, definition.maxLength);
          status.textContent = '';
        }
      } catch (error) {
        if (activeRequest === controller) {
          status.textContent = error.message;
        }
      } finally {
        if (activeRequest === controller) {
          activeRequest = null;
          setGenerating(false);
          place(popup, popupAnchor);
        }
      }
    };
    form.onsubmit = event => {
      event.preventDefault();
      if (session !== current || save.disabled) return;
      const meaning = card.checked ? definition.value.trim() : '';
      if (card.checked && !meaning) {
        status.textContent = '请输入英文释义。';
        definition.focus();
        return;
      }
      const folder = select.value === 'new' ? favorites.newFolder(input.value) : select.value;
      if (!folder) { input.focus(); return; }
      const existing = findFavorite(selected, folder);
      const language = existing?.definition === meaning ? existing.definitionLanguage : 'en';
      const saved = saveFavorite(selected, folder, meaning, language);
      notify(!saved ? '该收藏夹已有此段文字' : meaning ? '单词卡已保存' : '已收藏', true);
      closePopup();
    };
    popup.append(form);
    updateFolder();
    (input.hidden ? select : input).focus({ preventScroll: true });
  }

  function addMark(kind, selected, text = '') {
    const regions = kind === 'highlight' ? selected.regions.map(({ page, quads }) => {
      const prior = [
        ...(session.records[page - 1]?.pdfHighlights ?? []),
        ...session.marks.filter(mark => mark.page === page && mark.kind === 'highlight').flatMap(mark => mark.quads),
      ];
      return { page, quads: uncoveredHighlightQuads(quads, prior) };
    }).filter(region => region.quads.length) : selected.regions;
    if (!regions.length) return false;
    const id = 'judu-' + Array.from(crypto.getRandomValues(new Uint32Array(3)), n => n.toString(36)).join('-');
    const modified = Date.now();
    setMarks([...session.marks, ...regions.map(({ page, quads }) => ({
      id: id + '-' + page, group: id, kind, page, quads, text, quote: selected.text.slice(0, 280), modified,
    }))]);
    return true;
  }

  function annotationComment(selected, prior) {
    showPopup('评论', selected.anchor);
    const form = document.createElement('form');
    const input = document.createElement('textarea');
    input.placeholder = '写下你的评论';
    input.setAttribute('aria-label', '评论');
    input.maxLength = 2000;
    input.required = true;
    input.rows = 3;
    input.value = prior?.text || '';
    const save = document.createElement('button');
    save.type = 'submit';
    save.textContent = '保存评论';
    form.append(input, save);
    if (prior) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '删除';
      remove.onclick = () => {
        setMarks(session.marks.filter(mark => prior.group ? mark.group !== prior.group : mark.id !== prior.id));
        closePopup();
      };
      form.append(remove);
    }
    form.onsubmit = event => {
      event.preventDefault();
      const text = input.value.trim();
      if (!text) { input.focus(); return; }
      if (prior) setMarks(session.marks.map(mark =>
        (prior.group ? mark.group === prior.group : mark.id === prior.id) ? { ...mark, text, modified: Date.now() } : mark));
      else addMark('underline', selected, text);
      closePopup();
      notify('评论已保存', true);
    };
    popup.append(form);
    place(popup, popupAnchor);
    input.focus({ preventScroll: true });
  }

  async function translation(selected) {
    const current = session;
    showPopup('翻译', selected.anchor);
    const result = document.createElement('p');
    const text = document.createElement('span');
    text.textContent = '正在翻译…';
    result.append(text);
    popup.append(result);
    place(popup, popupAnchor);
    const controller = new AbortController();
    activeRequest = controller;
    try {
      const translated = await ai.translate(selected.text, controller.signal);
      if (activeRequest !== controller || session !== current) return;
      text.textContent = translated;
      const star = document.createElement('button');
      star.type = 'button';
      star.className = 'translation-favorite';
      const folder = favorites.translationFolder();
      let saved = Boolean(folder && findFavorite(selected, folder.id)?.definition);
      const updateStar = () => {
        const label = saved ? '已收藏为单词卡' : '收藏为单词卡';
        star.textContent = saved ? '★' : '☆';
        star.title = saved ? '已存入「' + favorites.translationFolder().title + '」' : label;
        star.setAttribute('aria-label', label);
        star.setAttribute('aria-pressed', String(saved));
        star.setAttribute('aria-disabled', String(saved));
      };
      star.onclick = () => {
        if (saved || session !== current) return;
        const folderId = favorites.useTranslationFolder();
        if (!findFavorite(selected, folderId)?.definition) {
          saveFavorite(selected, folderId, translated, /\p{Script=Han}/u.test(translated) ? 'zh-CN' : 'en');
        }
        saved = true;
        updateStar();
        notify('已存入「' + favorites.translationFolder().title + '」', true);
      };
      updateStar();
      result.append(star);
    } catch (error) {
      if (activeRequest === controller) text.textContent = error.message;
    } finally {
      if (activeRequest === controller) {
        activeRequest = null;
        place(popup, popupAnchor);
      }
    }
  }

  function selectText() {
    if (!session || dragging || popup.contains(document.activeElement)) return;
    const native = document.getSelection();
    const text = native?.toString().replace(/\s+/gu, ' ').trim();
    if (!native?.rangeCount || native.isCollapsed || !text ||
        !panel.contains(native.anchorNode) || !panel.contains(native.focusNode)) {
      toolbar.hidden = true;
      selection = null;
      return;
    }
    const range = native.getRangeAt(0);
    const regions = [];
    for (const record of [...session.rendered].sort((a, b) => a.number - b.number)) {
      if (!record.spans || !range.intersectsNode(record.layer)) continue;
      const rects = [];
      for (const span of record.spans) {
        const node = span.firstChild;
        if (!node?.length || !range.intersectsNode(node)) continue;
        rects.push(...textRects(node, range.startContainer === node ? range.startOffset : 0,
          range.endContainer === node ? range.endOffset : node.length));
      }
      const bounds = record.element.getBoundingClientRect();
      const quads = mergeRects(rects).map(({ left, top, right, bottom }) =>
        [[left, top], [right, top], [left, bottom], [right, bottom]]
          .flatMap(([x, y]) => record.viewport.convertToPdfPoint(x - bounds.left, y - bounds.top)));
      if (quads.length) regions.push({ page: record.number, quads });
    }
    if (!regions.length) return;
    closePopup();
    const last = regions.at(-1);
    const record = session.records[last.page - 1];
    const lastQuad = last.quads.at(-1);
    const anchor = () => clientBounds(record, lastQuad);
    selection = { text, regions, anchor };
    toolbar.hidden = false;
    const { touched, removedFavorites } = selectionMarks(selection);
    toolbar.querySelector('[data-selection-action="restore"]').disabled = !touched.length && !removedFavorites.length;
    place(toolbar, anchor);
  }

  toolbar.addEventListener('pointerdown', event => { if (event.button === 0) event.preventDefault(); });
  toolbar.addEventListener('click', event => {
    const action = event.target.closest('button')?.dataset.selectionAction;
    const selected = selection;
    if (!action || !selected || !session) return;
    hideSelection();
    if (action === 'highlight') {
      notify(addMark('highlight', selected) ? '已添加高亮' : '所选文字已高亮', true);
    } else if (action === 'comment') annotationComment(selected);
    else if (action === 'restore') restore(selected);
    else if (action === 'favorite') favoriteSelection(selected);
    else if (action === 'ask') { closePopup(); ai.ask(selected.text); }
    else translation(selected);
  });

  function viewportPoints(record, quad) {
    return [0, 2, 4, 6].map(i => record.viewport.convertToViewportPoint(quad[i], quad[i + 1]));
  }

  function clientBounds(record, quad) {
    if (!record.viewport || !record.element.isConnected) return null;
    const points = viewportPoints(record, quad);
    const bounds = record.element.getBoundingClientRect();
    const xs = points.map(point => point[0] + bounds.left);
    const ys = points.map(point => point[1] + bounds.top);
    return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
  }

  function drawMarks(record) {
    if (!record.viewport) return;
    const origin = record.element.getBoundingClientRect();
    const { highlights, highlightHoles, underlines, viewport, pins } = record;
    highlights.replaceChildren();
    highlightHoles.replaceChildren();
    underlines.replaceChildren();
    pins.replaceChildren();
    drawFavorites(record);
    for (const quad of record.pdfHighlights ?? []) highlightHoles.append(highlightShape(viewportPoints(record, quad)));
    const covered = [...(record.pdfHighlights ?? [])];
    for (const mark of session.marks.filter(mark => mark.page === record.number)) {
      const isHighlight = mark.kind === 'highlight';
      const quads = isHighlight ? uncoveredHighlightQuads(mark.quads, covered) : mark.quads;
      if (isHighlight) covered.push(...quads);
      for (const [index, quad] of quads.entries()) {
        const points = viewportPoints(record, quad);
        if (isHighlight) {
          const shape = highlightShape(points);
          highlights.append(shape);
          highlightHoles.append(shape.cloneNode());
        } else if (mark.kind === 'underline') {
          underlines.append(svgShape('polyline', { points: points.slice(2).join(' '), fill: 'none',
            stroke: color(mark.kind), 'stroke-width': 2 }));
        }
        if (mark.text && index === quads.length - 1) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'reader-comment-pin';
          button.setAttribute('aria-label', '查看评论');
          button.title = mark.text;
          const bounds = clientBounds(record, quad);
          button.style.left = Math.min(viewport.width - 16, bounds.right - origin.left) + 'px';
          button.style.top = Math.max(0, bounds.bottom - origin.top - 3) + 'px';
          button.textContent = '…';
          button.addEventListener('click', event => {
            event.stopPropagation();
            hideSelection();
            annotationComment({ anchor: () => clientBounds(record, quad) }, mark);
          });
          pins.append(button);
        }
      }
    }
  }

  function drawFavorites(record) {
    const { favoriteClip, favoriteInk, layer, pins, highlightHoles } = record;
    favoriteInk.replaceChildren();
    favoriteClip.replaceChildren();
    const marked = [];
    const stars = [];
    const custom = layer.classList.contains('reader-custom-font');
    for (const entry of session.favorites) {
      for (const region of entry.regions.filter(region => region.page === record.number)) {
        const quads = uncoveredHighlightQuads(region.quads, marked);
        marked.push(...quads);
        for (const quad of quads) {
          const rect = highlightShape(viewportPoints(record, quad));
          highlightHoles.append(rect);
          favoriteClip.append(rect.cloneNode());
          if (!custom) favoriteInk.append(canvasPatch(record, rect.x.baseVal.value, rect.y.baseVal.value,
            rect.width.baseVal.value, rect.height.baseVal.value, true));
        }
        const last = region.quads.at(-1);
        const points = viewportPoints(record, last);
        const x = Math.max(...points.map(point => point[0]));
        const y = Math.min(...points.map(point => point[1]));
        if (stars.some(star => Math.abs(star.x - x) < 2 && Math.abs(star.y - y) < 2)) continue;
        stars.push({ x, y });
        const star = document.createElement('span');
        star.className = 'reader-favorite-star';
        star.setAttribute('aria-label', '已收藏');
        star.textContent = '★';
        star.style.left = Math.min(record.viewport.width - 9, x) + 'px';
        star.style.top = Math.max(0, y - 5) + 'px';
        pins.append(star);
      }
    }
    if (custom && favoriteClip.childElementCount) {
      const copy = layer.cloneNode(true);
      copy.classList.add('reader-favorite-fonts');
      copy.setAttribute('aria-hidden', 'true');
      favoriteInk.append(copy);
    }
  }

  function paintGuide(record, bands) {
    record.guideBands = bands;
    const outline = sentenceOutline(bands);
    for (const path of [record.guideHole, record.shadow, record.guide]) {
      path.setAttribute('d', outline);
    }
  }

  function drawGuide(record, slide = false) {
    if (!record.viewport) return;
    const opacity = session.focusByPage.size ? 1 - dim : 0;
    record.shade.setAttribute('fill-opacity', opacity);
    const anchors = session.focusByPage.get(record.number);
    if (anchors === record.guideAnchors) return;
    if (!record.spans && anchors?.length) return;
    record.guideAnchors = anchors;
    cancelAnimationFrame(record.guideFrame);
    const origin = record.element.getBoundingClientRect();
    const rects = readUnitRects(record, anchors ?? []).map(({ left, top, right, bottom }) => ({
      left: left - origin.left, top: top - origin.top,
      right: right - origin.left, bottom: bottom - origin.top,
    }));
    const target = sentenceBands(rects, record.viewport.width, record.viewport.height);
    const from = record.guideBands;
    if (!slide || reduceMotion.matches || !target.length || !from?.length) {
      paintGuide(record, target);
      return;
    }
    const started = performance.now();
    const duration = 245;
    const advance = time => {
      const progress = clamp((time - started) / duration, 0, 1);
      paintGuide(record, progress === 1 ? target : interpolateBands(from, target, 1 - (1 - progress) ** 3));
      if (progress < 1) record.guideFrame = requestAnimationFrame(advance);
    };
    record.guideFrame = requestAnimationFrame(advance);
  }

  function widthFor(size) {
    return Math.max(160, Math.min(panel.clientWidth - 28, size[0] * 1.52) * zoom);
  }

  function sizeRecord(record) {
    const width = widthFor(record.size);
    record.element.style.width = width + 'px';
    record.element.style.height = width * record.size[1] / record.size[0] + 'px';
  }

  function unload(record) {
    record.serial++;
    cancelAnimationFrame(record.guideFrame);
    record.renderTask?.cancel();
    record.textTask?.cancel();
    record.element.replaceChildren();
    record.spans = null;
    record.loaded = null;
    record.layer = null;
    record.guideAnchors = null;
    record.guideBands = null;
    record.viewport = null;
    session?.rendered.delete(record);
  }

  async function render(record) {
    if (record.loaded) return record.loaded;
    const current = session;
    const serial = ++record.serial;
    record.loaded = (async () => {
      const page = await current.pdf.getPage(record.number);
      if (current !== session || serial !== record.serial) return;
      const full = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: widthFor([full.width, full.height]) / full.width });
      record.size = [full.width, full.height];
      sizeRecord(record);
      const pixelRatio = Math.min(2, devicePixelRatio || 1);
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width * pixelRatio);
      canvas.height = Math.ceil(viewport.height * pixelRatio);
      canvas.setAttribute('aria-hidden', 'true');
      const layer = document.createElement('div');
      layer.className = 'pdf-text-layer';
      const overlays = createPageOverlays(viewport, record.number);
      const pins = document.createElement('div');
      pins.className = 'reader-page-pins';
      const favoriteInk = document.createElement('div');
      favoriteInk.className = 'reader-favorite-ink';
      const photoColors = document.createElement('div');
      photoColors.className = 'reader-photo-colors';
      record.element.style.setProperty('--total-scale-factor', viewport.scale * viewport.userUnit);
      record.element.replaceChildren(canvas, photoColors, favoriteInk, overlays.highlights, layer, overlays.overlay, pins);
      Object.assign(record, { viewport, layer, pins, canvas, favoriteInk, ...overlays });
      favoriteInk.style.clipPath = 'url(#' + overlays.favoriteClip.id + ')';
      current.rendered.add(record);

      const ocr = current.doc.ocrLayers?.[record.number];
      const fontChoice = ocr?.length ? null : fonts;
      const renderOptions = { canvas, viewport, transform: [pixelRatio, 0, 0, pixelRatio, 0, 0] };
      const filter = fontChoice ? customTextFilter(() => record.renderTask) : null;
      record.renderTask = page.render({ ...renderOptions, operationsFilter: filter?.allow });
      let textContent;
      let textReady;
      if (ocr?.length) {
        record.spans = appendOcrLayer(record, ocr);
      } else {
        textReady = (async () => {
          if (fontChoice) textContent = await page.getTextContent();
          if (session !== current || serial !== record.serial) return;
          const textTask = new TextLayer({
            textContentSource: textContent ?? page.streamTextContent(), container: layer, viewport,
          });
          record.textTask = textTask;
          await textTask.render();
          if (session === current && serial === record.serial) record.spans = textTask.textDivs;
        })();
      }
      const nativeNotes = page.getAnnotations({ intent: 'display' }).then(annotations => {
        if (current === session && serial === record.serial) {
          record.pdfHighlights = annotations.filter(annotation => annotation.subtype === 'Highlight')
            .flatMap(annotation => splitHighlightQuads(annotation.quadPoints ?? []));
        }
      }).catch(() => {});
      await Promise.all([record.renderTask.promise, textReady, nativeNotes]);
      if (current !== session || serial !== record.serial) return;
      if (filter?.hasReplacement()) {
        const styled = filter.canStyle() && await stylePageText(record, textContent, fontChoice,
          () => session === current && serial === record.serial);
        if (!styled && session === current && serial === record.serial) {
          record.renderTask = page.render(renderOptions);
          await record.renderTask.promise;
        }
      }
      await document.fonts?.ready;
      if (current === session && serial === record.serial) {
        for (const unit of current.images.get(record.number) ?? []) {
          const [left, top, right, bottom] = unit.region;
          photoColors.append(canvasPatch(record, left * viewport.width, top * viewport.height,
            (right - left) * viewport.width, (bottom - top) * viewport.height));
        }
        drawMarks(record);
        drawGuide(record);
        if (popupAnchor) place(popup, popupAnchor);
      }
    })().catch(error => {
      if (current === session && serial === record.serial) {
        console.error(error);
        record.element.textContent = '无法渲染此页';
      }
    });
    return record.loaded;
  }

  function reveal(rect) {
    if (!rect) return;
    const bounds = panel.getBoundingClientRect();
    const low = bounds.top + 15;
    const high = bounds.bottom - 18;
    if (rect.top >= low && rect.bottom <= high) return;
    session.stepReadyAt = Math.max(session.stepReadyAt, performance.now() + (reduceMotion.matches ? 240 : 460));
    const delta = rect.top < low || rect.height > high - low ? rect.top - low : rect.bottom - high;
    panel.scrollTo({ top: panel.scrollTop + delta, behavior: reduceMotion.matches ? 'auto' : 'smooth' });
  }

  async function focus(index, follow = true, initial = false) {
    if (!session) return;
    const current = session;
    current.index = index;
    current.stepReadyAt = performance.now() + (reduceMotion.matches ? 240 : 280);
    const unit = current.doc.units[index];
    if (!unit) return;
    current.focusByPage = unitLocations(unit);
    for (const record of current.rendered) drawGuide(record, !initial);
    if (!current.pdf || !follow) return;
    const record = current.records[(unit.anchors?.[0]?.[0] || unit.page) - 1];
    if (!record) return;
    const request = {};
    current.revealRequest = request;
    try {
      const rough = record.element.getBoundingClientRect();
      if (!visibleAnchor(rough)) {
        panel.scrollTop += rough.top - panel.getBoundingClientRect().top - 10;
      }
      await render(record);
      if (session !== current || current.revealRequest !== request || index !== current.index) return;
      const rects = readUnitRects(record, current.focusByPage.get(record.number) ?? []);
      if (rects.length) {
        const first = rects[0];
        const bottom = Math.max(...rects.map(rect => rect.bottom));
        const stageTop = panel.getBoundingClientRect().top;
        if (initial && first.top - stageTop > 155) {
          panel.scrollTop += first.top - stageTop - 95;
        } else reveal({ top: first.top, bottom, height: bottom - first.top });
      }
    } finally {
      if (current.revealRequest === request) current.revealRequest = null;
    }
  }

  function panTallUnit(distance) {
    const unit = session.doc.units[session.index];
    const record = unit && session.records[unit.page - 1];
    if (!record?.viewport) return false;
    const rects = readUnitRects(record, session.focusByPage.get(record.number) ?? []);
    if (!rects.length || !rects.some(visibleAnchor)) return false;
    const bounds = panel.getBoundingClientRect();
    const top = Math.min(...rects.map(rect => rect.top));
    const bottom = Math.max(...rects.map(rect => rect.bottom));
    if (bottom - top <= bounds.height - 33) return false;
    const remaining = distance > 0 ? bottom - bounds.bottom + 18 : bounds.top + 15 - top;
    if (remaining <= 1) return false;
    panel.scrollTop += Math.sign(distance) * Math.min(Math.abs(distance), remaining);
    return true;
  }

  function stepFromGesture(distance) {
    if (!session?.pdf || session.revealRequest || performance.now() < session.stepReadyAt) return;
    if (panTallUnit(distance)) return;
    hideSelection();
    closePopup();
    onStep(Math.sign(distance));
  }

  function refreshLayout() {
    if (!session?.records.length) return;
    const current = session;
    const bounds = panel.getBoundingClientRect();
    const anchor = current.records.find(record => record.element.getBoundingClientRect().bottom >= bounds.top + 4);
    const previous = anchor?.element.getBoundingClientRect();
    const fraction = previous ? Math.max(0, (bounds.top - previous.top) / previous.height) : 0;
    const touched = [...current.rendered];
    for (const record of touched) unload(record);
    for (const record of current.records) sizeRecord(record);
    if (anchor) {
      const after = anchor.element.getBoundingClientRect();
      panel.scrollTop += after.top + after.height * fraction - bounds.top;
    }
    for (const record of touched) render(record);
  }

  const observer = new IntersectionObserver(entries => {
    if (!session) return;
    for (const { target, isIntersecting } of entries) {
      const record = session.records[Number(target.dataset.page) - 1];
      if (!record || record.element !== target) continue;
      if (isIntersecting) render(record);
      else if (record.loaded) unload(record);
    }
  }, { root: panel, rootMargin: '640px 0px' });

  if (typeof ResizeObserver !== 'undefined') {
    let width = panel.clientWidth;
    new ResizeObserver(() => {
      if (panel.clientWidth === width) return;
      width = panel.clientWidth;
      refreshLayout();
    }).observe(panel);
  }

  function closeDocument() {
    hideSelection();
    closePopup();
    observer.disconnect();
    const previous = session;
    if (previous) {
      previous.abort.abort();
      for (const record of previous.records) unload(record);
      previous.loading?.destroy().catch(() => {});
    }
    session = undefined;
    panel.replaceChildren();
    onMarks(0, 0);
  }

  async function open(doc, source, index) {
    closeDocument();
    const current = {
      doc, source, index, records: [], rendered: new Set(), focusByPage: new Map(), byPage: new Map(),
      marks: readMarks(source.key), favorites: favorites.readDocument(source.key), images: new Map(),
      undo: [], stepReadyAt: 0, abort: new AbortController(),
    };
    session = current;
    wheelDistance = 0;
    touchStart = undefined;
    for (const [index, unit] of doc.units.entries()) {
      if (unit.kind === 'image') {
        if (!current.images.has(unit.page)) current.images.set(unit.page, []);
        current.images.get(unit.page).push(unit);
      }
      for (const [page, anchors] of unitLocations(unit)) {
        if (!current.byPage.has(page)) current.byPage.set(page, []);
        current.byPage.get(page).push([index, anchors]);
      }
    }
    panel.replaceChildren();
    const status = document.createElement('p');
    status.className = 'reading-page-status';
    status.textContent = '正在打开原版 PDF…';
    panel.append(status);
    try {
      const response = source.file ? null : await fetch(source.url, { signal: current.abort.signal });
      if (response && !response.ok) throw new Error('PDF unavailable');
      current.original = await readBytes(source.file || await response.blob());
      if (current !== session) return;
      const readingBytes = await readingPdfBytes(current.original, source.file);
      if (current !== session) return;
      current.loading = openPdfDocument({ data: readingBytes.slice() });
      current.pdf = await current.loading.promise;
      if (current !== session) return;
      const firstPage = await current.pdf.getPage(1);
      if (current !== session) return;
      const base = firstPage.getViewport({ scale: 1 });
      const fragment = document.createDocumentFragment();
      for (let number = 1; number <= current.pdf.numPages; number++) {
        const element = document.createElement('div');
        element.className = 'reader-pdf-page';
        element.dataset.page = number;
        element.setAttribute('aria-label', 'PDF 第 ' + number + ' 页');
        const record = { element, number, size: doc.pageSizes?.[number - 1] ?? [base.width, base.height], serial: 0 };
        sizeRecord(record);
        current.records.push(record);
        fragment.append(element);
      }
      panel.replaceChildren(fragment);
      for (const record of current.records) observer.observe(record.element);
      onMarks(current.marks.length, 0);
      await focus(current.index, true, true);
    } catch (error) {
      if (current !== session) return;
      console.error(error);
      status.textContent = '无法显示原版 PDF，请重新导入。';
    }
  }

  panel.addEventListener('pointerdown', () => { dragging = true; });
  document.addEventListener('pointerup', () => {
    if (!dragging) return;
    dragging = false;
    requestAnimationFrame(selectText);
  });
  document.addEventListener('pointercancel', () => { dragging = false; });
  document.addEventListener('selectionchange', () => {
    if (dragging) return;
    clearTimeout(selectionTimer);
    selectionTimer = setTimeout(selectText, 80);
  });
  panel.addEventListener('click', event => {
    if (!session || event.detail > 1 || document.getSelection()?.toString().trim() || event.target.closest('button')) return;
    const clickedPage = Number(event.target.closest('.reader-pdf-page')?.dataset.page);
    const clickedRecord = session.records[clickedPage - 1];
    if (clickedRecord?.viewport) {
      for (const mark of session.marks) {
        if (mark.page !== clickedPage || mark.kind !== 'underline' || !mark.text) continue;
        const quad = mark.quads.find(quad => {
          const bounds = clientBounds(clickedRecord, quad);
          return event.clientX >= bounds.left && event.clientX <= bounds.right &&
            Math.abs(event.clientY - bounds.bottom) < 6;
        });
        if (quad) {
          annotationComment({ anchor: () => clientBounds(clickedRecord, quad) }, mark);
          return;
        }
      }
    }
    const record = session.records[(session.doc.units[session.index]?.page ?? 1) - 1];
    if (!record) return;
    const rects = readUnitRects(record, session.focusByPage.get(record.number) ?? []);
    if (rects.length) {
      const top = Math.min(...rects.map(rect => rect.top));
      const bottom = Math.max(...rects.map(rect => rect.bottom));
      if (event.clientY < top) onStep(-1);
      else if (event.clientY > bottom) onStep(1);
    }
  });
  panel.addEventListener('scroll', () => {
    if (selection) place(toolbar, selection.anchor);
    if (popupAnchor) place(popup, popupAnchor);
  }, { passive: true });
  panel.addEventListener('wheel', event => {
    if (!session?.pdf || event.ctrlKey || event.metaKey || event.shiftKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
    event.preventDefault();
    const now = performance.now();
    const distance = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? panel.clientHeight : 1);
    if (now - wheelTime > 155 || Math.sign(distance) !== Math.sign(wheelDistance) ||
        now < session.stepReadyAt || session.revealRequest) wheelDistance = 0;
    wheelTime = now;
    if (now < session.stepReadyAt || session.revealRequest) return;
    if (panTallUnit(distance)) return;
    wheelDistance += distance;
    if (Math.abs(wheelDistance) < 28) return;
    stepFromGesture(wheelDistance);
    wheelDistance = 0;
  }, { passive: false });
  panel.addEventListener('touchstart', event => {
    touchStart = event.touches.length === 1 ? event.touches[0] : undefined;
  }, { passive: true });
  panel.addEventListener('touchcancel', () => { touchStart = undefined; }, { passive: true });
  panel.addEventListener('touchend', event => {
    const start = touchStart;
    touchStart = undefined;
    if (!start || event.touches.length || document.getSelection()?.toString().trim()) return;
    const end = [...event.changedTouches].find(touch => touch.identifier === start.identifier);
    if (!end) return;
    const distance = start.clientY - end.clientY;
    if (Math.abs(distance) >= 32 && Math.abs(distance) > Math.abs(start.clientX - end.clientX)) stepFromGesture(distance);
  }, { passive: true });
  document.addEventListener('pointerdown', event => {
    if (popup.classList.contains('favorite-editor') && event.target.closest('.reading-ai')) return;
    if (!toolbar.contains(event.target) && !popup.contains(event.target) && !panel.contains(event.target)) {
      hideSelection();
      closePopup();
    }
  });

  async function jumpToFavorite(entry) {
    const current = session;
    if (current?.source.key !== entry.key) return;
    const region = entry.regions[0];
    const record = current.records[region.page - 1];
    if (!record) return;
    closePopup();
    hideSelection();
    if (!visibleAnchor(record.element.getBoundingClientRect())) {
      const bounds = panel.getBoundingClientRect();
      panel.scrollTop += record.element.getBoundingClientRect().top - bounds.top;
    }
    await render(record);
    if (session !== current || !record.viewport) return;
    const target = clientBounds(record, region.quads[0]);
    if (!target) return;
    let best;
    let score = Infinity;
    for (const [index, anchors] of current.byPage.get(region.page) ?? []) {
      for (const rect of readUnitRects(record, anchors)) {
        const metric = dist(rect, (target.left + target.right) / 2, (target.top + target.bottom) / 2);
        if (metric < score) { score = metric; best = index; }
      }
    }
    if (best !== undefined) onNavigate(best);
    reveal({ ...target, height: target.bottom - target.top });
  }

  async function exportPdf() {
    const current = session;
    if (!current?.marks.length || !current.original) return;
    const { exportAnnotatedPdf } = await import('./annotation-file.js');
    const output = await exportAnnotatedPdf(current.original, current.marks);
    const blob = new Blob([output], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = current.source.filename.replace(/(?:-已标注)?\.pdf$/iu, '') + '-已标注.pdf';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function setPresentation(nextZoom, nextDim, nextFonts) {
    const changed = zoom !== nextZoom || fonts?.chinese !== nextFonts?.chinese || fonts?.english !== nextFonts?.english;
    zoom = nextZoom;
    dim = nextDim;
    fonts = nextFonts;
    if (changed) {
      hideSelection();
      closePopup();
      refreshLayout();
    } else if (session) for (const record of session.rendered) drawGuide(record);
  }

  return { open, closeDocument, focus, undo, removeFavorites, jumpToFavorite, exportPdf, setPresentation, closePopup };
}
