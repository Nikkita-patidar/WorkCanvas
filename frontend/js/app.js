// WorkCanvas app entry: navigation, routing between pages, sidebar status.
//
// Pages live in js/pages/. The URL hash decides which one is shown:
//   #/            Dashboard          #/workflows    Saved workflows
//   #/generate    AI generator       #/editor/12    Editor for workflow 12
//   #/settings    Settings           #/editor/new   Editor for a new workflow
import { html, ic, render, applyTheme, confirmDialog } from "./ui.js";
import { refreshSidebarStatus } from "./status.js";
import dashboard from "./pages/dashboard.js";
import generate from "./pages/generate.js";
import workflows from "./pages/workflows.js";
import editor from "./pages/editor.js";
import settings from "./pages/settings.js";

const NAV = [
  { section: "Workspace" },
  { href: "#/", label: "Dashboard", icon: "dashboard", match: /^\/?$/ },
  { href: "#/generate", label: "AI Generator", icon: "sparkles", match: /^\/generate/ },
  { href: "#/editor/new", label: "Editor", icon: "canvas", match: /^\/editor/ },
  { href: "#/workflows", label: "Saved Workflows", icon: "folder", match: /^\/workflows/ },
  { section: "System" },
  { href: "#/settings", label: "Settings", icon: "settings", match: /^\/settings/ },
];

const ROUTES = [
  { pattern: /^\/?$/, page: dashboard },
  { pattern: /^\/generate$/, page: generate },
  { pattern: /^\/workflows$/, page: workflows },
  { pattern: /^\/editor\/(new|\d+)$/, page: editor, params: ["id"] },
  { pattern: /^\/settings$/, page: settings },
];

const notFound = {
  title: "Page not found",
  render(view) {
    render(view, html`<div class="card empty">
      <div class="empty-icon">${ic("alert")}</div>
      <h3>This page doesn't exist</h3>
      <p>The link may be wrong or out of date.</p>
      <a class="btn btn-primary" href="#/">Go to dashboard</a>
    </div>`);
  },
};

const view = document.getElementById("view");
let renderCount = 0;
let cleanup = null;
let leaveGuard = null;      // a page can say "I have unsaved changes"
let currentHash = location.hash;
let ignoreNextHashChange = false;

function currentPath() {
  return (location.hash.replace(/^#/, "") || "/").split("?")[0];
}

function renderNav(path) {
  render(document.getElementById("nav"), NAV.map((item) =>
    item.section
      ? html`<div class="nav-section">${item.section}</div>`
      : html`<a class="nav-link ${item.match.test(path) ? "active" : ""}" href="${item.href}"
            ${item.match.test(path) ? html`aria-current="page"` : ""}>${ic(item.icon)}<span>${item.label}</span></a>`
  ));
}

function setTopbar(page) {
  document.getElementById("topbar-title").textContent = page.title;
  document.title = `${page.title} · WorkCanvas`;
  const actions = document.getElementById("topbar-actions");
  render(actions, page === generate ? "" : html`
    <a class="btn btn-primary" href="#/generate">${ic("sparkles")}<span class="btn-label">Generate with AI</span></a>`);
}

async function route() {
  const path = currentPath();
  const match = ROUTES.map((r) => ({ r, m: r.pattern.exec(path) })).find((x) => x.m);
  const page = match ? match.r.page : notFound;
  const params = {};
  if (match && match.r.params) match.r.params.forEach((name, i) => { params[name] = match.m[i + 1]; });

  if (typeof cleanup === "function") cleanup();
  cleanup = null;
  leaveGuard = null;
  currentHash = location.hash;
  view.classList.toggle("view-full", page.layout === "full");
  closeSidebar();
  renderNav(path);
  setTopbar(page);
  window.scrollTo(0, 0);

  // isActive() lets a page check, after an await, that the user hasn't
  // already navigated somewhere else (so it doesn't draw over the new page).
  const thisRender = ++renderCount;
  const ctx = {
    params,
    isActive: () => thisRender === renderCount,
    // Return true from fn when leaving would lose work; the user is then asked first.
    setLeaveGuard: (fn) => { leaveGuard = fn; },
    // Change the address bar (e.g. #/editor/new -> #/editor/7) without reloading the page.
    replacePath: (path) => { history.replaceState(null, "", `#${path}`); currentHash = location.hash; renderNav(path); },
  };
  render(view, "");
  try {
    cleanup = await page.render(view, ctx);
  } catch (error) {
    console.error(error);
    if (ctx.isActive()) {
      render(view, html`<div class="alert alert-error">${ic("alert")}
        <div><div class="alert-title">Something went wrong</div><p>${error.message}</p></div></div>`);
    }
  }
}

// ---------- Mobile sidebar ----------
const app = document.getElementById("app");
const menuButton = document.getElementById("menu-button");

function closeSidebar() {
  app.classList.remove("sidebar-open");
  menuButton.setAttribute("aria-expanded", "false");
}

render(menuButton, ic("menu"));
menuButton.addEventListener("click", () => {
  const open = app.classList.toggle("sidebar-open");
  menuButton.setAttribute("aria-expanded", String(open));
});
document.getElementById("overlay").addEventListener("click", closeSidebar);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSidebar(); });

// Follow the operating system theme when the preference is "system".
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => applyTheme());

window.addEventListener("hashchange", async () => {
  if (ignoreNextHashChange) { ignoreNextHashChange = false; return; }
  if (leaveGuard && leaveGuard()) {
    const target = location.hash;
    ignoreNextHashChange = true;
    location.hash = currentHash; // stay here while we ask
    const ok = await confirmDialog({
      title: "Leave without saving?",
      message: "You have unsaved changes in this workflow. If you leave now, they will be lost.",
      confirmText: "Leave without saving",
      danger: true,
    });
    if (!ok) return;
    leaveGuard = null;
    location.hash = target;
    return;
  }
  route();
});
route();
refreshSidebarStatus();
