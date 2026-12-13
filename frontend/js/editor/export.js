// Export and import: JSON, SVG and PNG diagrams. (Documentation comes from the server.)
const FORMAT = "workcanvas";
const FORMAT_VERSION = 1;
const PADDING = 40;
const STYLE_PROPS = ["fill", "fill-opacity", "stroke", "stroke-width", "stroke-dasharray", "stroke-opacity", "opacity", "font-family", "font-size", "font-weight"];

export function slugify(name) {
  return (name || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "workflow";
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const downloadText = (text, filename, type = "text/plain") =>
  downloadBlob(new Blob([text], { type: `${type};charset=utf-8` }), filename);

// ---------- JSON ----------
export function workflowToJson(wf) {
  return JSON.stringify({
    format: FORMAT,
    version: FORMAT_VERSION,
    exported_at: new Date().toISOString(),
    name: wf.name,
    description: wf.description,
    nodes: wf.nodes,
    edges: wf.edges,
  }, null, 2);
}

// Read a JSON file (exported by WorkCanvas, or the API's own format).
// Only the shape is checked here; the server validates every field on save.
export function parseWorkflowFile(text, filename = "") {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("This file isn't valid JSON.");
  }
  if (!data || typeof data !== "object" || !Array.isArray(data.nodes)) {
    throw new Error("This doesn't look like a WorkCanvas workflow (no list of steps found).");
  }
  const fallbackName = filename.replace(/\.json$/i, "").replace(/[-_]+/g, " ").trim();
  return {
    name: String(data.name || fallbackName || "Imported workflow").slice(0, 120),
    description: String(data.description || "").slice(0, 2000),
    nodes: data.nodes,
    edges: Array.isArray(data.edges) ? data.edges : [],
  };
}

// ---------- SVG ----------
// Convert any CSS colour (including color-mix() results) to plain rgb()/rgba(),
// which every SVG viewer understands.
const colorCtx = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
const colorCache = new Map();
function toRgb(color) {
  if (!color || color === "none" || color.startsWith("url(")) return color;
  if (colorCache.has(color)) return colorCache.get(color);
  colorCtx.clearRect(0, 0, 1, 1);
  colorCtx.fillStyle = "#000";
  colorCtx.fillStyle = color;
  colorCtx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = colorCtx.getImageData(0, 0, 1, 1).data;
  const out = a === 255 ? `rgb(${r}, ${g}, ${b})` : a === 0 ? "none" : `rgba(${r}, ${g}, ${b}, ${(a / 255).toFixed(3)})`;
  colorCache.set(color, out);
  return out;
}

// Build a standalone SVG file of the diagram: light theme, no selection,
// no problem markers or editing handles, with all styles written inline.
export function buildSvg(canvas) {
  const root = document.documentElement;
  const theme = root.getAttribute("data-theme");
  const selection = canvas.selection;
  const issues = canvas.issueIds;

  canvas.selection = null;
  canvas.issueIds = { nodes: new Map(), edges: new Map() };
  canvas.applyClasses();
  root.setAttribute("data-theme", "light");
  try {
    const live = canvas.svg;
    const box = canvas.viewport.getBBox();
    const clone = live.cloneNode(true);

    // Copy computed styles element by element (both trees have the same shape).
    const liveEls = [live, ...live.querySelectorAll("*")];
    const cloneEls = [clone, ...clone.querySelectorAll("*")];
    liveEls.forEach((el, i) => {
      const cs = getComputedStyle(el);
      const style = STYLE_PROPS.map((p) => {
        let v = cs.getPropertyValue(p);
        if (p === "fill" || p === "stroke") v = toRgb(v);
        return v ? `${p}:${v}` : "";
      }).filter(Boolean).join(";");
      cloneEls[i].setAttribute("style", style);
      cloneEls[i].removeAttribute("class");
      cloneEls[i].removeAttribute("data-id");
    });

    // Remove editor-only parts.
    clone.querySelectorAll("title").forEach((t) => t.remove());
    liveEls.forEach((el, i) => {
      if (el.matches?.(".port, .issue-badge, .edge-hit, .connect-preview")) cloneEls[i].remove();
    });

    const width = Math.ceil(box.width + PADDING * 2);
    const height = Math.ceil(box.height + PADDING * 2);
    const viewport = clone.querySelector("g");
    clone.querySelectorAll(":scope > g").forEach((g) => g.removeAttribute("transform"));
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.setAttribute("viewBox", `${box.x - PADDING} ${box.y - PADDING} ${width} ${height}`);
    clone.setAttribute("width", width);
    clone.setAttribute("height", height);
    clone.removeAttribute("role");
    clone.removeAttribute("style");
    const bg = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    Object.entries({ x: box.x - PADDING, y: box.y - PADDING, width, height, fill: "#ffffff" }).forEach(([k, v]) => bg.setAttribute(k, v));
    clone.insertBefore(bg, viewport);

    return { svg: new XMLSerializer().serializeToString(clone), width, height };
  } finally {
    if (theme) root.setAttribute("data-theme", theme); else root.removeAttribute("data-theme");
    canvas.selection = selection;
    canvas.issueIds = issues;
    canvas.applyClasses();
  }
}

// ---------- PNG ----------
export async function svgToPng({ svg, width, height }, scale = 2) {
  const maxSide = 8000; // browsers refuse very large canvases
  scale = Math.min(scale, maxSide / width, maxSide / height);
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const out = Object.assign(document.createElement("canvas"), { width: Math.round(width * scale), height: Math.round(height * scale) });
    out.getContext("2d").drawImage(img, 0, 0, out.width, out.height);
    return await new Promise((resolve, reject) =>
      out.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't create the image."))), "image/png"));
  } finally {
    URL.revokeObjectURL(url);
  }
}
