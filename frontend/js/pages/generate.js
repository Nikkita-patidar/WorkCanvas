// AI Generator: describe a process, get a workflow back, review it, save it.
import { api } from "../api.js";
import { getHealth } from "../status.js";
import { html, ic, render, toast, setLoading, plural } from "../ui.js";
import { stepList, validationSummary, validationBadge, aiSetupNotice } from "../components.js";

const MIN = 10;
const MAX = 4000;
const PREFILL_KEY = "wc:prefill";
const LAST_KEY = "wc:lastGenerated"; // keeps the last result if you leave and come back

const EXAMPLES = [
  ["Order processing", "When a customer places an order, verify payment, check product availability, confirm the order, and send a notification. If payment fails or the product is out of stock, notify the customer and cancel the order."],
  ["Employee onboarding", "When a new employee is hired, HR creates their account, IT prepares a laptop, the manager assigns a buddy, and the employee completes training. If training isn't finished within two weeks, send a reminder."],
  ["Support ticket", "When a customer submits a support ticket, classify its priority. Urgent tickets go straight to a senior agent; others are answered by the support team. If the customer isn't satisfied, escalate to a manager, then close the ticket."],
  ["Leave approval", "An employee submits a leave request. The manager reviews it. If approved, HR updates the leave balance and the employee is notified. If rejected, the employee is told the reason."],
];

const LOADING_MESSAGES = [
  "Reading your description…",
  "Designing the steps…",
  "Adding decisions and branches…",
  "Checking the workflow structure…",
  "Almost there…",
];

function loadLast() {
  try { return JSON.parse(sessionStorage.getItem(LAST_KEY)); } catch { return null; }
}

export default {
  title: "AI Generator",

  async render(view, ctx) {
    const last = loadLast();
    const prefill = sessionStorage.getItem(PREFILL_KEY);
    sessionStorage.removeItem(PREFILL_KEY);

    render(view, html`
      <div class="page-header">
        <div><h1>AI Workflow Generator</h1>
          <p>Describe a business process in plain English. WorkCanvas turns it into a structured, editable workflow.</p></div>
      </div>
      <div id="ai-notice"></div>

      <div class="grid grid-main">
        <form class="card stack" id="gen-form" novalidate>
          <div class="field">
            <label for="description">Describe your process</label>
            <textarea class="textarea" id="description" rows="7" maxlength="${MAX}"
              placeholder="When a customer places an order, verify payment, check product availability, confirm the order, and send a notification."></textarea>
            <div class="row"><span class="field-hint">Tip: mention decisions ("if… otherwise…") and what happens when something fails.</span>
              <span class="spacer"></span><span class="char-count" id="count"></span></div>
          </div>
          <div class="field">
            <span class="label">Or start from an example</span>
            <div class="chips">${EXAMPLES.map(([name], i) => html`<button type="button" class="chip" data-example="${i}">${name}</button>`)}</div>
          </div>
          <div class="row">
            <button class="btn btn-primary btn-lg" id="gen-button" type="submit">${ic("sparkles")}Generate workflow</button>
            <span class="field-hint">or press Ctrl + Enter</span>
          </div>
        </form>

        <aside class="card">
          <div class="card-header"><h2>How it works</h2></div>
          <ol class="step-list">
            <li class="step" data-type="start"><div><div class="step-label">1. Describe</div><div class="step-desc">Write what happens, in order, in your own words.</div></div></li>
            <li class="step" data-type="action"><div><div class="step-label">2. Generate</div><div class="step-desc">Claude designs the steps, decisions and outcomes.</div></div></li>
            <li class="step" data-type="condition"><div><div class="step-label">3. Check</div><div class="step-desc">WorkCanvas validates the structure and fixes problems automatically.</div></div></li>
            <li class="step" data-type="end"><div><div class="step-label">4. Save &amp; edit</div><div class="step-desc">Save it, then refine it in the visual editor.</div></div></li>
          </ol>
          <p class="small muted" style="margin-top:14px">WorkCanvas designs workflows. It doesn't carry out the actions in them (like sending emails or taking payments).</p>
        </aside>
      </div>

      <section id="result" style="margin-top:24px" aria-live="polite"></section>`);

    const form = view.querySelector("#gen-form");
    const textarea = view.querySelector("#description");
    const button = view.querySelector("#gen-button");
    const count = view.querySelector("#count");
    const result = view.querySelector("#result");
    let busy = false;
    let timer = null;

    const updateCount = () => {
      const n = textarea.value.trim().length;
      count.textContent = `${n} / ${MAX}`;
      count.classList.toggle("over", n > MAX);
    };
    textarea.addEventListener("input", updateCount);
    textarea.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) form.requestSubmit();
    });
    view.querySelectorAll("[data-example]").forEach((chip) =>
      chip.addEventListener("click", () => {
        textarea.value = EXAMPLES[Number(chip.dataset.example)][1];
        updateCount();
        textarea.focus();
      }));

    textarea.value = prefill || (last && last.description) || "";
    updateCount();
    if (last && !prefill) showResult(last.result, last.savedId);

    getHealth().then((h) => {
      if (ctx.isActive() && !h.ai_configured) render(view.querySelector("#ai-notice"), html`<div style="margin-bottom:20px">${aiSetupNotice()}</div>`);
    }).catch(() => {});

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (busy) return;
      const description = textarea.value.trim();
      if (description.length < MIN) {
        toast(`Please describe your process in a bit more detail (at least ${MIN} characters).`, "warning");
        textarea.focus();
        return;
      }

      busy = true;
      setLoading(button, true, "Generating…");
      showLoading();
      try {
        const data = await api.generate(description);
        sessionStorage.setItem(LAST_KEY, JSON.stringify({ description, result: data, savedId: null }));
        if (!ctx.isActive()) return;
        showResult(data, null);
        toast(`Generated "${data.name}" with ${plural(data.nodes.length, "step")}.`, "success");
      } catch (error) {
        if (!ctx.isActive()) return;
        render(result, html`<div class="alert alert-error">${ic("alert")}<div>
          <div class="alert-title">Couldn't generate the workflow</div><p>${error.message}</p></div></div>`);
        toast(error.message, "error");
      } finally {
        busy = false;
        stopTimer();
        if (ctx.isActive()) setLoading(button, false);
      }
    });

    function stopTimer() { if (timer) clearInterval(timer); timer = null; }

    function showLoading() {
      const started = Date.now();
      render(result, html`<div class="card loading-block">
        <span class="spinner"></span>
        <div><div class="step-label" id="load-msg">${LOADING_MESSAGES[0]}</div>
        <div class="small" id="load-time">This usually takes 15–60 seconds.</div></div>
      </div>`);
      timer = setInterval(() => {
        const seconds = Math.floor((Date.now() - started) / 1000);
        const msg = result.querySelector("#load-msg");
        const time = result.querySelector("#load-time");
        if (!msg) return stopTimer();
        msg.textContent = LOADING_MESSAGES[Math.min(Math.floor(seconds / 8), LOADING_MESSAGES.length - 1)];
        time.textContent = `${seconds}s elapsed · this usually takes 15–60 seconds.`;
      }, 1000);
    }

    function showResult(data, savedId) {
      render(result, html`<div class="card stack">
        <div class="card-header" style="margin:0">
          <div class="field" style="flex:1;min-width:220px">
            <label for="wf-name">Workflow name</label>
            <input class="input" id="wf-name" maxlength="120" value="${data.name}">
          </div>
          ${validationBadge(data.validation)}
        </div>
        ${data.description ? html`<p class="muted">${data.description}</p>` : ""}
        ${data.repaired ? html`<div class="alert alert-info">${ic("info")}<div>
          <p>The first draft had structural problems, so WorkCanvas asked the AI to fix them automatically.</p></div></div>` : ""}
        ${validationSummary(data.validation)}
        <div>
          <div class="row" style="margin-bottom:10px"><h2 style="font-size:1rem">Steps</h2>
            <span class="badge badge-neutral">${plural(data.nodes.length, "step")}</span>
            <span class="badge badge-neutral">${plural(data.edges.length, "connection")}</span></div>
          ${stepList(data.nodes, data.edges)}
        </div>
        <div class="row" style="border-top:1px solid var(--border);padding-top:16px">
          <button class="btn btn-primary" id="save-open">${ic("canvas")}Save &amp; open in editor</button>
          <button class="btn btn-secondary" id="save">${ic("save")}Save workflow</button>
          <span class="spacer"></span>
          <button class="btn btn-ghost" id="regenerate">${ic("refresh")}Regenerate</button>
        </div>
      </div>`);

      const saveBtn = result.querySelector("#save");
      const openBtn = result.querySelector("#save-open");
      const nameInput = result.querySelector("#wf-name");

      const markSaved = (id) => {
        savedId = id;
        render(saveBtn, html`${ic("check")}Saved`);
        saveBtn.disabled = true;
        render(openBtn, html`${ic("canvas")}Open in editor`);
        const stored = loadLast();
        if (stored) sessionStorage.setItem(LAST_KEY, JSON.stringify({ ...stored, savedId: id }));
      };
      if (savedId) markSaved(savedId);

      async function save(button) {
        if (savedId) return savedId;
        const name = nameInput.value.trim();
        if (!name) {
          toast("Please give the workflow a name.", "warning");
          nameInput.focus();
          return null;
        }
        setLoading(button, true, "Saving…");
        try {
          const saved = await api.createWorkflow({ name, description: data.description, nodes: data.nodes, edges: data.edges });
          setLoading(button, false);
          markSaved(saved.id);
          toast(`Saved "${saved.name}".`, "success");
          return saved.id;
        } catch (error) {
          setLoading(button, false);
          toast(`Couldn't save: ${error.message}`, "error");
          return null;
        }
      }

      saveBtn.addEventListener("click", () => save(saveBtn));
      openBtn.addEventListener("click", async () => {
        const id = await save(openBtn);
        if (id) location.hash = `#/editor/${id}`;
      });
      result.querySelector("#regenerate").addEventListener("click", () => form.requestSubmit());
    }

    return stopTimer; // cleanup when leaving the page
  },
};
