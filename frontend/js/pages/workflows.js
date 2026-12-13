// Saved workflows: search, sort, open, duplicate and delete.
import { api } from "../api.js";
import { html, ic, render, toast, confirmDialog, formatRelative, plural, getPref } from "../ui.js";
import { parseWorkflowFile } from "../editor/export.js";

const SORTS = {
  updated: (a, b) => new Date(b.updated_at) - new Date(a.updated_at),
  created: (a, b) => new Date(b.created_at) - new Date(a.created_at),
  name: (a, b) => a.name.localeCompare(b.name),
  steps: (a, b) => b.node_count - a.node_count,
};

function card(w) {
  return html`<article class="card workflow-card">
    <div><h3><a href="#/editor/${w.id}" title="${w.name}">${w.name}</a></h3></div>
    <p class="desc">${w.description || "No description"}</p>
    <div class="meta">
      <span>${ic("steps")}${plural(w.node_count, "step")}</span>
      <span>${ic("branch")}${plural(w.edge_count, "connection")}</span>
      <span title="${new Date(w.updated_at).toLocaleString()}">${ic("clock")}${formatRelative(w.updated_at)}</span>
    </div>
    <div class="actions">
      <a class="btn btn-secondary btn-sm" href="#/editor/${w.id}">${ic("edit")}Open</a>
      <button class="btn btn-ghost btn-sm" data-action="duplicate" data-id="${w.id}">${ic("copy")}Duplicate</button>
      <span class="spacer"></span>
      <button class="btn btn-ghost btn-sm btn-icon" data-action="delete" data-id="${w.id}" aria-label="Delete ${w.name}" title="Delete">${ic("trash")}</button>
    </div>
  </article>`;
}

export default {
  title: "Saved Workflows",

  async render(view, ctx) {
    render(view, html`
      <div class="page-header">
        <div><h1>Saved workflows</h1><p>Open, duplicate or delete the workflows you've saved.</p></div>
        <div class="row">
          <label class="btn btn-secondary" for="import-file" title="Import a workflow exported as JSON">${ic("upload")}Import JSON</label>
          <input type="file" id="import-file" accept=".json,application/json" class="sr-only">
          <a class="btn btn-secondary" href="#/editor/new">${ic("plus")}Blank workflow</a>
        </div>
      </div>
      <div class="toolbar">
        <div class="input-with-icon">${ic("search")}
          <label class="sr-only" for="search">Search workflows</label>
          <input class="input" id="search" type="search" placeholder="Search by name or description…">
        </div>
        <label class="sr-only" for="sort">Sort by</label>
        <select class="select" id="sort">
          <option value="updated">Recently updated</option>
          <option value="created">Recently created</option>
          <option value="name">Name (A–Z)</option>
          <option value="steps">Most steps</option>
        </select>
      </div>
      <div id="list"><div class="loading-block"><span class="spinner"></span>Loading workflows…</div></div>`);

    const list = view.querySelector("#list");
    const search = view.querySelector("#search");
    const sort = view.querySelector("#sort");
    let workflows = [];

    function draw() {
      if (!workflows.length) {
        render(list, html`<div class="card empty">
          <div class="empty-icon">${ic("folder")}</div>
          <h3>No saved workflows yet</h3>
          <p>Workflows you generate or build will appear here.</p>
          <a class="btn btn-primary" href="#/generate">${ic("sparkles")}Generate a workflow</a>
        </div>`);
        return;
      }
      const q = search.value.trim().toLowerCase();
      const shown = workflows
        .filter((w) => !q || w.name.toLowerCase().includes(q) || (w.description || "").toLowerCase().includes(q))
        .sort(SORTS[sort.value]);
      render(list, shown.length
        ? html`<p class="small muted" style="margin-bottom:12px">Showing ${shown.length} of ${plural(workflows.length, "workflow")}</p>
               <div class="grid grid-3">${shown.map(card)}</div>`
        : html`<div class="card empty"><div class="empty-icon">${ic("search")}</div>
               <h3>No matches</h3><p>No workflow matches "${search.value.trim()}".</p></div>`);
    }

    async function load() {
      workflows = await api.listWorkflows();
      if (ctx.isActive()) draw();
    }

    view.querySelector("#import-file").addEventListener("change", async (e) => {
      const file = e.target.files[0];
      e.target.value = ""; // allow importing the same file again
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) return toast("That file is too large (max 2 MB).", "error");
      try {
        const payload = parseWorkflowFile(await file.text(), file.name);
        const saved = await api.createWorkflow(payload);
        toast(`Imported "${saved.name}".`, "success");
        location.hash = `#/editor/${saved.id}`;
      } catch (error) {
        toast(`Couldn't import: ${error.message}`, "error");
      }
    });

    search.addEventListener("input", draw);
    sort.addEventListener("change", draw);

    list.addEventListener("click", async (e) => {
      const button = e.target.closest("button[data-action]");
      if (!button) return;
      const id = Number(button.dataset.id);
      const w = workflows.find((x) => x.id === id);
      if (!w) return;

      if (button.dataset.action === "delete") {
        const ok = !getPref("confirmDelete") || await confirmDialog({
          title: "Delete workflow?",
          message: `"${w.name}" will be permanently deleted. This can't be undone.`,
          confirmText: "Delete",
          danger: true,
        });
        if (!ok) return;
        try {
          await api.deleteWorkflow(id);
          workflows = workflows.filter((x) => x.id !== id);
          draw();
          toast(`Deleted "${w.name}".`, "success");
        } catch (error) {
          toast(`Couldn't delete: ${error.message}`, "error");
        }
      }

      if (button.dataset.action === "duplicate") {
        button.disabled = true;
        try {
          const full = await api.getWorkflow(id);
          const copy = await api.createWorkflow({
            name: `Copy of ${full.name}`.slice(0, 120),
            description: full.description,
            nodes: full.nodes,
            edges: full.edges,
          });
          toast(`Created "${copy.name}".`, "success");
          await load();
        } catch (error) {
          toast(`Couldn't duplicate: ${error.message}`, "error");
          button.disabled = false;
        }
      }
    });

    await load();
  },
};
