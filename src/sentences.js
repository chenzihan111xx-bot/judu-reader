const han = /\p{Script=Han}/u;
const eastAsian = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const closing = /[”’」』）》）】〕〉»"\])}]/u;
const opening = /[“‘「『《（【〔〈«(\[{]/u;
const chapterPrefix = /^第[一二三四五六七八九十百\d]+[章节篇部]/u;
const numberedHeading = /^(?:0?[1-9]\s+|\d{1,2}(?:\.\d{1,2})+\s+|\d{1,2}[、.)）]\s*|[一二三四五六七八九十]+、)/u;
const namedHeading = /^(?:引言|前言|绪论|序言|结语|结论|尾声|尾注|启发思考题|参考文献|致谢|附录|abstract|introduction|conclusions?|references|appendix)$/iu;
const caseHeading = /^(?:[起承转合]：|附录\s*[1-4]\s*[：:]|尾注$)/u;
const caseSubheading = /^(?:第[一二三四五六七八九十]阶段[：:]|AI\s*项目的酝酿[：:]|隐性对抗[：:]|提效背后的生存焦虑[：:]|再思考[：:]|大胆的设想[：:]|管理层的讨论[：:]|技术不确定性之争[：:]|(?:印刷行业的“异类”|客服的战略角色与组织痛点|“亮灯接管”与“查漏补缺”的人机工作流边界|被颠覆的\s*KPI\s*与绩效错位|组织与职能重构之争|商业模式之争|决策时刻)$)/u;
const pageMarker = /^(?:第\s*)?\d{1,4}(?:\s*页)?$/u;
const tocHeading = /^(?:目\s*录|(?:table of )?contents)$/iu;
const dottedLeader = /(?:(?:[.．·•・…‧]\s*){3,}|(?:[—–\-‐‑_]\s*){2,})(?:p\.?\s*)?(?:\d{1,4}|[ivxlcdm]{1,8})\s*$/iu;
const standaloneLeader = /^(?:[.\s．·•・…‧—–\-‐‑_]\s*){2,}(?:\d{1,4})?$/u;
const bullet = /^[•●○▪■◆►‣⁃·]\s*/u;
const endsSentence = /[。！？!?…\.](?:[”’」』）》】〕〉"'»)\]}])*$/u;
const needsContinuation = /[，、：；,;:（(【\[—–-]$/u;

export const readingLayoutVersion = 3;

function cleanText(text) {
  return text
    .replace(/[\u00ad\u200b\u200e\u200f]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/(\d)[.．]\s+(?=\d)/gu, '$1.')
    .replace(/(\p{Script=Han}) +(?=\p{Script=Han})/gu, '$1')
    .replace(/ +(?=[，。！？；：、”’」』）》】〕])/gu, '')
    .replace(/(\p{Script=Han}) *([!?])/gu, (_, character, mark) => character + (mark === '!' ? '！' : '？'))
    .replace(/([“‘「『《（【〔]) +/gu, '$1')
    .trim();
}

function betweenFragments(left, right, gap, height) {
  if (/\s$/u.test(left) || /^\s/u.test(right)) return '';
  if (gap < height * 0.12 || opening.test(left.at(-1)) || closing.test(right[0])) return '';
  if (eastAsian.test(left.at(-1)) && eastAsian.test(right[0])) return '';
  if (/^[.,，。！？：；、?!:;%]/u.test(right)) return '';
  return ' ';
}

function joinLines(left, right) {
  if (!left) return right;
  const end = left.at(-1);
  const start = right[0];
  if (end === '-' && /[a-z\d]/i.test(start)) return left + right;
  if (eastAsian.test(end) || eastAsian.test(start) || opening.test(end) || closing.test(start)) {
    return left + right;
  }
  return left + ' ' + right;
}

function median(values, fallback) {
  if (!values.length) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function orderColumns(rows, width) {
  const candidates = [.44, .5, .56].map(fraction => {
    const split = width * fraction;
    const paired = rows.filter(cells => cells.some(line =>
      line.end <= split && line.end - line.x >= width * .17 && line.text.length >= 12
    ) && cells.some(line =>
      line.x >= split && line.end - line.x >= width * .17 && line.text.length >= 12
    ));
    return { split, count: paired.length };
  }).sort((a, b) => b.count - a.count);
  const { split, count } = candidates[0];
  if (count < Math.max(4, rows.length * .32)) return rows.flat();

  const ordered = [];
  let left = [];
  let right = [];
  function flushColumns() {
    ordered.push(...left, ...right);
    left = [];
    right = [];
  }
  for (const row of rows) {
    if (row.some(line => line.x < split && line.end > split)) {
      flushColumns();
      ordered.push(...row);
      continue;
    }
    for (const line of row) {
      const column = line.x >= split ? 1 : 0;
      const lane = column === 1 ? right : left;
      lane.push({ ...line, cell: row.filter(item => (item.x >= split) === (column === 1)).length > 1, column });
    }
  }
  flushColumns();
  return ordered;
}

export function pdfLines(items, viewport) {
  const fragments = items.flatMap((item, index) => {
    if (!item.str?.trim()) return [];
    const [x, baseline] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
    const height = Math.max(1, item.height || Math.hypot(item.transform[2], item.transform[3]));
    return [{ text: item.str, x, y: baseline - height * 0.28, end: x + item.width, height,
      pieces: [[index, item.str]] }];
  });
  const typicalHeight = median(fragments.map(item => item.height), 12);
  for (const fragment of fragments) {
    if (fragment.height > typicalHeight * 0.76 || !/^\d{1,2}$/u.test(fragment.text)) continue;
    const body = fragments.find(other => (
      other.height >= typicalHeight * 0.85 &&
      other.y >= fragment.y &&
      other.y - fragment.y < typicalHeight * 0.62 &&
      Math.abs(other.end - fragment.x) < typicalHeight * 0.46
    ));
    if (body) fragment.y = body.y;
  }
  fragments.sort((a, b) => a.y - b.y || a.x - b.x);

  const rows = [];
  for (const fragment of fragments) {
    const row = rows.at(-1);
    const tolerance = Math.max(2.4, fragment.height * 0.21);
    if (row && Math.abs(row.y - fragment.y) <= tolerance) {
      row.fragments.push(fragment);
    } else {
      rows.push({ y: fragment.y, fragments: [fragment] });
    }
  }

  const lines = rows.map(row => {
    const ordered = row.fragments.sort((a, b) => a.x - b.x);
    const cells = [];
    for (const item of ordered) {
      const previous = cells.at(-1);
      if (!previous || item.x - previous.end > Math.max(30, previous.height * 3.2)) {
        cells.push({ ...item, y: row.y });
        continue;
      }
      const spacer = betweenFragments(previous.text, item.text, item.x - previous.end, item.height);
      previous.text += spacer + item.text;
      previous.pieces.push(...item.pieces);
      previous.end = Math.max(previous.end, item.end);
      previous.height = Math.max(previous.height, item.height);
    }
    return cells.map(cell => ({
      ...cell,
      text: cleanText(cell.text),
      cell: cells.length > 1,
    })).filter(line => line.text);
  });
  return orderColumns(lines, viewport.width);
}

function lineFromBox(text, box, block) {
  const [x, top, width, height] = box;
  return { text: cleanText(text), raw: text, x, end: x + width, y: top + height / 2, height, block };
}

function tsvLines(tsv) {
  const rows = new Map();
  for (const line of (tsv || '').split('\n')) {
    const [level, , block, paragraph, number, , ...fields] = line.split('\t');
    const [x, top, width, height, , text] = fields;
    const key = [block, paragraph, number].join(':');
    if (level === '4') rows.set(key, { box: [x, top, width, height].map(Number), block, words: [] });
    if (level === '5' && text) rows.get(key)?.words.push(text);
  }
  return [...rows.values()].map(line => lineFromBox(line.words.join(' '), line.box, line.block));
}

export function ocrLines(data) {
  const lines = (data.blocks ?? []).flatMap((block, blockIndex) =>
    (block.paragraphs ?? []).flatMap(paragraph => (paragraph.lines ?? []).map(({ text, bbox }) =>
      lineFromBox(text, [bbox.x0, bbox.y0, bbox.x1 - bbox.x0, bbox.y1 - bbox.y0], blockIndex)
    ))
  );
  const boxed = (lines.length ? lines : tsvLines(data.tsv))
    .filter(line => line.text && line.height > 0 && line.end > line.x);
  if (boxed.length) return boxed.map((line, index) => ({ ...line, pieces: [[index, line.raw]] }));

  return String(data.text || '').split(/\r?\n/u).map((text, index) => ({
    text: cleanText(text), x: 0, end: 0, y: index * 16, height: 12,
  })).filter(line => line.text);
}

function isPeriodBoundary(text, index) {
  const previous = text[index - 1] || '';
  const next = text[index + 1] || '';
  if (next === '.' || previous === '.') return false;
  if (/[a-z\d]/iu.test(previous) && /[a-z\d/@_]/iu.test(next)) return false;
  const prefix = text.slice(Math.max(0, index - 16), index);
  const suffix = text.slice(index + 1).trimStart();
  if (/\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|vs|e\.g|i\.e|etc|No|St|U\.S|U\.K)$/iu.test(prefix) && suffix) return false;
  if (/\b[a-z]$/iu.test(prefix) && /^[a-z]\./iu.test(suffix)) return false;
  if (/^\s*\d{1,2}$/u.test(prefix) && suffix) return false;
  return !next || /\s/u.test(next) || closing.test(next) || han.test(next) || opening.test(next);
}

export function splitSentences(paragraph) {
  const parts = [];
  let start = 0;
  let depth = 0;
  const links = /(?:https?:\/\/|www\.)[^\s，。！？；、”’）】]+/giu;
  let nextLink = links.exec(paragraph);
  for (let index = 0; index < paragraph.length; index++) {
    if (nextLink?.index === index) {
      const span = nextLink[0].replace(/[.!?]+$/u, '');
      index += span.length - 1;
      nextLink = links.exec(paragraph);
      continue;
    }
    const character = paragraph[index];
    if (/[（(【\[]/u.test(character)) depth++;
    if (/[）)】\]]/u.test(character)) depth = Math.max(0, depth - 1);
    const end = /[。！？!?]/u.test(character) || (character === '.' && isPeriodBoundary(paragraph, index));
    if (!end || depth) continue;

    let stop = index + 1;
    while (stop < paragraph.length && /[。！？!?…]/u.test(paragraph[stop])) stop++;
    while (stop < paragraph.length && closing.test(paragraph[stop])) stop++;
    if (/^[，、；：,;:]/u.test(paragraph.slice(stop))) {
      index = stop - 1;
      continue;
    }

    if (paragraph.slice(start, stop).trim()) parts.push({ text: paragraph.slice(start, stop).trim(), offset: start });
    start = stop;
    index = stop - 1;
  }
  if (paragraph.slice(start).trim()) parts.push({ text: paragraph.slice(start).trim(), offset: start });
  return parts;
}

function inMargin(line, page) {
  return line.y < page.height * 0.14 || line.y > page.height * 0.88;
}

function repeatKey(line) {
  return line.text.replace(/\s+/gu, '').replace(/\d+/gu, '#');
}

function repeatedMargins(pages) {
  const appearances = new Map();
  for (const page of pages) {
    const keys = new Set(page.lines.filter(line => inMargin(line, page)).map(repeatKey));
    for (const key of keys) appearances.set(key, (appearances.get(key) || 0) + 1);
  }
  return appearances;
}

function proseSize(text) {
  return {
    han: text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu)?.length ?? 0,
    words: text.match(/\p{L}+/gu)?.length ?? 0,
  };
}

function isContentsPage(page) {
  const lines = page.lines.filter(line => !inMargin(line, page));
  const hasHeading = page.lines.some(line => tocHeading.test(line.text));
  const leaderCount = lines.filter(line => dottedLeader.test(line.text)).length;
  const rightNumbers = new Set(lines.filter(line => line.cell && line.x > page.width * .55 &&
    pageMarker.test(line.text)).map(line => line.y)).size;
  const proseCount = lines.filter(line => endsSentence.test(line.text) && line.text.length >= 22).length;
  if (hasHeading && (leaderCount > 0 || rightNumbers > 0 || (lines.length < 16 && proseCount === 0))) return true;
  return proseCount <= 1 && (leaderCount >= 3 || rightNumbers >= 6);
}

function readingLines(page, appearances, { sample, title, pageCount }) {
  if (isContentsPage(page)) return [];
  const leaders = page.lines.filter(line => dottedLeader.test(line.text));
  const nearbyLeader = line => leaders.some(leader => Math.abs(leader.y - line.y) < line.height * 1.75);
  const lines = page.lines.filter(line => {
    if (tocHeading.test(line.text) || dottedLeader.test(line.text) || standaloneLeader.test(line.text)) return false;
    if (line.text.length <= 42 && !endsSentence.test(line.text) && nearbyLeader(line)) return false;
    if (!/[\p{L}\p{N}]/u.test(line.text)) return false;
    if (sample && page.number === 1) {
      const nativeTitle = !page.recognizedPage && line.height >= 18;
      const scannedTitle = page.recognizedPage && line.y < page.height * 0.31 &&
        /^(?:世纪开元[：:].*浪潮|机协同探索$)/u.test(line.text);
      if (nativeTitle || scannedTitle || /^下载\s*ID[：:]/iu.test(line.text)) return false;
    }
    if ((line.cell || inMargin(line, page)) && pageMarker.test(line.text)) return false;
    if (!inMargin(line, page)) return true;
    return (appearances.get(repeatKey(line)) || 0) < 2;
  });
  if (sample || page.number !== 1) return lines;
  const titleKey = title.replace(/\s+/gu, '');
  if (pageCount > 1 && titleKey.length >= 6 && lines.length <= 8 &&
      !lines.some(line => endsSentence.test(line.text)) &&
      lines.map(line => line.text.replace(/\s+/gu, '')).join('').includes(titleKey)) return [];
  if (lines.length < 4) return lines;
  const bodyHeight = median(lines.map(line => line.height), 12);
  const firstBodyLine = lines.findIndex(line => line.height < bodyHeight * 1.32 ||
    line.y > page.height * 0.4 || /[。！？.!?]$/u.test(line.text));
  return firstBodyLine > 0 ? lines.slice(firstBodyLine) : lines;
}

function headingKind(line, previous, next, bodyHeight, sample) {
  const text = line.text;
  if (line.cell || text.length > 64) return '';
  if (sample && caseHeading.test(text)) return 'chapter';
  const gapBefore = !previous || line.y - previous.y > bodyHeight * 1.75;
  const gapAfter = !next || next.y - line.y > bodyHeight * 1.75;
  if (sample && caseSubheading.test(text)) return 'section';
  if (namedHeading.test(text) && (gapAfter || gapBefore)) return 'chapter';
  if (endsSentence.test(text) || /[；;]$/u.test(text)) return '';
  if (chapterPrefix.test(text) && (gapAfter || gapBefore || line.height > bodyHeight * 1.15)) return 'chapter';
  if (numberedHeading.test(text) && gapAfter && (gapBefore || line.height > bodyHeight * 1.18) &&
      !/[%％]|\d\s*元/u.test(text)) {
    return /^\d{1,2}\.\d|^0[1-9]\s/u.test(text) ? 'section' : 'chapter';
  }
  if (/^(?:图|表|Figure|Table)\s*[一二三四五六七八九十\d]/iu.test(text) && (gapBefore || gapAfter)) return 'caption';
  return '';
}

function isProse(text, inTable = false) {
  const { han, words } = proseSize(text);
  if (!han && !words) return false;
  if (endsSentence.test(text)) return true;
  if (inTable) return false;
  if (needsContinuation.test(text)) return false;
  if (/^(?:图|表|Figure|Table)\s*\d|^(?:资料来源|数据来源|图片来源)[：:]/iu.test(text)) return false;
  return han >= 15 || words >= 5 || (han >= 9 && /[，；：、]/u.test(text));
}

function sourcePage(parts, offset) {
  let page = parts[0].page;
  for (const part of parts) {
    if (offset < part.offset) break;
    page = part.page;
  }
  return page;
}

const ignoredGlyph = /[\s\u00ad\u200b\u200e\u200f]/u;

function glyphCount(text) {
  return text.replace(/[\s\u00ad\u200b\u200e\u200f]/gu, '').length;
}

function lineAnchors({ line, page, offset, length, removed }, from, to) {
  if (!line.pieces?.length || to <= offset || from >= offset + length) return [];
  let first = glyphCount(line.text.slice(0, removed + Math.max(0, from - offset)));
  let end = glyphCount(line.text.slice(0, removed + Math.min(length, to - offset)));
  const anchors = [];
  for (const [item, raw] of line.pieces) {
    let startIndex = -1;
    let finish = 0;
    for (let index = 0; index < raw.length && end > 0; index++) {
      if (ignoredGlyph.test(raw[index])) continue;
      if (first <= 0) {
        if (startIndex < 0) startIndex = index;
        finish = index + 1;
      }
      first--;
      end--;
    }
    if (startIndex >= 0) anchors.push([page, item, startIndex, finish]);
    if (end <= 0) break;
  }
  return anchors;
}

export function assembleDocument(pages, { title, sample, pageCount, ocrCount = 0, emptyPages = [] }) {
  const units = [];
  const chapters = [];
  const labels = repeatedMargins(pages);
  let paragraph = '';
  let locations = [];
  let chapter = null;
  let section = '';

  function ensureChapter(page) {
    if (!chapter) {
      chapter = { title: sample ? '开篇' : '正文', page, start: units.length };
      chapters.push(chapter);
    }
  }

  function flush(inTable = false) {
    if (!paragraph) return;
    for (const sentence of splitSentences(paragraph)) {
      const text = cleanText(sentence.text).replace(bullet, '');
      if (!isProse(text, inTable)) continue;
      ensureChapter(locations[0].page);
      const offset = sentence.offset + (paragraph.slice(sentence.offset).match(/^\s*/u)?.[0].length || 0);
      units.push({
        text,
        page: sourcePage(locations, offset),
        chapter: chapters.length - 1,
        section,
        anchors: locations.flatMap(part => lineAnchors(part, offset, offset + sentence.text.length)),
      });
    }
    paragraph = '';
    locations = [];
  }

  for (const page of pages) {
    const body = readingLines(page, labels, { sample, title, pageCount });
    const blocks = page.blocks ?? [];
    const insert = new Map();
    const bodyLines = body.filter(line => !blocks.some(({ box, caption }) => {
      const midpoint = (line.x + line.end) / 2;
      return line.text === caption || (line.y > box[1] && line.y < box[3] && midpoint > box[0] && midpoint < box[2]);
    }));
    for (const block of blocks) {
      const index = bodyLines.findIndex(line => line.y >= block.box[1]);
      const position = index < 0 ? bodyLines.length : index;
      if (!insert.has(position)) insert.set(position, []);
      insert.get(position).push({ blockUnit: block, y: block.box[1] });
    }
    const lines = [...bodyLines.flatMap((line, i) => [...(insert.get(i) ?? []), line]), ...(insert.get(bodyLines.length) ?? [])];
    if (!lines.length) {
      flush();
      continue;
    }
    const bodyHeight = median(bodyLines.map(line => line.height), 12);
    const firstByColumn = new Map();
    for (const line of bodyLines) {
      if (!line.cell) firstByColumn.set(line.column, Math.min(firstByColumn.get(line.column) ?? Infinity, line.x));
    }
    let last = null;
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index];
      if (line.blockUnit) {
        flush();
        ensureChapter(page.number);
        const { box, kind, caption } = line.blockUnit;
        const region = box.map((value, i) => Math.min(1, Math.max(0, value / (i % 2 ? page.height : page.width))));
        units.push({ text: caption || (kind === 'table' ? '表格' : '图片'), page: page.number,
          chapter: chapters.length - 1, section, kind, region });
        last = null;
        continue;
      }
      const next = lines[index + 1]?.blockUnit ? null : lines[index + 1];
      const kind = headingKind(line, last, next, bodyHeight, sample);
      if (kind === 'chapter' || kind === 'section') {
        flush();
        if (kind === 'chapter') {
          let title = line.text.replace(/\s*[—–-]+\s*$/u, '');
          if (title === line.text.match(chapterPrefix)?.[0] && next && next.height >= line.height * .88 &&
              next.y - line.y <= Math.max(bodyHeight * 2.4, line.height * 2.2) && next.text.length <= 35 &&
              !endsSentence.test(next.text) && !next.cell && !numberedHeading.test(next.text)) {
            title += ' ' + next.text;
            index++;
          }
          chapter = { title, page: page.number, start: units.length };
          chapters.push(chapter);
          section = '';
        } else {
          ensureChapter(page.number);
          section = line.text;
          if (sample && /^第[一二三四五六七八九十]阶段[：:]/u.test(section) && section.includes('（') &&
              !section.includes('）') && /^[^。！？]{1,12}）$/u.test(next?.text ?? '')) {
            section = joinLines(section, next.text);
            index++;
          }
        }
        last = null;
        continue;
      }

      const left = firstByColumn.get(line.column);
      const movedColumn = last && line.column !== last.column;
      const movedBlock = last && line.block !== last.block;
      const hasGap = last && line.y - last.y > bodyHeight * 2.60;
      const indented = last && line.x - left > bodyHeight * 1.35 && last.x - left < bodyHeight;
      const listItem = bullet.test(line.text);
      const endsParagraph = (movedColumn || indented) && endsSentence.test(paragraph);
      const breaksLayout = (movedBlock || hasGap) && !needsContinuation.test(paragraph);
      if (line.cell || kind === 'caption' || breaksLayout || endsParagraph || listItem) flush();
      if (kind === 'caption') {
        last = null;
        continue;
      }
      const text = line.text.replace(bullet, '');
      const combined = joinLines(paragraph, text);
      locations.push({ offset: combined.length - text.length, length: text.length,
        removed: line.text.length - text.length, page: page.number, line });
      paragraph = combined;
      if (line.cell) flush(true);
      last = line;
    }
    if (endsSentence.test(paragraph)) flush();
  }
  flush();

  const activeChapterIndices = new Set(units.map(unit => unit.chapter));
  const visibleChapters = chapters.flatMap((entry, index) =>
    activeChapterIndices.has(index) ? [{ ...entry, index }] : []
  );
  const ocrLayers = Object.fromEntries(pages.filter(page => page.recognizedPage).map(page => [
    page.number, page.lines.filter(line => line.pieces).map(line => [
      line.raw, line.x / page.width, (line.y - line.height / 2) / page.height,
      (line.end - line.x) / page.width, line.height / page.height,
    ]),
  ]));
  return {
    title, units, chapters: visibleChapters, pageCount, ocrCount, emptyPages, ocrLayers,
    pageSizes: pages.map(page => [page.width, page.height]), layoutVersion: readingLayoutVersion,
  };
}
