// Server + AI connection status, fetched once and shared by all pages.
import { api } from "./api.js";
import { html, render } from "./ui.js";

let cached = null;

export async function getHealth(force = false) {
  if (!cached || force) {
    cached = api.health().catch((error) => {
      cached = null; // don't cache failures; try again next time
      throw error;
    });
  }
  return cached;
}

// The small status box at the bottom of the sidebar.
export async function refreshSidebarStatus(force = false) {
  const box = document.getElementById("sidebar-status");
  try {
    const health = await getHealth(force);
    render(box, health.ai_configured
      ? html`<span class="status-dot ok"></span>AI ready · <span class="muted">${health.ai_model}</span>`
      : html`<span class="status-dot warn"></span>AI not set up · <a href="#/settings">Settings</a>`);
  } catch {
    render(box, html`<span class="status-dot error"></span>Server offline`);
  }
}
