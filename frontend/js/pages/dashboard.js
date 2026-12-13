// Dashboard: welcome banner, statistics, recent workflows and quick actions.
import { api } from "../api.js";
import { getHealth } from "../status.js";
import { html, ic, render, plural } from "../ui.js";
import { workflowRow, aiSetupNotice } from "../components.js";

const PREFILL_KEY = "wc:prefill";

function statCard(iconName, color, value, label) {
  return html`<div class="card stat">
    <div class="stat-icon ${color}">${ic(iconName)}</div>
    <div><div class="stat-value">${value}</div><div class="stat-label">${label}</div></div>
  </div>`;
}

function skeletonStats() {
  return [1, 2, 3, 4].map(() => html`<div class="card"><div class="skeleton" style="height:44px"></div></div>`);
}

export default {
  title: "Dashboard",

  async render(view, ctx) {
    render(view, html`
      <section class="hero">
        <h1>Turn your ideas into visual workflows.</h1>
        <p>Describe any business process in plain English and WorkCanvas designs the workflow for you, ready to edit, validate and export.</p>
        <form class="hero-form" id="hero-form">
          <label class="sr-only" for="hero-input">Describe a process</label>
          <input id="hero-input" autocomplete="off"
            placeholder="e.g. When a customer places an order, verify payment and send a confirmation…">
          <button class="btn btn-light btn-lg" type="submit">${ic("sparkles")}Generate</button>
        </form>
        <svg class="hero-art" viewBox="0 0 200 160" fill="none" stroke="#fff" stroke-width="3" aria-hidden="true">
          <rect x="70" y="6" width="60" height="28" rx="8"/><path d="M100 34v18"/>
          <path d="M100 52l26 18-26 18-26-18z"/><path d="M74 70H30v40M126 70h44v40"/>
          <rect x="4" y="110" width="52" height="28" rx="8"/><rect x="144" y="110" width="52" height="28" rx="8"/>
        </svg>
      </section>

      <section class="grid grid-4" id="stats" style="margin-top:24px" aria-label="Statistics">${skeletonStats()}</section>

      <section class="grid grid-main" style="margin-top:24px">
        <div class="card">
          <div class="card-header">
            <div><h2>Recent workflows</h2><div class="card-subtitle">Your most recently updated workflows</div></div>
            <a class="btn btn-ghost btn-sm" href="#/workflows">View all ${ic("arrowRight")}</a>
          </div>
          <div id="recent"><div class="loading-block"><span class="spinner"></span>Loading workflows…</div></div>
        </div>

        <div class="stack">
          <div class="card">
            <div class="card-header"><h2>Quick actions</h2></div>
            <div class="list">
              <a class="list-item" href="#/generate"><span class="list-item-icon">${ic("sparkles")}</span>
                <span class="list-item-body"><span class="list-item-title">Generate with AI</span>
                <span class="list-item-meta">Describe a process in plain English</span></span></a>
              <a class="list-item" href="#/editor/new"><span class="list-item-icon">${ic("plus")}</span>
                <span class="list-item-body"><span class="list-item-title">Blank workflow</span>
                <span class="list-item-meta">Design one step by step</span></span></a>
              <a class="list-item" href="#/workflows"><span class="list-item-icon">${ic("folder")}</span>
                <span class="list-item-body"><span class="list-item-title">Browse workflows</span>
                <span class="list-item-meta">Open, duplicate or delete</span></span></a>
            </div>
          </div>
          <div id="ai-status"></div>
        </div>
      </section>`);

    view.querySelector("#hero-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const text = view.querySelector("#hero-input").value.trim();
      if (text) sessionStorage.setItem(PREFILL_KEY, text);
      location.hash = "#/generate";
    });

    getHealth().then((health) => {
      if (ctx.isActive() && !health.ai_configured) render(view.querySelector("#ai-status"), aiSetupNotice());
    }).catch(() => {});

    const workflows = await api.listWorkflows();
    if (!ctx.isActive()) return;

    const totalSteps = workflows.reduce((sum, w) => sum + w.node_count, 0);
    const weekAgo = Date.now() - 7 * 86400 * 1000;
    const recentCount = workflows.filter((w) => new Date(w.updated_at).getTime() >= weekAgo).length;
    render(view.querySelector("#stats"), [
      statCard("folder", "", workflows.length, "Saved workflows"),
      statCard("steps", "green", totalSteps, "Total steps"),
      statCard("branch", "amber", workflows.length ? (totalSteps / workflows.length).toFixed(1) : "0", "Average steps per workflow"),
      statCard("clock", "blue", recentCount, "Updated this week"),
    ]);

    render(view.querySelector("#recent"), workflows.length
      ? html`<div class="list">${workflows.slice(0, 5).map(workflowRow)}</div>`
      : html`<div class="empty">
          <div class="empty-icon">${ic("canvas")}</div>
          <h3>No workflows yet</h3>
          <p>Generate your first workflow with AI. It takes under a minute.</p>
          <a class="btn btn-primary" href="#/generate">${ic("sparkles")}Generate a workflow</a>
        </div>`);
    // Keep the count readable for screen readers too.
    view.querySelector("#stats").setAttribute("aria-label", `Statistics: ${plural(workflows.length, "saved workflow")}`);
  },
};
