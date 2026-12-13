// The interactive SVG canvas: draws a workflow and handles dragging,
// connecting, selecting, panning and zooming.
//
// The canvas only *displays* the workflow and reports what the user did
// through callbacks; the editor page owns the data, history and saving.
import { sizeOf, route, previewRoute, anchor, snap, bounds, wrapText, textWidth, LABEL_BOX, LINE_HEIGHT } from "./geometry.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 2.5;

function el(tag, attrs = {}, children = []) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) node.setAttribute(k, v);
  for (const child of children) node.appendChild(child);
  return node;
}

function shapeFor(node) {
  const { w, h } = sizeOf(node);
  if (node.type === "condition") {
    return el("polygon", { class: "shape", points: `0,${-h / 2} ${w / 2},0 0,${h / 2} ${-w / 2},0` });
  }
  const radius = node.type === "start" || node.type === "end" ? h / 2 : 12;
  return el("rect", { class: "shape", x: -w / 2, y: -h / 2, width: w, height: h, rx: radius });
}

function labelFor(node) {
  const box = LABEL_BOX[node.type] || LABEL_BOX.action;
  const lines = wrapText(node.label || "Untitled step", box.width, box.lines);
  const text = el("text", { class: "node-label", "text-anchor": "middle", "dominant-baseline": "central" });
  lines.forEach((line, i) => {
    const tspan = el("tspan", { x: 0, y: (i - (lines.length - 1) / 2) * LINE_HEIGHT });
    tspan.textContent = line; // textContent: always plain text, never HTML
    text.appendChild(tspan);
  });
  return text;
}

export class WorkflowCanvas {
  /**
   * @param {HTMLElement} container
   * @param {object} callbacks  onSelect(selection), onMoveEnd(), onConnect(sourceId, targetId),
   *                            onEditNode(id), onViewChange()
   */
  constructor(container, callbacks) {
    this.container = container;
    this.cb = callbacks;
    this.workflow = { nodes: [], edges: [] };
    this.selection = null;            // { kind: "node" | "edge", id }
    this.issueIds = { nodes: new Map(), edges: new Map() };
    this.view = { x: 0, y: 0, scale: 1 };
    this.gesture = null;

    this.svg = el("svg", { class: "canvas-svg", role: "img", "aria-label": "Workflow diagram" });
    const defs = el("defs");
    for (const [id, cls] of [["arrow", "arrow"], ["arrow-selected", "arrow selected"], ["arrow-error", "arrow error"]]) {
      defs.appendChild(el("marker", { id: `wc-${id}`, viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 8, markerHeight: 8, orient: "auto-start-reverse", markerUnits: "userSpaceOnUse" },
        [el("path", { class: cls, d: "M 0 0 L 10 5 L 0 10 z" })]));
    }
    this.svg.appendChild(defs);
    this.viewport = el("g", { class: "viewport" });
    this.edgeLayer = el("g", { class: "edges" });
    this.nodeLayer = el("g", { class: "nodes" });
    this.preview = el("path", { class: "connect-preview", "marker-end": "url(#wc-arrow-selected)" });
    this.viewport.append(this.edgeLayer, this.nodeLayer, this.preview);
    this.svg.appendChild(this.viewport);
    container.appendChild(this.svg);

    this.onPointerDown = this.onPointerDown.bind(this);
    this.onPointerMove = this.onPointerMove.bind(this);
    this.onPointerUp = this.onPointerUp.bind(this);
    this.onWheel = this.onWheel.bind(this);
    this.svg.addEventListener("pointerdown", this.onPointerDown);
    this.svg.addEventListener("pointermove", this.onPointerMove);
    this.svg.addEventListener("pointerup", this.onPointerUp);
    this.svg.addEventListener("pointercancel", this.onPointerUp);
    this.svg.addEventListener("wheel", this.onWheel, { passive: false });
  }

  destroy() {
    this.svg.remove();
  }

  // ---------- Drawing ----------
  setWorkflow(workflow) {
    this.workflow = workflow;
    this.render();
  }

  nodeById(id) {
    return this.workflow.nodes.find((n) => n.id === id);
  }

  render() {
    this.nodeLayer.replaceChildren(...this.workflow.nodes.map((n) => this.drawNode(n)));
    this.edgeLayer.replaceChildren(...this.workflow.edges.map((e) => this.drawEdge(e)).filter(Boolean));
    this.applyClasses();
  }

  drawNode(node) {
    const { w, h } = sizeOf(node);
    const port = anchor({ ...node, position: { x: 0, y: 0 } }, "bottom");
    const g = el("g", { class: `node node-${node.type}`, "data-id": node.id, transform: `translate(${node.position.x} ${node.position.y})` }, [
      shapeFor(node),
      labelFor(node),
      el("g", { class: "issue-badge", transform: `translate(${node.type === "condition" ? w / 4 : w / 2 - 6} ${node.type === "condition" ? -h / 4 - 6 : -h / 2 + 6})` }, [
        el("circle", { r: 9 }),
        Object.assign(el("text", { "text-anchor": "middle", "dominant-baseline": "central" }), { textContent: "!" }),
      ]),
    ]);
    if (node.type !== "end") {
      // Drag from this dot to another step to connect them.
      g.appendChild(el("circle", { class: "port", cx: port.x, cy: port.y, r: 7 }, [
        Object.assign(el("title"), { textContent: "Drag to connect to another step" }),
      ]));
    }
    return g;
  }

  drawEdge(edge) {
    const src = this.nodeById(edge.source);
    const tgt = this.nodeById(edge.target);
    if (!src || !tgt || src === tgt) return null; // broken connections are listed under Problems
    const { d, mid } = route(src, tgt);
    const g = el("g", { class: "edge", "data-id": edge.id }, [
      el("path", { class: "edge-hit", d }),
      el("path", { class: "edge-line", d, "marker-end": "url(#wc-arrow)" }),
    ]);
    if (edge.label) {
      const text = el("text", { class: "edge-label-text", "text-anchor": "middle", "dominant-baseline": "central", x: mid.x, y: mid.y });
      text.textContent = edge.label;
      const width = Math.max(28, textWidth(edge.label, '600 12px Inter, "Segoe UI", system-ui, sans-serif') + 18);
      g.appendChild(el("g", { class: "edge-label" }, [
        el("rect", { x: mid.x - width / 2, y: mid.y - 11, width, height: 22, rx: 11 }),
        text,
      ]));
    }
    return g;
  }

  // Move one node and its connections without redrawing everything (used while dragging).
  updateNode(id) {
    const node = this.nodeById(id);
    const g = this.nodeLayer.querySelector(`.node[data-id="${CSS.escape(id)}"]`);
    if (g && node) g.setAttribute("transform", `translate(${node.position.x} ${node.position.y})`);
    for (const edge of this.workflow.edges) {
      if (edge.source !== id && edge.target !== id) continue;
      const old = this.edgeLayer.querySelector(`.edge[data-id="${CSS.escape(edge.id)}"]`);
      const fresh = this.drawEdge(edge);
      if (old && fresh) old.replaceWith(fresh);
    }
    this.applyClasses();
  }

  // ---------- Selection and problem highlighting ----------
  select(selection) {
    this.selection = selection;
    this.applyClasses();
  }

  setIssues(validation) {
    const map = (list, key) => {
      const m = new Map();
      for (const issue of list) if (issue[key]) m.set(issue[key], m.get(issue[key]) === "error" ? "error" : issue.level);
      return m;
    };
    const all = [
      ...(validation?.errors || []).map((i) => ({ ...i, level: "error" })),
      ...(validation?.warnings || []).map((i) => ({ ...i, level: "warning" })),
    ];
    this.issueIds = { nodes: map(all, "node_id"), edges: map(all, "edge_id") };
    this.applyClasses();
  }

  applyClasses() {
    const sel = this.selection;
    for (const g of this.nodeLayer.children) {
      const id = g.dataset.id;
      const level = this.issueIds.nodes.get(id);
      g.classList.toggle("selected", sel?.kind === "node" && sel.id === id);
      g.classList.toggle("has-error", level === "error");
      g.classList.toggle("has-warning", level === "warning");
    }
    for (const g of this.edgeLayer.children) {
      const id = g.dataset.id;
      const selected = sel?.kind === "edge" && sel.id === id;
      const error = this.issueIds.edges.get(id) === "error";
      g.classList.toggle("selected", selected);
      g.classList.toggle("has-error", error);
      g.querySelector(".edge-line").setAttribute("marker-end", `url(#wc-${selected ? "arrow-selected" : error ? "arrow-error" : "arrow"})`);
    }
  }

  // ---------- Pan and zoom ----------
  applyView() {
    const { x, y, scale } = this.view;
    this.viewport.setAttribute("transform", `translate(${x} ${y}) scale(${scale})`);
    // Move the dotted grid background with the canvas.
    const size = 20 * scale;
    this.container.style.backgroundSize = `${size}px ${size}px`;
    this.container.style.backgroundPosition = `${x}px ${y}px`;
    this.cb.onViewChange?.();
  }

  get zoom() { return this.view.scale; }

  zoomBy(factor, screenPoint) {
    const rect = this.svg.getBoundingClientRect();
    const p = screenPoint || { x: rect.width / 2, y: rect.height / 2 };
    const scale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, this.view.scale * factor));
    const k = scale / this.view.scale;
    this.view.x = p.x - (p.x - this.view.x) * k;
    this.view.y = p.y - (p.y - this.view.y) * k;
    this.view.scale = scale;
    this.applyView();
  }

  fit(padding = 60) {
    const rect = this.svg.getBoundingClientRect();
    const b = bounds(this.workflow.nodes);
    if (!b || !rect.width) {
      this.view = { x: rect.width / 2, y: 80, scale: 1 };
      return this.applyView();
    }
    const scale = Math.min(1.1, Math.max(MIN_ZOOM,
      Math.min((rect.width - padding * 2) / b.width, (rect.height - padding * 2) / b.height)));
    this.view = {
      scale,
      x: rect.width / 2 - (b.minX + b.width / 2) * scale,
      y: rect.height / 2 - (b.minY + b.height / 2) * scale,
    };
    this.applyView();
  }

  // Scroll so a node is visible in the middle of the canvas.
  centerOn(id) {
    const node = this.nodeById(id);
    if (!node) return;
    const rect = this.svg.getBoundingClientRect();
    this.view.x = rect.width / 2 - node.position.x * this.view.scale;
    this.view.y = rect.height / 2 - node.position.y * this.view.scale;
    this.applyView();
  }

  // The canvas point at the middle of the visible area (where new steps appear).
  visibleCenter() {
    const rect = this.svg.getBoundingClientRect();
    return this.toWorld(rect.left + rect.width / 2, rect.top + rect.height / 2);
  }

  toWorld(clientX, clientY) {
    const rect = this.svg.getBoundingClientRect();
    return {
      x: (clientX - rect.left - this.view.x) / this.view.scale,
      y: (clientY - rect.top - this.view.y) / this.view.scale,
    };
  }

  // ---------- Mouse / touch ----------
  nodeIdAt(clientX, clientY) {
    const target = document.elementFromPoint(clientX, clientY);
    const g = target && target.closest && target.closest(".node");
    return g && this.svg.contains(g) ? g.dataset.id : null;
  }

  onPointerDown(e) {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    // We call preventDefault below (so dragging doesn't select text), which would
    // also stop a text box in the side panel from losing focus and saving its edit.
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    const port = e.target.closest(".port");
    const nodeEl = e.target.closest(".node");
    const edgeEl = e.target.closest(".edge");

    if (port && nodeEl) {
      this.gesture = { type: "connect", source: nodeEl.dataset.id };
      this.svg.classList.add("connecting");
    } else if (nodeEl) {
      const node = this.nodeById(nodeEl.dataset.id);
      const p = this.toWorld(e.clientX, e.clientY);
      this.gesture = { type: "drag", id: node.id, dx: p.x - node.position.x, dy: p.y - node.position.y, moved: false, startX: e.clientX, startY: e.clientY };
      this.cb.onSelect({ kind: "node", id: node.id });
      // Double-click detection (the browser's dblclick event goes to the
      // canvas, not the step, because of pointer capture).
      const now = Date.now();
      if (this.lastTap && this.lastTap.id === node.id && now - this.lastTap.time < 350) this.cb.onEditNode?.(node.id);
      this.lastTap = { id: node.id, time: now };
    } else if (edgeEl) {
      this.cb.onSelect({ kind: "edge", id: edgeEl.dataset.id });
      return;
    } else {
      this.gesture = { type: "pan", startX: e.clientX, startY: e.clientY, x: this.view.x, y: this.view.y, moved: false };
      this.svg.classList.add("panning");
    }
    try { this.svg.setPointerCapture(e.pointerId); } catch { /* pointer already released */ }
    e.preventDefault();
  }

  onPointerMove(e) {
    const g = this.gesture;
    if (!g) return;
    if (g.type === "pan") {
      this.view.x = g.x + (e.clientX - g.startX);
      this.view.y = g.y + (e.clientY - g.startY);
      g.moved = g.moved || Math.abs(e.clientX - g.startX) + Math.abs(e.clientY - g.startY) > 3;
      this.applyView();
    } else if (g.type === "drag") {
      if (!g.moved && Math.abs(e.clientX - g.startX) + Math.abs(e.clientY - g.startY) < 3) return;
      g.moved = true;
      const p = this.toWorld(e.clientX, e.clientY);
      const node = this.nodeById(g.id);
      node.position = { x: snap(p.x - g.dx), y: snap(p.y - g.dy) };
      this.updateNode(g.id);
    } else if (g.type === "connect") {
      const src = this.nodeById(g.source);
      this.preview.setAttribute("d", previewRoute(src, this.toWorld(e.clientX, e.clientY)));
      const over = this.nodeIdAt(e.clientX, e.clientY);
      for (const n of this.nodeLayer.children) n.classList.toggle("connect-target", n.dataset.id === over && over !== g.source);
    }
  }

  onPointerUp(e) {
    const g = this.gesture;
    this.gesture = null;
    this.svg.classList.remove("panning", "connecting");
    if (!g) return;
    try { this.svg.releasePointerCapture(e.pointerId); } catch { /* not captured */ }

    if (g.type === "pan" && !g.moved) this.cb.onSelect(null); // a click on empty space clears the selection
    if (g.type === "drag" && g.moved) this.cb.onMoveEnd();
    if (g.type === "connect") {
      this.preview.removeAttribute("d");
      for (const n of this.nodeLayer.children) n.classList.remove("connect-target");
      const target = this.nodeIdAt(e.clientX, e.clientY);
      if (target) this.cb.onConnect(g.source, target);
    }
  }

  onWheel(e) {
    e.preventDefault();
    const rect = this.svg.getBoundingClientRect();
    this.zoomBy(Math.exp(-e.deltaY * 0.0015), { x: e.clientX - rect.left, y: e.clientY - rect.top });
  }
}
