// Reusable pieces of UI shared by several pages.
import { html, ic, formatRelative, plural, STEP_TYPE_NAMES } from "./ui.js";

// A row in a list of saved workflows (dashboard "Recent workflows").
export function workflowRow(w) {
  return html`<a class="list-item" href="#/editor/${w.id}">
    <span class="list-item-icon">${ic("canvas")}</span>
    <span class="list-item-body">
      <span class="list-item-title">${w.name}</span>
      <span class="list-item-meta">${plural(w.node_count, "step")} · updated ${formatRelative(w.updated_at)}</span>
    </span>
    ${ic("arrowRight", "muted")}
  </a>`;
}

// The steps of a workflow as a readable list, each with where it leads next.
export function stepList(nodes, edges) {
  const labelOf = Object.fromEntries(nodes.map((n) => [n.id, n.label]));
  return html`<ol class="step-list">${nodes.map((n) => {
    const next = edges.filter((e) => e.source === n.id);
    return html`<li class="step" data-type="${n.type}">
      <div>
        <div class="step-type">${STEP_TYPE_NAMES[n.type] || n.type}</div>
        <div class="step-label">${n.label}</div>
        ${n.description ? html`<div class="step-desc">${n.description}</div>` : ""}
        ${next.length ? html`<div class="step-next">${next.map((e) => html`<span>${e.label ? html`<b>${e.label}</b> → ` : "→ "}${labelOf[e.target] || e.target}</span>`)}</div>` : ""}
      </div>
    </li>`;
  })}</ol>`;
}

// Validation result: a green "looks good" message, or the list of problems.
export function validationSummary(v) {
  if (v.valid && !v.warnings.length) {
    return html`<div class="alert alert-ok">${ic("checkCircle")}<div>
      <div class="alert-title">Workflow structure looks good</div>
      <p>It has a start, an end, and every step is connected.</p></div></div>`;
  }
  return html`
    ${v.errors.length ? html`<div class="alert alert-error">${ic("alert")}<div>
      <div class="alert-title">${plural(v.errors.length, "problem")} to fix</div>
      <ul class="issue-list">${v.errors.map((e) => html`<li>${e.message}</li>`)}</ul></div></div>` : ""}
    ${v.warnings.length ? html`<div class="alert alert-warn">${ic("info")}<div>
      <div class="alert-title">${plural(v.warnings.length, "suggestion")}</div>
      <ul class="issue-list">${v.warnings.map((w) => html`<li>${w.message}</li>`)}</ul></div></div>` : ""}`;
}

export function validationBadge(v) {
  if (!v.valid) return html`<span class="badge badge-error">${ic("alert")}${plural(v.errors.length, "error")}</span>`;
  if (v.warnings.length) return html`<span class="badge badge-warn">${ic("info")}${plural(v.warnings.length, "warning")}</span>`;
  return html`<span class="badge badge-ok">${ic("check")}Valid</span>`;
}

// A shared "AI isn't set up" notice with the exact steps to fix it.
export function aiSetupNotice() {
  return html`<div class="alert alert-warn">${ic("alert")}<div>
    <div class="alert-title">AI is not set up yet</div>
    <p>Open the <code>.env</code> file in the WorkCanvas folder, add your key after
    <code>ANTHROPIC_API_KEY=</code>, save, and restart the server.
    Get a key at <a href="https://console.anthropic.com" target="_blank" rel="noopener noreferrer">console.anthropic.com</a>.</p>
  </div></div>`;
}
