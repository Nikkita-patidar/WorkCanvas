// Shared UI helpers: safe HTML templates, toasts, confirm dialogs,
// button loading states, date formatting and saved preferences.
import { icon } from "./icons.js";

// ---------- Safe HTML ----------
// Use the html`...` template for ALL markup. Every ${value} is escaped
// automatically, so text from users or the AI can never inject HTML/scripts.
// Use raw() only for markup we wrote ourselves (like icons).

class SafeHtml {
  constructor(value) { this.value = value; }
  toString() { return this.value; }
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function toHtml(value) {
  if (value instanceof SafeHtml) return value.value;
  if (Array.isArray(value)) return value.map(toHtml).join("");
  if (value === false || value === null || value === undefined) return "";
  return escapeHtml(value);
}

export function html(strings, ...values) {
  let out = strings[0];
  values.forEach((value, i) => { out += toHtml(value) + strings[i + 1]; });
  return new SafeHtml(out);
}

export const raw = (markup) => new SafeHtml(markup);
export const ic = (name, cls) => raw(icon(name, cls));

export function render(element, safe) {
  element.innerHTML = toHtml(safe);
}

// ---------- Toasts ----------
const TOAST_ICONS = { success: "checkCircle", error: "alert", warning: "alert", info: "info" };

export function toast(message, type = "info", timeout = 4500) {
  const container = document.getElementById("toasts");
  const el = document.createElement("div");
  el.className = `toast toast-${type}`;
  el.setAttribute("role", type === "error" ? "alert" : "status");
  render(el, html`${ic(TOAST_ICONS[type])}<div class="toast-message">${message}</div>
    <button class="toast-close" aria-label="Dismiss">${ic("x")}</button>`);

  const close = () => {
    el.classList.add("leaving");
    setTimeout(() => el.remove(), 200);
  };
  el.querySelector(".toast-close").addEventListener("click", close);
  if (timeout) setTimeout(close, type === "error" ? timeout * 1.6 : timeout);
  container.appendChild(el);
}

// ---------- Confirm dialog ----------
export function confirmDialog({ title, message, confirmText = "Confirm", danger = false }) {
  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "dialog";
    render(dialog, html`
      <form method="dialog">
        <div class="dialog-body"><h2>${title}</h2><p>${message}</p></div>
        <div class="dialog-actions">
          <button class="btn btn-secondary" value="cancel">Cancel</button>
          <button class="btn ${danger ? "btn-danger" : "btn-primary"}" value="ok">${confirmText}</button>
        </div>
      </form>`);
    document.body.appendChild(dialog);
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(ok);
    };
    dialog.querySelectorAll("button[value]").forEach((b) =>
      b.addEventListener("click", (e) => { e.preventDefault(); finish(b.value === "ok"); }));
    dialog.addEventListener("close", () => finish(false)); // Escape key
    dialog.showModal();
    dialog.querySelector('[value="cancel"]').focus();
  });
}

// ---------- Button loading state ----------
export function setLoading(button, loading, loadingText) {
  if (loading) {
    button.dataset.originalHtml = button.innerHTML;
    button.disabled = true;
    render(button, html`<span class="spinner"></span>${loadingText || ""}`);
  } else if (button.dataset.originalHtml !== undefined) {
    button.innerHTML = button.dataset.originalHtml;
    delete button.dataset.originalHtml;
    button.disabled = false;
  }
}

// ---------- Dates ----------
export function formatRelative(iso) {
  const seconds = (Date.now() - new Date(iso).getTime()) / 1000;
  if (Number.isNaN(seconds)) return "";
  const ago = (n, unit) => `${n} ${unit}${n === 1 ? "" : "s"} ago`;
  if (seconds < 45) return "just now";
  if (seconds < 3600) return ago(Math.max(1, Math.round(seconds / 60)), "minute");
  if (seconds < 86400) return ago(Math.round(seconds / 3600), "hour");
  if (seconds < 7 * 86400) return ago(Math.round(seconds / 86400), "day");
  if (seconds < 30 * 86400) return ago(Math.round(seconds / (7 * 86400)), "week");
  return formatDate(iso);
}

export function formatDate(iso) {
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

// ---------- Preferences (saved in this browser) ----------
const PREF_DEFAULTS = { theme: "system", confirmDelete: true };

export function getPref(name) {
  const stored = localStorage.getItem(`wc:${name}`);
  if (stored === null) return PREF_DEFAULTS[name];
  try { return JSON.parse(stored); } catch { return stored; }
}

export function setPref(name, value) {
  localStorage.setItem(`wc:${name}`, typeof value === "string" ? value : JSON.stringify(value));
}

export function applyTheme(theme = getPref("theme")) {
  const dark = theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
}

// ---------- Small helpers ----------
export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

export const STEP_TYPE_NAMES = { start: "Start", action: "Action", condition: "Decision", end: "End" };
