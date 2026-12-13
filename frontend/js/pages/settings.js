// Settings: AI connection status (never the key itself), preferences, about.
import { getHealth, refreshSidebarStatus } from "../status.js";
import { html, ic, render, toast, setLoading, getPref, setPref, applyTheme } from "../ui.js";

function statusCard(health, error) {
  if (error) {
    return html`<div class="alert alert-error">${ic("alert")}<div>
      <div class="alert-title">Can't reach the server</div><p>${error.message}</p></div></div>`;
  }
  return html`
    <dl class="kv">
      <dt>Server</dt><dd><span class="badge badge-ok">${ic("check")}Online</span> <span class="muted small">v${health.version}</span></dd>
      <dt>API key</dt><dd>${health.ai_configured
        ? html`<span class="badge badge-ok">${ic("check")}Configured</span>`
        : html`<span class="badge badge-warn">${ic("alert")}Not set</span>`}</dd>
      <dt>Model</dt><dd><code class="inline">${health.ai_model}</code></dd>
    </dl>
    ${health.ai_configured
      ? html`<p class="small muted" style="margin-top:14px">A key is present. It's checked for real the first time you generate a workflow; if it's wrong, you'll see a clear message then.</p>`
      : html`<div class="alert alert-warn" style="margin-top:16px">${ic("info")}<div>
          <div class="alert-title">How to connect the AI</div>
          <ol class="issue-list">
            <li>Create an API key at <a href="https://console.anthropic.com" target="_blank" rel="noopener noreferrer">console.anthropic.com</a>.</li>
            <li>Open <code>.env</code> in the WorkCanvas folder and put it after <code>ANTHROPIC_API_KEY=</code>.</li>
            <li>Save the file, restart the server, then click <b>Check again</b>.</li>
          </ol></div></div>`}`;
}

export default {
  title: "Settings",

  async render(view, ctx) {
    render(view, html`
      <div class="page-header"><div><h1>Settings</h1><p>AI connection, preferences and app information.</p></div></div>
      <div class="grid grid-2" style="align-items:start">
        <div class="stack">
          <section class="card">
            <div class="card-header">
              <div><h2>AI connection</h2><div class="card-subtitle">Claude by Anthropic</div></div>
              <button class="btn btn-secondary btn-sm" id="recheck">${ic("refresh")}Check again</button>
            </div>
            <div id="status"><div class="loading-block"><span class="spinner"></span></div></div>
          </section>
          <section class="card">
            <div class="card-header"><h2>${ic("shield")} Security</h2></div>
            <p class="small muted">Your Anthropic API key is stored only on the server, in the <code class="inline">.env</code> file.
              It's never sent to the browser, and it's excluded from Git by <code class="inline">.gitignore</code>.
              This page can only tell you whether a key is set.</p>
          </section>
        </div>

        <div class="stack">
          <section class="card">
            <div class="card-header"><div><h2>Preferences</h2><div class="card-subtitle">Saved in this browser</div></div></div>
            <div class="setting">
              <div class="setting-text"><div class="setting-title"><label for="theme">Theme</label></div>
                <div class="setting-desc">Light, dark, or follow your system setting.</div></div>
              <select class="select" id="theme" style="width:auto">
                <option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option>
              </select>
            </div>
            <div class="setting">
              <div class="setting-text"><div class="setting-title" id="confirm-label">Confirm before deleting</div>
                <div class="setting-desc">Ask before a workflow is permanently deleted.</div></div>
              <label class="switch"><input type="checkbox" id="confirm-delete" aria-labelledby="confirm-label"><span class="switch-track"></span></label>
            </div>
          </section>
          <section class="card">
            <div class="card-header"><h2>About</h2></div>
            <dl class="kv">
              <dt>App</dt><dd>WorkCanvas</dd>
              <dt>Tagline</dt><dd>Turn your ideas into visual workflows.</dd>
              <dt>Data</dt><dd>Saved in <code class="inline">workcanvas.db</code> (SQLite) in the project folder</dd>
              <dt>API docs</dt><dd><a href="/docs" target="_blank" rel="noopener">Open interactive API docs</a></dd>
            </dl>
          </section>
        </div>
      </div>`);

    const theme = view.querySelector("#theme");
    theme.value = getPref("theme");
    theme.addEventListener("change", () => {
      setPref("theme", theme.value);
      applyTheme(theme.value);
      toast(`Theme set to ${theme.options[theme.selectedIndex].text}.`, "success", 2500);
    });

    const confirmDelete = view.querySelector("#confirm-delete");
    confirmDelete.checked = getPref("confirmDelete");
    confirmDelete.addEventListener("change", () => setPref("confirmDelete", confirmDelete.checked));

    const statusBox = view.querySelector("#status");
    async function showStatus(force) {
      try {
        const health = await getHealth(force);
        if (ctx.isActive()) render(statusBox, statusCard(health));
        return health;
      } catch (error) {
        if (ctx.isActive()) render(statusBox, statusCard(null, error));
        return null;
      }
    }

    const recheck = view.querySelector("#recheck");
    recheck.addEventListener("click", async () => {
      setLoading(recheck, true, "Checking…");
      const health = await showStatus(true);
      await refreshSidebarStatus();
      setLoading(recheck, false);
      if (health) toast(health.ai_configured ? "AI key is configured." : "No API key found yet.", health.ai_configured ? "success" : "warning");
    });

    await showStatus(false);
  },
};
