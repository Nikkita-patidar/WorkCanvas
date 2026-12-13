// Phase 1: check that the backend is running and show the AI connection status.

function setBadge(id, text, kind) {
  const el = document.getElementById(id);
  el.textContent = text;
  el.className = `badge badge-${kind}`;
}

async function checkHealth() {
  try {
    const response = await fetch("/api/health");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();

    setBadge("server-status", "Online", "ok");
    if (data.ai_configured) {
      setBadge("ai-status", "Key configured", "ok");
    } else {
      setBadge("ai-status", "API key not set", "warn");
    }
  } catch (error) {
    setBadge("server-status", "Offline", "error");
    setBadge("ai-status", "Unknown", "error");
  }
}

checkHealth();
