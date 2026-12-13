// Visual workflow editor.
//
// Layout:  toolbar (name, undo/redo, zoom, save)
//          palette (add steps) | canvas (diagram) | side panel (Inspect / Problems / Explain)
//
// This file owns the workflow data, undo history, validation and saving.
// Drawing and mouse handling live in editor/canvas.js.
import { api } from "../api.js";
import { getHealth } from "../status.js";
import { html, raw, ic, render, toast, setLoading, plural, STEP_TYPE_NAMES } from "../ui.js";
import { aiSetupNotice } from "../components.js";
import { WorkflowCanvas } from "../editor/canvas.js";
import { History } from "../editor/history.js";
import { snap } from "../editor/geometry.js";
import { buildSvg, svgToPng, downloadBlob, downloadText, workflowToJson, slugify } from "../editor/export.js";

const DEFAULT_LABELS = { start: "Start", action: "New action", condition: "Decision?", end: "End" };
const STEP_HELP = {
  start: "What triggers the workflow. Use exactly one.",
  action: "Something that gets done.",
  condition: "A question with two or more answers (e.g. Yes / No).",
  end: "Where the workflow finishes.",
};

const clone = (v) => JSON.parse(JSON.stringify(v));
const graphOf = (wf) => ({ name: wf.name, description: wf.description, nodes: wf.nodes, edges: wf.edges });

function nextId(prefix, items) {
  const used = new Set(items.map((i) => i.id));
  let n = items.reduce((max, i) => {
    const m = new RegExp(`^${prefix}(\\d+)$`).exec(i.id);
    return m ? Math.max(max, Number(m[1])) : max;
  }, 0) + 1;
  while (used.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}

function newWorkflow() {
  return {
    id: null,
    name: "Untitled workflow",
    description: "",
    nodes: [
      { id: "n1", type: "start", label: "Start", description: "", position: { x: 0, y: 0 } },
      { id: "n2", type: "end", label: "End", description: "", position: { x: 0, y: 180 } },
    ],
    edges: [{ id: "e1", source: "n1", target: "n2", label: "" }],
  };
}

function paletteShape(type) {
  const shapes = {
    start: '<rect x="2" y="7" width="20" height="10" rx="5"/>',
    action: '<rect x="2" y="6" width="20" height="12" rx="3"/>',
    condition: '<path d="M12 3l9 9-9 9-9-9z"/>',
    end: '<rect x="2" y="7" width="20" height="10" rx="5"/><path d="M8 12h8"/>',
  };
  return `<svg class="icon palette-shape palette-${type}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">${shapes[type]}</svg>`;
}

export default {
  title: "Editor",
  layout: "full",

  async render(view, ctx) {
    // ---------- Load ----------
    let wf;
    if (ctx.params.id === "new") {
      wf = newWorkflow();
    } else {
      render(view, html`<div class="loading-block"><span class="spinner"></span>Loading workflow…</div>`);
      try {
        wf = await api.getWorkflow(ctx.params.id);
      } catch (error) {
        if (!ctx.isActive()) return;
        render(view, html`<div class="view-message"><div class="card empty">
          <div class="empty-icon">${ic("alert")}</div>
          <h3>${error.status === 404 ? "Workflow not found" : "Couldn't open this workflow"}</h3>
          <p>${error.status === 404 ? "It may have been deleted." : error.message}</p>
          <a class="btn btn-primary" href="#/workflows">Back to saved workflows</a></div></div>`);
        return;
      }
      if (!ctx.isActive()) return;
    }

    // ---------- State ----------
    let savedJson = JSON.stringify(graphOf(wf));
    const history = new History(graphOf(wf));
    let selection = null;
    let validation = { valid: true, errors: [], warnings: [] };
    let explanation = null;       // { data, stale } or { error }
    let tab = "inspect";
    let validateTimer = null;
    let validateRun = 0;
    let saving = false;

    const isDirty = () => JSON.stringify(graphOf(wf)) !== savedJson;
    const nodeById = (id) => wf.nodes.find((n) => n.id === id);
    const edgeById = (id) => wf.edges.find((e) => e.id === id);

    // ---------- Layout ----------
    render(view, html`
      <div class="editor">
        <div class="editor-toolbar">
          <label class="sr-only" for="ed-name">Workflow name</label>
          <input class="editor-name" id="ed-name" maxlength="120" value="${wf.name}">
          <span id="ed-dirty"></span>
          <span class="spacer"></span>
          <div class="tool-group">
            <button class="btn btn-ghost btn-icon" id="ed-undo" title="Undo (Ctrl+Z)" aria-label="Undo">${ic("undo")}</button>
            <button class="btn btn-ghost btn-icon" id="ed-redo" title="Redo (Ctrl+Y)" aria-label="Redo">${ic("redo")}</button>
          </div>
          <div class="tool-group">
            <button class="btn btn-ghost btn-icon" id="ed-zoom-out" title="Zoom out" aria-label="Zoom out">${ic("minus")}</button>
            <span class="zoom-label" id="ed-zoom">100%</span>
            <button class="btn btn-ghost btn-icon" id="ed-zoom-in" title="Zoom in" aria-label="Zoom in">${ic("plus")}</button>
            <button class="btn btn-ghost btn-icon" id="ed-fit" title="Fit to screen" aria-label="Fit to screen">${ic("maximize")}</button>
            <button class="btn btn-ghost btn-sm" id="ed-arrange" title="Arrange steps neatly">${ic("layout")}<span class="btn-label">Auto-arrange</span></button>
          </div>
          <button class="btn btn-ghost btn-sm" id="ed-status" title="Show problems"></button>
          <div class="menu-wrap">
            <button class="btn btn-secondary" id="ed-export" aria-haspopup="menu" aria-expanded="false">${ic("download")}<span class="btn-label">Export</span>${ic("chevronDown")}</button>
            <div class="menu" id="ed-export-menu" role="menu" hidden>
              <button role="menuitem" data-export="docs">${ic("file")}<span>View documentation…</span></button>
              <div class="menu-sep"></div>
              <div class="menu-label">Download</div>
              <button role="menuitem" data-export="json">${ic("code")}<span>Workflow data <small>.json</small></span></button>
              <button role="menuitem" data-export="svg">${ic("canvas")}<span>Diagram <small>.svg</small></span></button>
              <button role="menuitem" data-export="png">${ic("image")}<span>Image <small>.png</small></span></button>
              <button role="menuitem" data-export="md">${ic("file")}<span>Documentation <small>.md</small></span></button>
              <button role="menuitem" data-export="txt">${ic("file")}<span>Documentation <small>.txt</small></span></button>
            </div>
          </div>
          <button class="btn btn-primary" id="ed-save" title="Save (Ctrl+S)">${ic("save")}<span class="btn-label">Save</span></button>
        </div>

        <div class="editor-body">
          <div class="palette" role="toolbar" aria-label="Add a step">
            ${["start", "action", "condition", "end"].map((type) => html`
              <button class="palette-item" data-add="${type}" title="Add ${STEP_TYPE_NAMES[type]} step: ${STEP_HELP[type]}">
                ${raw(paletteShape(type))}<span>${STEP_TYPE_NAMES[type]}</span></button>`)}
          </div>

          <div class="canvas-wrap" id="ed-canvas">
            <div class="canvas-hint" id="ed-hint" hidden>${ic("plus")} Add a <b>Start</b> step from the toolbar on the left to begin.</div>
            <div class="canvas-help">Drag steps to move · drag from a step's dot to connect · scroll to zoom · drag the background to pan</div>
          </div>

          <aside class="panel">
            <div class="tabs" role="tablist">
              <button class="tab" role="tab" data-tab="inspect">Inspect</button>
              <button class="tab" role="tab" data-tab="problems">Problems <span class="tab-count" id="ed-count"></span></button>
              <button class="tab" role="tab" data-tab="explain">${ic("sparkles")}Explain</button>
            </div>
            <div class="panel-body" id="ed-panel"></div>
          </aside>
        </div>
      </div>`);

    const $ = (sel) => view.querySelector(sel);
    const nameInput = $("#ed-name");
    const panel = $("#ed-panel");

    // ---------- Canvas ----------
    const canvas = new WorkflowCanvas($("#ed-canvas"), {
      onSelect: (sel) => setSelection(sel),
      onMoveEnd: () => changed({ panel: false }),
      onConnect: (source, target) => connect(source, target),
      onEditNode: (id) => { setSelection({ kind: "node", id }); focusField("#f-label"); },
      onViewChange: () => { $("#ed-zoom").textContent = `${Math.round(canvas.zoom * 100)}%`; },
    });
    canvas.setWorkflow(wf);
    requestAnimationFrame(() => canvas.fit());

    // ---------- Changes, history, dirty state ----------
    // Call after any change to the workflow.
    function changed({ record = true, panel: redrawPanel = true } = {}) {
      canvas.render();
      if (record) history.push(graphOf(wf));
      if (explanation && explanation.data) explanation.stale = true;
      updateToolbar();
      scheduleValidate();
      if (redrawPanel) renderPanel();
    }

    function updateToolbar() {
      $("#ed-undo").disabled = !history.canUndo;
      $("#ed-redo").disabled = !history.canRedo;
      render($("#ed-dirty"), isDirty()
        ? html`<span class="badge badge-warn">Unsaved changes</span>`
        : html`<span class="badge badge-neutral">${wf.id ? "Saved" : "Not saved yet"}</span>`);
      $("#ed-hint").hidden = wf.nodes.length > 0;
    }

    function restore(state) {
      if (!state) return;
      Object.assign(wf, clone(state));
      nameInput.value = wf.name;
      if (selection && !(selection.kind === "node" ? nodeById(selection.id) : edgeById(selection.id))) selection = null;
      canvas.select(selection);
      changed({ record: false });
    }
    const undo = () => restore(history.undo());
    const redo = () => restore(history.redo());

    // ---------- Validation (runs on the server, shortly after each change) ----------
    function scheduleValidate() {
      clearTimeout(validateTimer);
      validateTimer = setTimeout(runValidate, 350);
    }

    async function runValidate() {
      const run = ++validateRun;
      try {
        const result = await api.validate({ nodes: wf.nodes, edges: wf.edges });
        if (run !== validateRun || !ctx.isActive()) return; // a newer check has started
        validation = result;
        canvas.setIssues(result);
        renderStatus();
        if (tab === "problems") renderPanel();
      } catch {
        // Validation is a helper; if it fails, editing still works.
      }
    }

    function renderStatus() {
      const errors = validation.errors.length, warnings = validation.warnings.length;
      render($("#ed-status"), errors
        ? html`<span class="badge badge-error">${ic("alert")}${plural(errors, "problem")}</span>`
        : warnings
          ? html`<span class="badge badge-warn">${ic("info")}${plural(warnings, "suggestion")}</span>`
          : html`<span class="badge badge-ok">${ic("check")}Valid</span>`);
      const count = $("#ed-count");
      count.textContent = errors + warnings || "";
      count.className = `tab-count ${errors ? "error" : warnings ? "warn" : ""}`;
    }

    // ---------- Selection ----------
    function setSelection(sel) {
      selection = sel;
      canvas.select(sel);
      if (sel) tab = "inspect";
      renderPanel();
    }

    function focusField(selector) {
      requestAnimationFrame(() => { const f = panel.querySelector(selector); if (f) { f.focus(); f.select?.(); } });
    }

    // ---------- Editing actions ----------
    function addNode(type) {
      const c = canvas.visibleCenter();
      let pos = { x: snap(c.x), y: snap(c.y) };
      while (wf.nodes.some((n) => Math.abs(n.position.x - pos.x) < 40 && Math.abs(n.position.y - pos.y) < 40)) {
        pos = { x: pos.x + 40, y: pos.y + 40 };
      }
      const node = { id: nextId("n", wf.nodes), type, label: DEFAULT_LABELS[type], description: "", position: pos };
      wf.nodes.push(node);
      selection = { kind: "node", id: node.id };
      canvas.select(selection);
      tab = "inspect";
      changed();
      focusField("#f-label");
    }

    function nextBranchLabel(sourceId) {
      const labels = wf.edges.filter((e) => e.source === sourceId).map((e) => e.label.trim().toLowerCase());
      if (!labels.includes("yes")) return "Yes";
      if (!labels.includes("no")) return "No";
      return `Option ${labels.length + 1}`;
    }

    function connect(sourceId, targetId) {
      const src = nodeById(sourceId), tgt = nodeById(targetId);
      if (!src || !tgt || src === tgt) return;
      if (src.type === "end") return toast("An end step can't lead anywhere. Change its type first.", "warning");
      if (tgt.type === "start") return toast("Nothing can lead into the start step.", "warning");
      if (wf.edges.some((e) => e.source === sourceId && e.target === targetId)) return toast("These steps are already connected.", "info");
      const edge = { id: nextId("e", wf.edges), source: sourceId, target: targetId, label: src.type === "condition" ? nextBranchLabel(sourceId) : "" };
      wf.edges.push(edge);
      selection = { kind: "edge", id: edge.id };
      canvas.select(selection);
      tab = "inspect";
      changed();
    }

    function deleteSelection() {
      if (!selection) return;
      if (selection.kind === "node") {
        const node = nodeById(selection.id);
        wf.nodes = wf.nodes.filter((n) => n.id !== selection.id);
        wf.edges = wf.edges.filter((e) => e.source !== selection.id && e.target !== selection.id);
        toast(`Deleted "${node ? node.label : "step"}". Press Ctrl+Z to undo.`, "info", 3000);
      } else {
        wf.edges = wf.edges.filter((e) => e.id !== selection.id);
      }
      selection = null;
      canvas.select(null);
      changed();
    }

    async function arrange() {
      try {
        const laid = await api.layout({ nodes: wf.nodes, edges: wf.edges });
        const pos = Object.fromEntries(laid.nodes.map((n) => [n.id, n.position]));
        wf.nodes.forEach((n) => { if (pos[n.id]) n.position = pos[n.id]; });
        changed({ panel: false });
        canvas.fit();
      } catch (error) {
        toast(`Couldn't arrange: ${error.message}`, "error");
      }
    }

    async function save() {
      if (saving) return;
      wf.name = nameInput.value.trim() || "Untitled workflow";
      nameInput.value = wf.name;
      const button = $("#ed-save");
      saving = true;
      setLoading(button, true, "Saving…");
      try {
        const payload = graphOf(wf);
        if (wf.id) {
          await api.updateWorkflow(wf.id, payload);
        } else {
          const created = await api.createWorkflow(payload);
          wf.id = created.id;
          ctx.replacePath(`/editor/${created.id}`);
        }
        savedJson = JSON.stringify(payload);
        history.push(graphOf(wf));
        const problems = validation.errors.length;
        toast(problems ? `Saved. ${plural(problems, "problem")} still to fix.` : `Saved "${wf.name}".`, problems ? "warning" : "success");
      } catch (error) {
        toast(`Couldn't save: ${error.message}`, "error");
      } finally {
        saving = false;
        if (ctx.isActive()) { setLoading(button, false); updateToolbar(); }
      }
    }

    async function explain() {
      explanation = { loading: true };
      renderPanel();
      try {
        const data = await api.explain(graphOf(wf));
        explanation = { data, stale: false };
      } catch (error) {
        explanation = { error: error.message };
      }
      if (ctx.isActive() && tab === "explain") renderPanel();
    }

    // ---------- Export ----------
    const fileBase = () => slugify(wf.name);
    const docRequest = (format) => ({
      ...graphOf(wf),
      format,
      explanation: explanation && explanation.data && !explanation.stale ? explanation.data : null,
    });

    async function runExport(kind) {
      try {
        if (kind === "docs") return openDocs();
        if (kind === "json") {
          downloadText(workflowToJson(wf), `${fileBase()}.json`, "application/json");
        } else if (kind === "svg" || kind === "png") {
          if (!wf.nodes.length) return toast("Add some steps before exporting the diagram.", "warning");
          const built = buildSvg(canvas);
          if (kind === "svg") downloadText(built.svg, `${fileBase()}.svg`, "image/svg+xml");
          else downloadBlob(await svgToPng(built, 2), `${fileBase()}.png`);
        } else {
          const doc = await api.document(docRequest(kind === "md" ? "markdown" : "text"));
          downloadText(doc.content, doc.filename, kind === "md" ? "text/markdown" : "text/plain");
        }
        toast("Download started.", "success", 2500);
      } catch (error) {
        toast(`Export failed: ${error.message}`, "error");
      }
    }

    async function openDocs() {
      const dialog = document.createElement("dialog");
      dialog.className = "dialog dialog-wide";
      let format = "markdown";
      let doc = null;
      document.body.appendChild(dialog);

      async function load() {
        render(dialog.querySelector("#doc-body"), html`<div class="loading-block"><span class="spinner"></span>Writing documentation…</div>`);
        try {
          doc = await api.document(docRequest(format));
          const pre = document.createElement("pre");
          pre.className = "doc-preview";
          pre.textContent = doc.content;
          dialog.querySelector("#doc-body").replaceChildren(pre);
        } catch (error) {
          doc = null;
          render(dialog.querySelector("#doc-body"), html`<div class="mini-issue error">${ic("alert")}${error.message}</div>`);
        }
      }

      render(dialog, html`
        <div class="dialog-body">
          <div class="row" style="margin-bottom:12px">
            <h2 style="margin:0">Documentation</h2><span class="spacer"></span>
            <div class="segmented" role="group" aria-label="Format">
              <button class="active" data-format="markdown">Markdown</button><button data-format="text">Plain text</button>
            </div>
          </div>
          <p class="small muted" style="margin-bottom:12px">Generated from the workflow's steps, branches and validation${
            explanation && explanation.data && !explanation.stale ? ", including the AI explanation" : ". Tip: run Explain first to include plain-language descriptions"}.</p>
          <div id="doc-body"></div>
        </div>
        <div class="dialog-actions">
          <button class="btn btn-secondary" id="doc-copy">${ic("copy")}Copy</button>
          <button class="btn btn-primary" id="doc-download">${ic("download")}Download</button>
          <button class="btn btn-ghost" id="doc-close">Close</button>
        </div>`);

      dialog.querySelectorAll("[data-format]").forEach((b) => b.addEventListener("click", () => {
        format = b.dataset.format;
        dialog.querySelectorAll("[data-format]").forEach((x) => x.classList.toggle("active", x === b));
        load();
      }));
      dialog.querySelector("#doc-copy").addEventListener("click", async () => {
        if (!doc) return;
        try { await navigator.clipboard.writeText(doc.content); toast("Copied to clipboard.", "success", 2000); }
        catch { toast("Couldn't copy. Select the text and press Ctrl+C instead.", "warning"); }
      });
      dialog.querySelector("#doc-download").addEventListener("click", () => {
        if (doc) downloadText(doc.content, doc.filename, format === "markdown" ? "text/markdown" : "text/plain");
      });
      dialog.querySelector("#doc-close").addEventListener("click", () => { dialog.close(); dialog.remove(); });
      dialog.addEventListener("close", () => dialog.remove()); // Escape key
      dialog.showModal();
      await load();
    }

    const exportButton = $("#ed-export");
    const exportMenu = $("#ed-export-menu");
    const setMenu = (open) => { exportMenu.hidden = !open; exportButton.setAttribute("aria-expanded", String(open)); };
    exportButton.addEventListener("click", (e) => { e.stopPropagation(); setMenu(exportMenu.hidden); });
    exportMenu.addEventListener("click", (e) => {
      const item = e.target.closest("[data-export]");
      if (!item) return;
      setMenu(false);
      runExport(item.dataset.export);
    });
    const closeMenu = (e) => { if (!exportMenu.hidden && !e.target.closest(".menu-wrap")) setMenu(false); };
    document.addEventListener("click", closeMenu);

    // ---------- Side panel ----------
    function renderPanel() {
      view.querySelectorAll(".tab").forEach((t) => {
        t.classList.toggle("active", t.dataset.tab === tab);
        t.setAttribute("aria-selected", String(t.dataset.tab === tab));
      });
      if (tab === "problems") return renderProblems();
      if (tab === "explain") return renderExplain();
      if (selection?.kind === "node" && nodeById(selection.id)) return renderNodeInspector(nodeById(selection.id));
      if (selection?.kind === "edge" && edgeById(selection.id)) return renderEdgeInspector(edgeById(selection.id));
      return renderWorkflowInspector();
    }

    function renderNodeInspector(node) {
      const outgoing = wf.edges.filter((e) => e.source === node.id);
      const others = wf.nodes.filter((n) => n.id !== node.id && n.type !== "start" && !outgoing.some((e) => e.target === n.id));
      const issues = [...validation.errors, ...validation.warnings].filter((i) => i.node_id === node.id);
      render(panel, html`
        <div class="panel-title"><span class="type-dot type-${node.type}"></span>${STEP_TYPE_NAMES[node.type]} step
          <span class="muted small">· ${node.id}</span></div>
        ${issues.map((i) => html`<div class="mini-issue ${validation.errors.includes(i) ? "error" : "warn"}">${ic("alert")}${i.message}</div>`)}
        <div class="field"><label for="f-type">Type</label>
          <select class="select" id="f-type">${["start", "action", "condition", "end"].map((t) =>
            html`<option value="${t}" ${t === node.type ? html`selected` : ""}>${STEP_TYPE_NAMES[t]}</option>`)}</select>
          <span class="field-hint">${STEP_HELP[node.type]}</span></div>
        <div class="field"><label for="f-label">Label</label>
          <input class="input" id="f-label" maxlength="200" value="${node.label}"></div>
        <div class="field"><label for="f-desc">Description</label>
          <textarea class="textarea" id="f-desc" rows="3" maxlength="2000" placeholder="What happens at this step?">${node.description}</textarea></div>
        ${node.type !== "end" ? html`
          <div class="field"><span class="label">Leads to</span>
            ${outgoing.length ? html`<div class="conn-list">${outgoing.map((e) => html`
              <button class="conn" data-edge="${e.id}">${e.label ? html`<b>${e.label}</b>` : ""}${ic("arrowRight")}<span>${nodeById(e.target)?.label || e.target}</span></button>`)}</div>`
              : html`<p class="small muted">Nothing yet. Drag from the dot under this step to another step, or choose one below.</p>`}
            ${others.length ? html`<select class="select" id="f-connect"><option value="">+ Connect to…</option>
              ${others.map((n) => html`<option value="${n.id}">${n.label}</option>`)}</select>` : ""}
          </div>` : ""}
        <button class="btn btn-secondary btn-danger-text" id="f-delete">${ic("trash")}Delete step</button>`);

      const label = panel.querySelector("#f-label");
      label.addEventListener("input", () => { node.label = label.value; canvas.render(); updateToolbar(); });
      label.addEventListener("change", () => {
        if (!label.value.trim()) { node.label = DEFAULT_LABELS[node.type]; label.value = node.label; }
        changed({ panel: false });
      });
      const desc = panel.querySelector("#f-desc");
      desc.addEventListener("input", () => { node.description = desc.value; updateToolbar(); });
      desc.addEventListener("change", () => changed({ panel: false }));
      panel.querySelector("#f-type").addEventListener("change", (e) => { node.type = e.target.value; changed(); });
      panel.querySelector("#f-connect")?.addEventListener("change", (e) => { if (e.target.value) connect(node.id, e.target.value); });
      panel.querySelectorAll("[data-edge]").forEach((b) => b.addEventListener("click", () => setSelection({ kind: "edge", id: b.dataset.edge })));
      panel.querySelector("#f-delete").addEventListener("click", deleteSelection);
    }

    function renderEdgeInspector(edge) {
      const src = nodeById(edge.source), tgt = nodeById(edge.target);
      render(panel, html`
        <div class="panel-title">${ic("arrowRight")} Connection <span class="muted small">· ${edge.id}</span></div>
        <div class="conn-ends">
          <button class="conn" data-node="${edge.source}"><span class="type-dot type-${src?.type}"></span><span>${src?.label || edge.source}</span></button>
          ${ic("arrowRight", "muted")}
          <button class="conn" data-node="${edge.target}"><span class="type-dot type-${tgt?.type}"></span><span>${tgt?.label || edge.target}</span></button>
        </div>
        <div class="field"><label for="f-elabel">Label</label>
          <input class="input" id="f-elabel" maxlength="50" value="${edge.label}" placeholder="${src?.type === "condition" ? "e.g. Yes" : "Optional"}">
          ${src?.type === "condition" ? html`<div class="chips">${["Yes", "No"].map((l) => html`<button class="chip" data-label="${l}">${l}</button>`)}</div>
            <span class="field-hint">Name the answer that leads down this path.</span>` : html`<span class="field-hint">Usually only needed on paths leaving a decision.</span>`}
        </div>
        <button class="btn btn-secondary btn-danger-text" id="f-delete">${ic("trash")}Delete connection</button>`);

      const label = panel.querySelector("#f-elabel");
      label.addEventListener("input", () => { edge.label = label.value; canvas.render(); updateToolbar(); });
      label.addEventListener("change", () => { edge.label = label.value.trim(); changed({ panel: false }); });
      panel.querySelectorAll("[data-label]").forEach((b) => b.addEventListener("click", () => { edge.label = b.dataset.label; changed(); }));
      panel.querySelectorAll("[data-node]").forEach((b) => b.addEventListener("click", () => setSelection({ kind: "node", id: b.dataset.node })));
      panel.querySelector("#f-delete").addEventListener("click", deleteSelection);
    }

    function renderWorkflowInspector() {
      const decisions = wf.nodes.filter((n) => n.type === "condition").length;
      render(panel, html`
        <div class="panel-title">${ic("canvas")} Workflow</div>
        <div class="field"><label for="f-wdesc">Description</label>
          <textarea class="textarea" id="f-wdesc" rows="3" maxlength="2000" placeholder="What is this workflow for?">${wf.description}</textarea></div>
        <div class="mini-stats">
          <div><b>${wf.nodes.length}</b><span>steps</span></div>
          <div><b>${wf.edges.length}</b><span>connections</span></div>
          <div><b>${decisions}</b><span>decisions</span></div>
        </div>
        <div class="tips">
          <div class="label">Tips</div>
          <ul>
            <li>Click a step or connection to edit it here.</li>
            <li>Drag from the <b>dot</b> under a step onto another step to connect them.</li>
            <li>Double-click a step to rename it.</li>
            <li><kbd>Delete</kbd> removes the selection · <kbd>Ctrl</kbd>+<kbd>Z</kbd> undo · <kbd>Ctrl</kbd>+<kbd>S</kbd> save</li>
          </ul>
        </div>`);
      const desc = panel.querySelector("#f-wdesc");
      desc.addEventListener("input", () => { wf.description = desc.value; updateToolbar(); });
      desc.addEventListener("change", () => changed({ panel: false }));
    }

    function renderProblems() {
      const items = [
        ...validation.errors.map((i) => ({ ...i, level: "error" })),
        ...validation.warnings.map((i) => ({ ...i, level: "warn" })),
      ];
      render(panel, items.length
        ? html`<p class="small muted" style="margin-bottom:10px">Click a problem to jump to it.</p>
            <div class="problem-list">${items.map((i, k) => html`
              <button class="problem ${i.level}" data-k="${k}">${ic(i.level === "error" ? "alert" : "info")}<span>${i.message}</span></button>`)}</div>`
        : html`<div class="empty small">${ic("checkCircle", "ok-icon")}<h3>No problems found</h3>
            <p>The workflow has a start, an end, and every step is connected.</p></div>`);
      panel.querySelectorAll("[data-k]").forEach((b) => b.addEventListener("click", () => {
        const issue = items[Number(b.dataset.k)];
        if (issue.node_id && nodeById(issue.node_id)) {
          selection = { kind: "node", id: issue.node_id };
          canvas.select(selection);
          canvas.centerOn(issue.node_id);
        } else if (issue.edge_id && edgeById(issue.edge_id)) {
          selection = { kind: "edge", id: issue.edge_id };
          canvas.select(selection);
          const e = edgeById(issue.edge_id);
          if (nodeById(e.source)) canvas.centerOn(e.source);
        }
      }));
    }

    async function renderExplain() {
      if (explanation?.loading) {
        render(panel, html`<div class="loading-block"><span class="spinner"></span>Explaining your workflow…<span class="small">This can take up to a minute.</span></div>`);
        return;
      }
      if (explanation?.data) {
        const { data, stale } = explanation;
        render(panel, html`
          ${stale ? html`<div class="mini-issue warn">${ic("info")}The workflow changed since this explanation. <button class="link-button" id="x-run">Refresh</button></div>` : ""}
          <div class="panel-title">${ic("sparkles")} Summary</div>
          <p class="explain-summary">${data.summary}</p>
          <div class="panel-title" style="margin-top:8px">Step by step</div>
          <ol class="explain-steps">${data.steps.map((s) => html`
            <li><button class="link-button" data-node="${s.node_id}">${s.label}</button><p>${s.explanation}</p></li>`)}</ol>`);
        panel.querySelectorAll("[data-node]").forEach((b) => b.addEventListener("click", () => {
          if (!nodeById(b.dataset.node)) return;
          selection = { kind: "node", id: b.dataset.node };
          canvas.select(selection);
          canvas.centerOn(b.dataset.node);
        }));
        panel.querySelector("#x-run")?.addEventListener("click", explain);
        return;
      }
      render(panel, html`
        <div class="panel-title">${ic("sparkles")} AI explanation</div>
        <p class="small muted" style="margin-bottom:14px">Get a plain-language explanation of what this workflow does, step by step. Useful for sharing it with others.</p>
        ${explanation?.error ? html`<div class="mini-issue error">${ic("alert")}${explanation.error}</div>` : ""}
        <div id="x-notice"></div>
        <button class="btn btn-primary" id="x-run" ${wf.nodes.length ? "" : html`disabled`}>${ic("sparkles")}Explain this workflow</button>`);
      panel.querySelector("#x-run").addEventListener("click", explain);
      try {
        const health = await getHealth();
        const box = panel.querySelector("#x-notice");
        if (box && !health.ai_configured) render(box, html`<div style="margin-bottom:12px">${aiSetupNotice()}</div>`);
      } catch { /* status unknown: the button will report any error */ }
    }

    // ---------- Wiring ----------
    nameInput.addEventListener("input", () => { wf.name = nameInput.value; updateToolbar(); });
    nameInput.addEventListener("change", () => { wf.name = nameInput.value.trim() || "Untitled workflow"; nameInput.value = wf.name; changed({ panel: false }); });
    nameInput.addEventListener("keydown", (e) => { if (e.key === "Enter") nameInput.blur(); });

    view.querySelectorAll("[data-add]").forEach((b) => b.addEventListener("click", () => addNode(b.dataset.add)));
    view.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => { tab = t.dataset.tab; renderPanel(); }));
    $("#ed-undo").addEventListener("click", undo);
    $("#ed-redo").addEventListener("click", redo);
    $("#ed-zoom-in").addEventListener("click", () => canvas.zoomBy(1.2));
    $("#ed-zoom-out").addEventListener("click", () => canvas.zoomBy(1 / 1.2));
    $("#ed-fit").addEventListener("click", () => canvas.fit());
    $("#ed-arrange").addEventListener("click", arrange);
    $("#ed-status").addEventListener("click", () => { tab = "problems"; renderPanel(); });
    $("#ed-save").addEventListener("click", save);

    function onKeyDown(e) {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); document.activeElement?.blur(); save(); return; }
      if (document.querySelector("dialog[open]")) return;
      if (typing) { if (e.key === "Escape") document.activeElement.blur(); return; }
      if (mod && e.key.toLowerCase() === "z" && !e.shiftKey) { e.preventDefault(); undo(); }
      else if (mod && (e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey))) { e.preventDefault(); redo(); }
      else if (e.key === "Delete" || e.key === "Backspace") { if (selection) { e.preventDefault(); deleteSelection(); } }
      else if (e.key === "Escape") { if (!exportMenu.hidden) setMenu(false); else setSelection(null); }
    }
    const onBeforeUnload = (e) => { if (isDirty()) { e.preventDefault(); e.returnValue = ""; } };
    const onResize = () => canvas.applyView();

    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("resize", onResize);
    ctx.setLeaveGuard(isDirty);

    updateToolbar();
    renderPanel();
    runValidate();

    return () => {
      clearTimeout(validateTimer);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("click", closeMenu);
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("resize", onResize);
      canvas.destroy();
    };
  },
};
