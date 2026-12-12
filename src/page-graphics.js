import { OPS, Util } from 'pdfjs-dist/legacy/build/pdf.mjs';

const identity = [1, 0, 0, 1, 0, 0];
const caption = /^(?:图|表|figure|table)\s*[一二三四五六七八九十\d]/iu;

const contains = (box, x, y) => x >= box[0] - 2 && x <= box[2] + 2 && y >= box[1] - 2 && y <= box[3] + 2;
const size = box => (box[2] - box[0]) * (box[3] - box[1]);

function segment(lines, a, b) {
  if (Math.abs(a[1] - b[1]) < 1.4 && Math.abs(a[0] - b[0]) >= 16) {
    lines.horizontal.push([Math.min(a[0], b[0]), (a[1] + b[1]) / 2, Math.max(a[0], b[0])]);
  } else if (Math.abs(a[0] - b[0]) < 1.4 && Math.abs(a[1] - b[1]) >= 12) {
    lines.vertical.push([Math.min(a[1], b[1]), (a[0] + b[0]) / 2, Math.max(a[1], b[1])]);
  }
}

export async function pageGraphics(page, viewport) {
  const { fnArray, argsArray } = await page.getOperatorList({ annotationMode: 0 });
  const imageBoxes = [];
  const lines = { horizontal: [], vertical: [] };
  const stack = [];
  let matrix = viewport.transform;
  let clip = [0, 0, viewport.width, viewport.height];
  const save = () => stack.push({ matrix, clip });
  const restore = () => {
    const previous = stack.pop();
    if (previous) ({ matrix, clip } = previous);
  };
  const boxAt = (box, transform) => {
    const bounds = [Infinity, Infinity, -Infinity, -Infinity];
    Util.axialAlignedBoundingBox(box, transform, bounds);
    const [a, b, c, d] = bounds;
    return [Math.max(a, clip[0]), Math.max(b, clip[1]), Math.min(c, clip[2]), Math.min(d, clip[3])];
  };
  const imageAt = (transform = identity) => {
    const box = boxAt([0, 0, 1, 1], Util.transform(matrix, transform));
    if (box[2] - box[0] >= 23 && box[3] - box[1] >= 21 && size(box) >= 900) imageBoxes.push(box);
  };
  for (let index = 0; index < fnArray.length; index++) {
    const args = argsArray[index] ?? [];
    switch (fnArray[index]) {
      case OPS.save: save(); break;
      case OPS.restore:
      case OPS.paintFormXObjectEnd: restore(); break;
      case OPS.transform: matrix = Util.transform(matrix, args); break;
      case OPS.paintFormXObjectBegin:
        save();
        if (args[0]) matrix = Util.transform(matrix, args[0]);
        if (args[1]) clip = boxAt(args[1], matrix);
        break;
      case OPS.paintImageXObject:
      case OPS.paintInlineImageXObject:
      case OPS.paintImageMaskXObject:
        imageAt();
        break;
      case OPS.paintImageXObjectRepeat: {
        const [, sx, sy, positions] = args;
        for (let index = 0; index < positions.length; index += 2) imageAt([sx, 0, 0, sy, positions[index], positions[index + 1]]);
        break;
      }
      case OPS.paintInlineImageXObjectGroup:
        for (const item of args[1]) imageAt(item.transform);
        break;
      case OPS.constructPath: {
        const [operation, data, bounds] = args;
        const path = data?.[0];
        if (!path?.length || !bounds || operation === OPS.endPath) break;
        const box = boxAt(bounds, matrix);
        if (operation === OPS.fill || operation === OPS.eoFill) {
          const [left, top, right, bottom] = box;
          if (bottom - top <= 2) segment(lines, [left, top], [right, top]);
          else if (right - left <= 2) segment(lines, [left, top], [left, bottom]);
          break;
        }
        let start, last;
        for (let cursor = 0; cursor < path.length;) {
          const command = path[cursor++];
          if (command === 4) {
            if (last && start) segment(lines, last, start);
            last = start;
          } else {
            const count = command === 2 ? 6 : command === 3 ? 4 : 2;
            const point = [path[cursor + count - 2], path[cursor + count - 1]];
            Util.applyTransform(point, matrix);
            cursor += count;
            if (command === 0) start = point;
            if (command === 1 && last) segment(lines, last, point);
            last = point;
          }
        }
        break;
      }
    }
  }
  return { imageBoxes, lines };
}

function gridTables({ horizontal, vertical }) {
  if (horizontal.length > 1800 || vertical.length > 1800) return [];
  if (!horizontal.length || !vertical.length) return [];
  const linked = Array.from({ length: horizontal.length + vertical.length }, (_, index) => index);
  function root(index) {
    while (linked[index] !== index) {
      linked[index] = linked[linked[index]];
      index = linked[index];
    }
    return index;
  }
  for (const [i, [left, y, right]] of horizontal.entries()) {
    for (const [j, [top, x, bottom]] of vertical.entries()) {
      if (x < left - 3 || x > right + 3 || y < top - 3 || y > bottom + 3) continue;
      linked[root(i)] = root(horizontal.length + j);
    }
  }
  const grids = new Map();
  for (let index = 0; index < linked.length; index++) {
    const key = root(index);
    if (!grids.has(key)) grids.set(key, { rows: [], cols: [] });
    const grid = grids.get(key);
    if (index < horizontal.length) grid.rows.push(horizontal[index]);
    else grid.cols.push(vertical[index - horizontal.length]);
  }
  const levels = lines => new Set(lines.map(([, axis]) => Math.round(axis / 3))).size;
  return [...grids.values()].flatMap(({ rows, cols }) => {
    const h = levels(rows), v = levels(cols);
    if (h < 2 || v < 2 || (h < 3 && v < 3)) return [];
    const left = Math.min(...rows.map(line => line[0]), ...cols.map(line => line[1]));
    const top = Math.min(...cols.map(line => line[0]), ...rows.map(line => line[1]));
    const right = Math.max(...rows.map(line => line[2]), ...cols.map(line => line[1]));
    const bottom = Math.max(...cols.map(line => line[2]), ...rows.map(line => line[1]));
    return right - left >= 50 && bottom - top >= 26 ? [[left, top, right, bottom]] : [];
  });
}

export function scannedRules(canvas, viewport) {
  const context = canvas.getContext('2d');
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const lines = { horizontal: [], vertical: [] };
  function scan(width, height, axis) {
    const scale = axis === 'horizontal' ? viewport.width / canvas.width : viewport.height / canvas.height;
    const crossScale = axis === 'horizontal' ? viewport.height / canvas.height : viewport.width / canvas.width;
    const minimum = (axis === 'horizontal' ? 50 : 29) / scale;
    const stride = axis === 'horizontal' ? 4 : canvas.width * 4;
    const axisStride = axis === 'horizontal' ? canvas.width * 4 : 4;
    for (let y = 0; y < height; y += 2) {
      let from = 0;
      let offset = y * axisStride;
      for (let x = 0; x <= width; x++, offset += stride) {
        if (x < width && pixels[offset] + pixels[offset + 1] + pixels[offset + 2] < 430) continue;
        if (x - from >= minimum) lines[axis].push([from * scale, y * crossScale, x * scale]);
        from = x + 1;
      }
    }
  }
  scan(canvas.width, canvas.height, 'horizontal');
  scan(canvas.height, canvas.width, 'vertical');
  return lines;
}

function alignedTables(lines, width) {
  const rows = [];
  for (const line of [...lines].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const row = rows.at(-1);
    if (row && Math.abs(row.y - line.y) < Math.max(3, line.height * .35)) row.cells.push(line);
    else rows.push({ y: line.y, cells: [line] });
  }
  const tables = [];
  let group = [];
  function finish() {
    if (group.length < 3) { group = []; return; }
    const cells = group.flatMap(row => row.cells);
    const nearLabel = rows.some(row => row.y < group[0].y && group[0].y - row.y < 60 &&
      /^(?:表|table)\s*[一二三四五六七八九十\d]/iu.test(row.cells[0].text));
    const compact = cells.filter(cell => cell.text.length <= 24).length >= cells.length * .8;
    if (nearLabel || (compact && (group[0].cells.length >= 3 || group.length >= 4))) {
      tables.push([Math.min(...cells.map(cell => cell.x)) - 5, Math.min(...cells.map(cell => cell.y - cell.height)) - 4,
        Math.max(...cells.map(cell => cell.end)) + 5, Math.max(...cells.map(cell => cell.y + cell.height)) + 4]);
    }
    group = [];
  }
  for (const row of rows) {
    const cells = row.cells;
    if (cells.length < 2 || cells.some(cell => cell.end - cell.x > width * .50 || cell.text.length > 75 || /[。！？]$/u.test(cell.text))) {
      finish();
      continue;
    }
    const previous = group.at(-1);
    if (previous && (row.y - previous.y > 38 || cells.length !== previous.cells.length ||
        cells.some((cell, index) => Math.abs(cell.x - previous.cells[index].x) > 16 &&
          Math.abs(cell.end - previous.cells[index].end) > 16))) finish();
    group.push(row);
  }
  finish();
  return tables;
}

export function visualBlocks(graphics, lines, width, height) {
  const tableBoxes = gridTables(graphics.lines);
  for (const box of alignedTables(lines.filter(line => !tableBoxes.some(box =>
    contains(box, (line.x + line.end) / 2, line.y))), width)) tableBoxes.push(box);
  const blocks = tableBoxes.map(box => ({ kind: 'table', box }));
  for (const box of graphics.imageBoxes.sort((a, b) => size(b) - size(a))) {
    const pageBackground = size(box) >= width * height * .62 && lines.some(line => contains(box, line.x, line.y));
    if (pageBackground || blocks.some(block => contains(block.box, box[0], box[1]) && contains(block.box, box[2], box[3]))) continue;
    blocks.push({ kind: 'image', box });
  }
  return blocks.map(({ kind, box }) => {
    const nearbyCaption = lines.filter(line => caption.test(line.text) &&
      ((kind === 'table') === /^(?:表|table)/iu.test(line.text)) && line.x < box[2] && line.end > box[0] &&
      (Math.abs(line.y - box[1]) < 30 || Math.abs(line.y - box[3]) < 30))
      .sort((a, b) => Math.min(Math.abs(a.y - box[1]), Math.abs(a.y - box[3])) -
        Math.min(Math.abs(b.y - box[1]), Math.abs(b.y - box[3])))[0];
    return { kind, box, caption: nearbyCaption?.text };
  }).sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0]);
}
