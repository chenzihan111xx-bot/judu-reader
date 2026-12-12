export const markColors = {
  highlight: [1, 0.84, 0.16],
  underline: [0.12, 0.34, 0.72],
  comment: [1, 0.78, 0.22],
};

export function quadBounds(quads) {
  const left = Math.min(...quads.map(quad => Math.min(quad[0], quad[2], quad[4], quad[6])));
  const right = Math.max(...quads.map(quad => Math.max(quad[0], quad[2], quad[4], quad[6])));
  const bottom = Math.min(...quads.map(quad => Math.min(quad[1], quad[3], quad[5], quad[7])));
  const top = Math.max(...quads.map(quad => Math.max(quad[1], quad[3], quad[5], quad[7])));
  return [left, bottom, right, top];
}

function subtractRectangle(rect, covered) {
  const [left, bottom, right, top] = rect;
  const clipLeft = Math.max(left, covered[0]);
  const clipBottom = Math.max(bottom, covered[1]);
  const clipRight = Math.min(right, covered[2]);
  const clipTop = Math.min(top, covered[3]);
  if (clipLeft >= clipRight || clipBottom >= clipTop) return [rect];
  return [
    [left, bottom, clipLeft, top],
    [clipRight, bottom, right, top],
    [clipLeft, bottom, clipRight, clipBottom],
    [clipLeft, clipTop, clipRight, top],
  ].filter(box => box[2] - box[0] > .025 && box[3] - box[1] > .025);
}

export function uncoveredHighlightQuads(quads, existing) {
  const covered = existing.map(quad => quadBounds([quad]));
  const remaining = [];
  for (const quad of quads) {
    const bounds = quadBounds([quad]);
    const [left, bottom, right, top] = bounds;
    if (left >= right || bottom >= top) continue;
    let pieces = [bounds];
    for (const previous of covered) {
      pieces = pieces.flatMap(piece => subtractRectangle(piece, previous));
      if (!pieces.length) break;
    }
    for (const piece of pieces) {
      remaining.push(quad.map((value, index) => {
        if (index % 2 === 0) return value - left <= right - value ? piece[0] : piece[2];
        return value - bottom <= top - value ? piece[1] : piece[3];
      }));
    }
    covered.push(bounds);
  }
  return remaining;
}

export function splitHighlightQuads(points) {
  const quads = [];
  for (let index = 0; index + 8 <= points.length; index += 8) {
    const quad = Array.from(points.slice(index, index + 8));
    if (quad.every(Number.isFinite)) quads.push(quad);
  }
  return quads;
}
