function outlineRows(rects, width, height) {
  const rows = [];
  for (const rect of [...rects].sort((a, b) => a.top + a.bottom - b.top - b.bottom)) {
    const center = (rect.top + rect.bottom) / 2;
    const h = rect.bottom - rect.top;
    const row = rows.find(line => {
      const overlap = Math.min(rect.bottom, line.bottom) - Math.max(rect.top, line.top);
      return overlap > Math.min(h, line.h) * .45 && Math.abs(center - line.center) < Math.max(h, line.h) * .55;
    });
    if (row) {
      row.left = Math.min(row.left, rect.left);
      row.right = Math.max(row.right, rect.right);
      row.top = Math.min(row.top, rect.top);
      row.bottom = Math.max(row.bottom, rect.bottom);
    } else {
      rows.push({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, center, h });
    }
  }
  return rows.map(row => ({
    left: Math.max(0, row.left - 3),
    right: Math.min(width, row.right + 3),
    top: Math.max(0, row.top - 1),
    bottom: Math.min(height, row.bottom + 1),
  })).filter(row => row.left < row.right && row.top < row.bottom);
}

export function sentenceBands(rects, width, height) {
  const rows = outlineRows(rects, width, height);
  if (!rows.length) return [];
  const bands = rows.map((row, index) => ({
    ...row,
    top: index === 0 ? row.top : Math.min(row.top, (rows[index - 1].bottom + row.top) / 2),
    bottom: index === rows.length - 1 ? row.bottom : Math.max(row.bottom, (row.bottom + rows[index + 1].top) / 2),
  }));
  for (let index = 1; index < rows.length; index++) {
    const previous = rows[index - 1];
    const next = rows[index];
    if (Math.min(previous.right, next.right) > Math.max(previous.left, next.left)) continue;
    const seam = (previous.bottom + next.top) / 2;
    bands.push({
      left: Math.min(previous.left, next.left),
      right: Math.max(previous.right, next.right),
      top: Math.max(0, seam - 1),
      bottom: Math.min(height, seam + 1),
    });
  }

  const levels = [...new Set(bands.flatMap(band => [band.top, band.bottom]))].sort((a, b) => a - b);
  const combined = [];
  for (let index = 1; index < levels.length; index++) {
    const top = levels[index - 1];
    const bottom = levels[index];
    const active = bands.filter(band => band.top < bottom && band.bottom > top);
    if (!active.length) continue;
    const left = Math.min(...active.map(band => band.left));
    const right = Math.max(...active.map(band => band.right));
    const previous = combined.at(-1);
    if (previous?.left === left && previous.right === right) previous.bottom = bottom;
    else combined.push({ left, right, top, bottom });
  }
  return combined;
}

export function interpolateBands(from, to, progress) {
  const normalize = bands => {
    const top = bands[0].top;
    const height = bands.at(-1).bottom - top;
    return { top, height, breaks: bands.map(band => (band.bottom - top) / height) };
  };
  const a = normalize(from);
  const b = normalize(to);
  const interpolate = (start, end) => start + (end - start) * progress;
  const top = interpolate(a.top, b.top);
  const height = interpolate(a.height, b.height);
  const stops = [...new Set([0, ...a.breaks, ...b.breaks])].sort((x, y) => x - y);
  return stops.slice(1).map((end, index) => {
    const start = stops[index];
    const center = (start + end) / 2;
    const first = from[a.breaks.findIndex(stop => stop >= center)];
    const last = to[b.breaks.findIndex(stop => stop >= center)];
    return {
      left: interpolate(first.left, last.left), right: interpolate(first.right, last.right),
      top: top + start * height, bottom: top + end * height,
    };
  });
}

export function sentenceOutline(bands) {
  if (!bands.length) return '';
  const leftEdge = bands.flatMap(({ left, top, bottom }) => [[left, top], [left, bottom]]);
  const rightEdge = bands.flatMap(({ right, top, bottom }) => [[right, top], [right, bottom]]);

  const perimeter = [...leftEdge, ...rightEdge.reverse()];
  const unique = perimeter.filter(([x, y], index) => {
    const previous = perimeter.at(index - 1);
    return previous[0] !== x || previous[1] !== y;
  });
  const points = unique.filter(([x, y], index) => {
    const previous = unique.at(index - 1);
    const next = unique[(index + 1) % unique.length];
    return (previous[0] !== x || next[0] !== x) && (previous[1] !== y || next[1] !== y);
  });
  const toward = (point, neighbor) => {
    const distance = Math.hypot(neighbor[0] - point[0], neighbor[1] - point[1]);
    const fraction = Math.min(.49, 4 / distance);
    return point.map((coordinate, index) => coordinate + (neighbor[index] - coordinate) * fraction);
  };
  const position = point => point.map(value => value.toFixed(2)).join(' ');
  return points.map((point, index) => {
    const previous = toward(point, points.at(index - 1));
    const next = toward(point, points[(index + 1) % points.length]);
    return (index === 0 ? 'M' : 'L') + position(previous) + 'Q' + position(point) + ' ' + position(next);
  }).join('') + 'Z';
}
