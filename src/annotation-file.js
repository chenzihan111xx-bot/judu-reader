import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString } from 'pdf-lib';
import { markColors, quadBounds, splitHighlightQuads, uncoveredHighlightQuads } from './annotation-marks.js';

const decimal = n => Number(n.toFixed(3));
const noteName = '聚读';

function roundedHighlight(quad, left, bottom) {
  const points = [0, 2, 6, 4].map(index => [quad[index] - left, quad[index + 1] - bottom]);
  const toward = (point, neighbor) => {
    const length = Math.hypot(neighbor[0] - point[0], neighbor[1] - point[1]);
    const ratio = Math.min(.24, 2 / length);
    return point.map((value, index) => value + (neighbor[index] - value) * ratio);
  };
  const format = point => point.map(decimal).join(' ');
  return points.map((point, index) => {
    const before = toward(point, points.at(index - 1));
    const after = toward(point, points[(index + 1) % 4]);
    const control = from => from.map((value, i) => (value + 2 * point[i]) / 3);
    return `${format(before)} ${index === 0 ? 'm' : 'l'} ${format(control(before))} ${format(control(after))} ${format(after)} c`;
  }).join(' ') + ' h f';
}

function registerAppearance(context, mark, rectangle) {
  const [left, bottom, right, top] = rectangle;
  const width = right - left;
  const height = top - bottom;
  const color = markColors[mark.kind].join(' ');
  let commands;
  let resources = {};

  if (mark.kind === 'comment') {
    commands = [
      'q', `${decimal(width / 20)} 0 0 ${decimal(height / 20)} 0 0 cm`,
      `${color} rg 0.28 0.22 0.08 RG 1 w 1 j`,
      '2 5 m 2 18 l 18 18 l 18 5 l 10 5 l 6 2 l 6 5 l h B',
      '6 13 m 14 13 l 6 9 m 12 9 l S', 'Q',
    ];
  } else {
    const isHighlight = mark.kind === 'highlight';
    if (isHighlight) {
      resources = { ExtGState: { Mark: { Type: 'ExtGState', ca: 0.78, BM: 'Multiply' } } };
    }
    commands = ['q', isHighlight ? `/Mark gs ${color} rg` : `${color} RG 1.15 w 1 J`];
    for (const quad of mark.quads) {
      const point = index => decimal(quad[index] - left) + ' ' + decimal(quad[index + 1] - bottom);
      commands.push(isHighlight
        ? roundedHighlight(quad, left, bottom)
        : `${point(4)} m ${point(6)} l S`);
    }
    commands.push('Q');
  }

  return context.register(context.flateStream(commands.join('\n'), {
    Type: 'XObject',
    Subtype: 'Form',
    FormType: 1,
    BBox: [0, 0, width, height],
    Resources: resources,
  }));
}

function annotationRect(mark) {
  const [left, bottom, right, top] = quadBounds(mark.quads);
  return mark.kind === 'underline' ? [left - 1, bottom - 1, right + 1, top + 1] : [left, bottom, right, top];
}

function popupRect(page, markRect) {
  const { x, y, width, height } = page.getCropBox();
  const w = Math.min(width, 220);
  const h = Math.min(height, 132);
  const left = Math.max(x, Math.min(markRect[2] + 8, x + width - w));
  const top = Math.max(y + h, Math.min(markRect[3], y + height));
  return [left, top - h, left + w, top];
}

function existingHighlights(page, context) {
  return (page.node.Annots()?.asArray() ?? []).flatMap(ref => {
    const annotation = context.lookupMaybe(ref, PDFDict);
    if (annotation?.lookupMaybe(PDFName.of('Subtype'), PDFName)?.asString() !== '/Highlight') return [];
    const points = annotation.lookupMaybe(PDFName.of('QuadPoints'), PDFArray);
    return splitHighlightQuads((points?.asArray() ?? []).map(value => (
      context.lookupMaybe(value, PDFNumber)?.asNumber() ?? NaN
    )));
  });
}

export async function exportAnnotatedPdf(original, marks) {
  const pdf = await PDFDocument.load(original, { updateMetadata: false });
  const { context } = pdf;
  const highlightsByPage = new Map();
  for (let mark of marks) {
    const page = pdf.getPage(mark.page - 1);
    if (mark.kind === 'highlight') {
      const prior = highlightsByPage.get(mark.page) ?? existingHighlights(page, context);
      const quads = uncoveredHighlightQuads(mark.quads, prior);
      if (!quads.length) continue;
      highlightsByPage.set(mark.page, [...prior, ...quads]);
      mark = { ...mark, quads };
    }
    const rectangle = annotationRect(mark);
    const subtype = { highlight: 'Highlight', underline: 'Underline', comment: 'Text' }[mark.kind];
    const common = {
      Type: 'Annot',
      Subtype: subtype,
      P: page.ref,
      Rect: rectangle,
      C: markColors[mark.kind],
      F: 4,
      T: PDFHexString.fromText(noteName),
      NM: PDFString.of(mark.id),
      M: PDFString.fromDate(new Date(mark.modified)),
      AP: { N: registerAppearance(context, mark, rectangle) },
    };
    const contents = mark.text ? { Contents: PDFHexString.fromText(mark.text) } : {};
    const annotation = context.obj(mark.kind === 'comment'
      ? { ...common, ...contents, Name: 'Comment', Open: false }
      : { ...common, ...contents, QuadPoints: mark.quads.flat() });
    const reference = context.register(annotation);
    page.node.addAnnot(reference);
    if (mark.text) {
      const popup = context.register(context.obj({
        Type: 'Annot',
        Subtype: 'Popup',
        P: page.ref,
        Parent: reference,
        Rect: popupRect(page, rectangle),
        Open: false,
      }));
      annotation.set(PDFName.of('Popup'), popup);
      page.node.addAnnot(popup);
    }
  }
  return pdf.save({ useObjectStreams: false, updateFieldAppearances: false });
}
