import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef, decodePDFRawStream } from 'pdf-lib';
import { Util } from 'pdfjs-dist/legacy/build/pdf.mjs';

const name = value => PDFName.of(value);
const lookup = (object, key, type) => {
  const value = object?.lookup(name(key));
  return value instanceof type ? value : undefined;
};
const dict = (object, key) => lookup(object, key, PDFDict);
const named = (object, key) => lookup(object, key, PDFName)?.decodeText();
const watermarkName = /water[\s_-]*mark|水印/iu;
const identity = [1, 0, 0, 1, 0, 0];
const cache = new WeakMap();

function layerIsWatermark(layer) {
  return layer instanceof PDFDict && named(layer, 'Type') === 'OCG' &&
    watermarkName.test(layer.lookup(name('Name'))?.decodeText?.() ?? '');
}

function objectIsWatermark(object) {
  return layerIsWatermark(object?.lookup(name('OC'))) ||
    named(dict(dict(object, 'PieceInfo'), 'ADBE_CompoundType'), 'Private') === 'Watermark';
}

function streamText(stream) {
  const bytes = decodePDFRawStream(stream).decode();
  let text = '';
  for (let i = 0; i < bytes.length; i += 16384) text += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return text;
}

function* tokens(source) {
  const pattern = /[\x00\t\n\f\r ]+|%[^\r\n]*|<<|>>|<[^>]*>|\[|\]|\(|\/[^\x00\t\n\f\r ()<>\[\]{}/%]*|[^\x00\t\n\f\r ()<>\[\]{}/%]+|./gy;
  let match;
  while ((match = pattern.exec(source))) {
    const value = match[0];
    if (/^[\x00\t\n\f\r %]/u.test(value)) continue;
    if (value === '(') {
      let depth = 1;
      let end = pattern.lastIndex;
      while (depth && end < source.length) {
        const character = source[end++];
        if (character === '\\') end++;
        else if (character === '(') depth++;
        else if (character === ')') depth--;
      }
      pattern.lastIndex = end;
    }
    yield { value, start: match.index, end: pattern.lastIndex };
  }
}

function cleanContent(source, resources) {
  const properties = dict(resources, 'Properties');
  const xObjects = dict(resources, 'XObject');
  const extStates = dict(resources, 'ExtGState');
  const ranges = [];
  const states = [];
  const marked = [];
  let state = { matrix: identity, opacity: 1, size: 0, mode: 0 };
  let textMatrix = identity;
  let textMarks;
  let regularText;
  let depth = 0;
  let operands = [];
  const resource = (dictionary, token) => token?.startsWith('/') && dictionary?.lookup(name(token.slice(1)));

  for (const token of tokens(source)) {
    const op = token.value;
    if (op === '<<' || op === '[') depth++;
    if (op === '>>' || op === ']') depth--;
    if (depth !== 0 || !/^(?:[a-zA-Z][a-zA-Z0-9*]*|['"])$/u.test(op) || /^(?:true|false|null)$/u.test(op)) {
      operands.push(token);
      continue;
    }
    // An inline image contains arbitrary binary data. Leave such streams intact.
    if (op === 'BI') return source;
    const args = operands.map(operand => operand.value);
    const start = operands[0]?.start ?? token.start;
    operands = [];
    if (op === 'BDC' || op === 'BMC') {
      const tag = args[0];
      const property = resource(properties, args[1]);
      const isWatermark = tag === '/Watermark' ||
        (tag === '/OC' && layerIsWatermark(property)) ||
        (tag === '/Artifact' && (args.some((value, index) =>
          (value === '/Subtype' || value === '/Type') && args[index + 1] === '/Watermark') ||
          (property instanceof PDFDict && ['Subtype', 'Type'].some(key => named(property, key) === 'Watermark'))));
      marked.push({ start, isWatermark });
    } else if (op === 'EMC') {
      const section = marked.pop();
      if (section?.isWatermark) ranges.push([section.start, token.end]);
    } else if (op === 'Do') {
      const object = resource(xObjects, args[0]);
      if (object instanceof PDFRawStream && (watermarkName.test(args[0]) || objectIsWatermark(object.dict))) {
        ranges.push([start, token.end]);
      }
    } else if (op === 'q') states.push({ ...state });
    else if (op === 'Q') state = states.pop() ?? state;
    else if (op === 'cm' && args.length === 6) state.matrix = Util.transform(state.matrix, args.map(Number));
    else if (op === 'gs') {
      const settings = resource(extStates, args[0]);
      if (settings instanceof PDFDict) state.opacity = lookup(settings, 'ca', PDFNumber)?.asNumber() ?? state.opacity;
    } else if (op === 'BT') {
      textMatrix = identity;
      textMarks = [];
      regularText = false;
    } else if (op === 'ET') {
      if (textMarks && !regularText) ranges.push(...textMarks);
      textMarks = undefined;
    } else if (op === 'Tm' && args.length === 6) textMatrix = args.map(Number);
    else if (op === 'Tf') state.size = Math.abs(Number(args[1]));
    else if (op === 'Tr') state.mode = Number(args[0]);
    else if (textMarks && ['Tj', 'TJ', "'", '"'].includes(op)) {
      const matrix = Util.transform(state.matrix, textMatrix);
      const angle = Math.atan2(Math.abs(matrix[1]), Math.abs(matrix[0])) * 180 / Math.PI;
      if (state.opacity > 0 && state.opacity <= .55 && state.mode === 0 &&
        state.size * Math.hypot(matrix[2], matrix[3]) >= 24 && angle >= 13 && angle <= 77) {
        textMarks.push([start, token.end]);
      } else regularText = true;
    }
  }

  if (!ranges.length) return source;
  let end = 0;
  let result = '';
  for (const [start, stop] of ranges.sort((a, b) => a[0] - b[0])) {
    if (start > end) result += source.slice(end, start) + '\n';
    end = Math.max(end, stop);
  }
  return result + source.slice(end);
}

async function removeWatermarks(original) {
  const pdf = await PDFDocument.load(original, { updateMetadata: false });
  const { context } = pdf;
  let changed = false;
  const visited = new Set();
  const replacement = text => context.flateStream(Uint8Array.from(text, character => character.charCodeAt(0)));

  function cleanForms(resources) {
    const objects = dict(resources, 'XObject');
    for (const [key] of objects?.entries() ?? []) {
      const stream = objects.lookup(key);
      if (!(stream instanceof PDFRawStream) || named(stream.dict, 'Subtype') !== 'Form' || visited.has(stream)) continue;
      visited.add(stream);
      const ownResources = dict(stream.dict, 'Resources') ?? resources;
      try {
        const before = streamText(stream);
        const after = cleanContent(before, ownResources);
        if (after !== before) {
          const clean = replacement(after);
          for (const [field, value] of stream.dict.entries()) {
            if (!['Length', 'Filter', 'DecodeParms'].includes(field.decodeText())) clean.dict.set(field, value);
          }
          const ref = objects.get(key);
          if (ref instanceof PDFRef) context.assign(ref, clean);
          else objects.set(key, clean);
          visited.add(clean);
          changed = true;
        }
      } catch { /* Keep streams with unsupported encodings. */ }
      cleanForms(ownResources);
    }
  }

  for (const { node } of pdf.getPages()) {
    const annotations = node.Annots();
    for (let index = (annotations?.size() ?? 0) - 1; index >= 0; index--) {
      const annotation = annotations.lookup(index);
      if (!(annotation instanceof PDFDict)) continue;
      if (named(annotation, 'Subtype') !== 'Watermark' && !layerIsWatermark(annotation?.lookup(name('OC')))) continue;
      annotations.remove(index);
      changed = true;
    }
    const resources = node.Resources();
    const content = node.Contents();
    const streams = content instanceof PDFArray ? content.asArray().map(item => context.lookup(item)) : [content];
    if (streams.every(stream => stream instanceof PDFRawStream)) {
      try {
        const before = streams.map(streamText).join('\n');
        const after = cleanContent(before, resources);
        if (after !== before) {
          node.set(name('Contents'), context.register(replacement(after)));
          changed = true;
        }
      } catch { /* Keep streams with unsupported encodings. */ }
    }
    cleanForms(resources);
  }
  return changed ? pdf.save({ addDefaultPage: false, updateFieldAppearances: false }) : original;
}

export function readingPdfBytes(original, file) {
  if (!file) return Promise.resolve(original);
  if (!cache.has(file)) cache.set(file, removeWatermarks(original).catch(() => original));
  return cache.get(file);
}
