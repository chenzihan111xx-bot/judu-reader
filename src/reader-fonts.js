import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';

const chineseFamilies = {
  yahei: '"Microsoft YaHei", "微软雅黑", "PingFang SC", "Noto Sans CJK SC", sans-serif',
  song: 'SimSun, "宋体", "Songti SC", "Noto Serif CJK SC", serif',
  kai: 'KaiTi, "楷体", STKaiti, "LXGW WenKai Lite", serif',
};
const englishFamilies = {
  arial: '"Judu Arial", Arimo',
  times: '"Judu Times", Tinos',
};

export function customTextFilter(getTask) {
  let removed = false;
  let unsupported = false;
  let annotation = false;
  return {
    allow(index) {
      // Use the active render list. PDF.js can optimize it differently from getOperatorList().
      const list = getTask()?._internalRenderTask?.operatorList;
      if (!list || unsupported) return true;
      const operation = list.fnArray[index];
      if (operation === OPS.beginAnnotation) annotation = true;
      if (operation === OPS.endAnnotation) annotation = false;
      if (annotation) return true;
      if (operation === OPS.setTextRenderingMode && list.argsArray[index][0] >= 3) unsupported = true;
      if (operation !== OPS.showText || unsupported) return true;
      removed = true;
      return false;
    },
    hasReplacement: () => removed,
    canStyle: () => !unsupported,
  };
}

export async function stylePageText(record, content, choice, isCurrent) {
  const { spans, layer, viewport } = record;
  const items = content.items.filter(item => typeof item.str === 'string');
  if (spans.length !== items.length || !items.some(item => item.str.trim())) return false;
  const family = (englishFamilies[choice.english] || englishFamilies.arial) + ', ' +
    (chineseFamilies[choice.chinese] || chineseFamilies.yahei);
  const context = document.createElement('canvas').getContext('2d');
  if (!context) return false;
  const scale = viewport.scale * viewport.userUnit;
  const { pageWidth, pageHeight, pageX, pageY } = viewport.rawDims;
  const sample = [...new Set(Array.from(items.map(item => item.str).join('')))].join('');
  await document.fonts.load('16px ' + family, sample).catch(() => document.fonts.ready);
  if (!isCurrent()) return false;
  for (const [index, span] of spans.entries()) {
    const item = items[index];
    if (!item.str) continue;
    const [a, b, c, d, x, y] = item.transform;
    const vertical = content.styles[item.fontName]?.vertical;
    const angle = Math.atan2(-b, a) + (vertical ? Math.PI / 2 : 0);
    const size = Math.hypot(c, d);
    context.font = (scale * size) + 'px ' + family;
    const { width, fontBoundingBoxAscent, fontBoundingBoxDescent } = context.measureText(item.str);
    const ascent = Number.isFinite(fontBoundingBoxAscent) ?
      (size + (fontBoundingBoxAscent - fontBoundingBoxDescent) / scale) / 2 : size * .8;
    const advance = (vertical ? item.height : item.width) * scale;
    span.style.fontFamily = family;
    span.style.left = (100 * (x - pageX + ascent * Math.sin(angle)) / pageWidth) + '%';
    span.style.top = (100 * (pageHeight + pageY - y - ascent * Math.cos(angle)) / pageHeight) + '%';
    if (advance > 0 && width > 0) span.style.setProperty('--scale-x', advance / width);
  }
  layer.classList.add('reader-custom-font');
  return true;
}
