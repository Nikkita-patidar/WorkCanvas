// Editor page. Phase 5: shows the workflow's steps and validation.
// Phase 6 replaces the step list with the interactive visual canvas.
import { api } from "../api.js";
import { html, ic, render, formatRelative, plural } from "../ui.js";
import { stepList, validationSummary, validationBadge } from "../components.js";

export default {
  title: "Editor",

  async render(view, ctx) {
    const id = ctx.params.id;

    if (id === "new") {
      render(view, html`<div class="card empty">
        <div class="empty-icon">${ic("canvas")}</div>
        <h3>The visual editor is coming next</h3>
        <p>Soon you'll be able to build a workflow here by adding and connecting steps.<br>For now, generate one with AI.</p>
        <a class="btn btn-primary" href="#/generate">${ic("sparkles")}Generate a workflow</a>
      </div>`);
      return;
    }

    render(view, html`<div class="loading-block"><span class="spinner"></span>Loading workflow…</div>`);
    let workflow;
    try {
      workflow = await api.getWorkflow(id);
    } catch (error) {
      if (!ctx.isActive()) return;
      render(view, html`<div class="card empty">
        <div class="empty-icon">${ic("alert")}</div>
        <h3>${error.status === 404 ? "Workflow not found" : "Couldn't open this workflow"}</h3>
        <p>${error.status === 404 ? "It may have been deleted." : error.message}</p>
        <a class="btn btn-primary" href="#/workflows">Back to saved workflows</a>
      </div>`);
      return;
    }
    const validation = await api.validate({ nodes: workflow.nodes, edges: workflow.edges });
    if (!ctx.isActive()) return;

    render(view, html`
      <div class="page-header">
        <div><h1>${workflow.name}</h1>
          <p>${workflow.description || "No description"} · updated ${formatRelative(workflow.updated_at)}</p></div>
        ${validationBadge(validation)}
      </div>
      <div class="alert alert-info" style="margin-bottom:20px">${ic("info")}<div>
        <p>The interactive visual editor arrives in the next phase. Here's this workflow's structure.</p></div></div>
      <div class="grid grid-main">
        <div class="card">
          <div class="card-header"><h2>Steps</h2>
            <span class="badge badge-neutral">${plural(workflow.nodes.length, "step")}</span></div>
          ${workflow.nodes.length ? stepList(workflow.nodes, workflow.edges) : html`<p class="muted">This workflow has no steps yet.</p>`}
        </div>
        <div class="stack">${validationSummary(validation)}</div>
      </div>`);
  },
};
