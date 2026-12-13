// Shapes, sizes and connection routing for the workflow diagram.
// A node's `position` is the CENTRE of its shape, in canvas ("world") units.

export const NODE_SIZE = {
  start: { w: 170, h: 52 },
  end: { w: 170, h: 52 },
  action: { w: 190, h: 64 },
  condition: { w: 196, h: 104 },
};

// How much room the label has inside each shape.
export const LABEL_BOX = {
  start: { width: 140, lines: 2 },
  end: { width: 140, lines: 2 },
  action: { width: 164, lines: 2 },
  condition: { width: 112, lines: 3 },
};

export const GRID = 10;
export const snap = (v) => Math.round(v / GRID) * GRID;
export const sizeOf = (node) => NODE_SIZE[node.type] || NODE_SIZE.action;

const DIRECTION = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] };

// The point on a node's edge where a connection attaches.
// For diamonds these are its four corners; for boxes, the middle of each side.
export function anchor(node, side) {
  const { w, h } = sizeOf(node);
  const { x, y } = node.position;
  const [dx, dy] = DIRECTION[side];
  return { x: x + (dx * w) / 2, y: y + (dy * h) / 2 };
}

// Pick which sides of the two nodes a connection should leave and enter.
function chooseSides(src, tgt) {
  const s = src.position, t = tgt.position;
  const S = sizeOf(src), T = sizeOf(tgt);
  const dx = t.x - s.x, dy = t.y - s.y;
  const gap = (S.h + T.h) / 2;

  if (dy > gap - 10) {
    // Target is below: the normal top-to-bottom flow. Decision branches leave
    // from the diamond's left/right corners when the target is off to one side.
    if (src.type === "condition" && Math.abs(dx) > S.w / 4) return [dx < 0 ? "left" : "right", "top"];
    return ["bottom", "top"];
  }
  if (dy < -(gap - 10)) {
    // Target is above (a loop back): go round the side.
    const side = dx < -20 ? "left" : "right";
    return [side, side];
  }
  // Roughly the same row: connect side to side.
  return dx >= 0 ? ["right", "left"] : ["left", "right"];
}

// Full route for a connection: SVG path, its midpoint (for the label).
export function route(src, tgt) {
  const [sSide, tSide] = chooseSides(src, tgt);
  const p0 = anchor(src, sSide);
  const p3 = anchor(tgt, tSide);
  const dist = Math.hypot(p3.x - p0.x, p3.y - p0.y);
  let k = Math.min(160, Math.max(30, dist * 0.45));
  if (sSide === tSide) k = Math.max(60, Math.abs(p3.x - p0.x) / 2 + 60); // loop round the side

  const [d0x, d0y] = DIRECTION[sSide];
  const [d3x, d3y] = DIRECTION[tSide];
  const c1 = { x: p0.x + d0x * k, y: p0.y + d0y * k };
  const c2 = { x: p3.x + d3x * k, y: p3.y + d3y * k };

  // Point halfway along the curve (cubic Bézier at t = 0.5).
  const mid = {
    x: 0.125 * p0.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * p3.x,
    y: 0.125 * p0.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * p3.y,
  };
  const d = `M ${p0.x} ${p0.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${p3.x} ${p3.y}`;
  return { d, mid };
}

// A temporary curve from a node's port to the mouse, while connecting.
export function previewRoute(src, point) {
  const p0 = anchor(src, "bottom");
  const k = Math.max(30, Math.abs(point.y - p0.y) * 0.5);
  return `M ${p0.x} ${p0.y} C ${p0.x} ${p0.y + k}, ${point.x} ${point.y - k}, ${point.x} ${point.y}`;
}

// The smallest box containing all nodes.
export function bounds(nodes) {
  if (!nodes.length) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of nodes) {
    const { w, h } = sizeOf(n);
    minX = Math.min(minX, n.position.x - w / 2);
    maxX = Math.max(maxX, n.position.x + w / 2);
    minY = Math.min(minY, n.position.y - h / 2);
    maxY = Math.max(maxY, n.position.y + h / 2);
  }
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

// ---------- Text wrapping (measured with a hidden canvas) ----------
export const LABEL_FONT = '600 13px Inter, "Segoe UI", system-ui, sans-serif';
export const LINE_HEIGHT = 16;
const measureCtx = document.createElement("canvas").getContext("2d");

export function textWidth(text, font = LABEL_FONT) {
  measureCtx.font = font;
  return measureCtx.measureText(String(text)).width;
}

export function wrapText(text, maxWidth, maxLines, font = LABEL_FONT) {
  measureCtx.font = font;
  const fits = (s) => measureCtx.measureText(s).width <= maxWidth;
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";

  for (let word of words) {
    // Break single words that are wider than the box.
    while (!fits(word)) {
      let cut = word.length - 1;
      while (cut > 1 && !fits(word.slice(0, cut))) cut--;
      if (line) { lines.push(line); line = ""; }
      lines.push(word.slice(0, cut));
      word = word.slice(cut);
    }
    const candidate = line ? `${line} ${word}` : word;
    if (fits(candidate)) line = candidate;
    else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);

  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1];
    while (last && !fits(`${last}…`)) last = last.slice(0, -1);
    kept[maxLines - 1] = `${last.trimEnd()}…`;
    return kept;
  }
  return lines.length ? lines : [""];
}
