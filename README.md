# WorkCanvas

**Turn your ideas into visual workflows.**

WorkCanvas is an AI workflow generator and visual editor. Describe a business process in plain English and WorkCanvas, using Claude, designs it as a flowchart of steps and decisions. You can then edit it on a canvas, check it for mistakes, get a plain-language explanation, generate documentation, and export it as JSON, SVG, PNG, Markdown or text.

![WorkCanvas dashboard](docs/screenshots/dashboard.png)

![The visual editor](docs/screenshots/editor.png)

> **What WorkCanvas is and isn't:** WorkCanvas *designs and documents* workflows. It does not carry out the steps. It doesn't send emails, take payments or connect to other systems.

---

## Contents

- [Features](#features)
- [Tech stack](#tech-stack)
- [Quick start (Windows)](#quick-start-windows)
- [Running it again later](#running-it-again-later)
- [Configuration](#configuration)
- [Using WorkCanvas](#using-workcanvas)
- [Running the tests](#running-the-tests)
- [API reference](#api-reference)
- [Project structure](#project-structure)
- [Security](#security)
- [Putting it on GitHub](#putting-it-on-github)
- [Deploying online](#deploying-online)
- [Troubleshooting](#troubleshooting)

---

## Features

| Feature | What it does |
|---|---|
| **Dashboard** | Stats, recent workflows, and a quick box to start generating. |
| **AI Generator** | Describe a process; Claude returns a workflow of start, action, decision and end steps. It is laid out automatically and checked; if Claude's first attempt has problems, WorkCanvas asks it to fix them once. |
| **Visual Editor** | An SVG canvas: drag steps, connect them by dragging from a step's dot, double-click to rename, zoom and pan, undo and redo (Ctrl+Z / Ctrl+Y), auto-arrange, and Ctrl+S to save. |
| **Conditional branching** | Decision steps (diamonds) with labelled paths such as *Yes* / *No*. |
| **Validation** | Live checks while you edit: missing start or end, dead ends, unreachable steps, loops with no way out, decisions with only one path, unlabelled branches and more. Problems are highlighted on the canvas. |
| **AI explanation** | Claude explains the workflow in plain language, step by step. |
| **Documentation** | A readable document built from the workflow: an overview, every step, a decision table, the possible outcomes and the validation results (plus the AI explanation, if you've run one). It works without AI. |
| **Saved workflows** | Save, open, update, duplicate, delete, search and sort. |
| **Export / import** | JSON (re-importable), SVG, PNG (2× resolution), Markdown and TXT. Import a JSON file from the Saved Workflows page. |
| **Settings** | Shows whether the AI is connected (never the key itself), the theme (light / dark / system) and delete confirmation. |

## Tech stack

- **Frontend:** HTML5, CSS3 and vanilla JavaScript (ES modules), the Fetch API and SVG. No frameworks.
- **Backend:** Python, FastAPI, Pydantic and Uvicorn.
- **AI:** the official Anthropic Python SDK. The model is `claude-opus-5-5` by default.
- **Database:** SQLite through SQLAlchemy.
- **Tests:** Pytest.

---

## Quick start (Windows)

You need **Python 3.10 or newer** ([python.org](https://www.python.org/downloads/); tick *"Add Python to PATH"* during install). Check it in **Command Prompt (CMD)**:

```cmd
python --version
```

**1. Open the project folder**

```cmd
cd %USERPROFILE%\Desktop\WorkCanvas
```

**2. Create and activate a virtual environment.** This keeps WorkCanvas's packages separate from the rest of your system.

```cmd
python -m venv venv
venv\Scripts\activate
```

`(venv)` now appears at the start of the prompt.

**3. Install the packages**

```cmd
pip install -r requirements.txt
```

**4. Create your settings file**

```cmd
copy .env.example .env
notepad .env
```

Put your Anthropic API key after `ANTHROPIC_API_KEY=` (create one at [console.anthropic.com](https://console.anthropic.com/settings/keys)), then save and close Notepad. No quotes or spaces are needed:

```ini
ANTHROPIC_API_KEY=sk-ant-...your key...
```

> The key is optional to get started. Without it, the editor, validation, documentation, saving and export all work; only *Generate* and *Explain* need it.

**5. Start WorkCanvas**

```cmd
uvicorn backend.app.main:app --port 8000
```

**6. Open it:** go to **http://localhost:8000** in your browser.

To stop the server, press **Ctrl+C** in the CMD window.

## Running it again later

```cmd
cd %USERPROFILE%\Desktop\WorkCanvas
venv\Scripts\activate
uvicorn backend.app.main:app --port 8000
```

> **PowerShell users:** activate with `venv\Scripts\Activate.ps1`. If PowerShell blocks scripts, run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once.
> **Git Bash users:** `source venv/Scripts/activate`.

---

## Configuration

All settings live in `.env` (copied from `.env.example`). Restart the server after changing it.

| Setting | Default | Purpose |
|---|---|---|
| `ANTHROPIC_API_KEY` | *(empty)* | Your Claude API key. It is required for Generate and Explain, and only the server reads it. |
| `ANTHROPIC_MODEL` | `claude-opus-5-5` | Which Claude model to use. |
| `DATABASE_URL` | `sqlite:///./workcanvas.db` | Where workflows are stored. Relative paths are inside the project folder. |
| `APP_PASSWORD` | *(empty)* | Optional. When set, the browser asks for this password before showing WorkCanvas (any username works). Recommended when deployed online. |

**Cost note:** each *Generate* or *Explain* call uses your Anthropic account, typically a few cents per call with the default model. Everything else is free and works offline.

---

## Using WorkCanvas

1. **Generate:** go to *AI Generator*, describe a process (or pick an example) and press **Generate** (Ctrl+Enter). Review the steps, then **Save** or **Save & open in editor**.
2. **Edit:** in the *Editor*:
   - Add steps from the palette on the left.
   - **Drag** a step to move it.
   - **Drag from the dot** under a step onto another step to connect them.
   - **Double-click** a step to rename it.
   - Click a step or connection to edit it in the right-hand panel. Press **Delete** to remove it.
   - Use **Auto-arrange** to tidy the layout.
3. **Check:** the status button in the toolbar shows *Valid* or the number of problems. The *Problems* tab lists them, and clicking one highlights it.
4. **Explain:** in the *Explain* tab, Claude describes what the workflow does.
5. **Export:** use **Export** in the toolbar to view or download documentation, or download JSON, SVG or PNG.
6. **Manage:** go to *Saved Workflows* to search, open, duplicate, delete or **Import JSON**.

---

## Running the tests

With the virtual environment active:

```cmd
pytest
```

The 87 tests cover the API, the database, the validator, the documentation generator, the optional password and the AI integration. **The tests never call the real Claude API:** they use fakes, so they are free and need no key.

---

## API reference

Interactive docs are at **http://localhost:8000/docs** while the server is running.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | App status, and whether the AI is configured. |
| POST | `/api/workflows/generate` | `{description}` → a generated workflow (not saved). |
| POST | `/api/workflows/validate` | A workflow → `{valid, errors, warnings}`. |
| POST | `/api/workflows/explain` | A workflow → a plain-language summary and per-step explanations. |
| POST | `/api/workflows/layout` | A workflow → the same workflow, neatly positioned. |
| POST | `/api/workflows/document` | A workflow plus `format` (`markdown` or `text`) → documentation. |
| GET | `/api/workflows` | List saved workflows. |
| POST | `/api/workflows` | Save a new workflow. |
| GET | `/api/workflows/{id}` | Get one workflow. |
| PUT | `/api/workflows/{id}` | Update a workflow (partial updates allowed). |
| DELETE | `/api/workflows/{id}` | Delete a workflow. |

A workflow looks like this:

```json
{
  "name": "Order processing",
  "description": "Handle a new order",
  "nodes": [
    {"id": "n1", "type": "start", "label": "Order placed", "description": "", "position": {"x": 0, "y": 0}},
    {"id": "n2", "type": "condition", "label": "Payment verified?", "description": "", "position": {"x": 0, "y": 150}}
  ],
  "edges": [
    {"id": "e1", "source": "n1", "target": "n2", "label": ""}
  ]
}
```

Step `type` is one of `start`, `action`, `condition` (a decision) or `end`. The API allows at most 200 steps and 400 connections.

---

## Project structure

```
WorkCanvas/
├── backend/app/
│   ├── main.py              App entry point: routes, security headers, optional password, serves the frontend
│   ├── config.py            Reads settings from .env
│   ├── database.py          SQLite connection (SQLAlchemy)
│   ├── models.py            The workflows table
│   ├── schemas.py           Request/response shapes and their limits (Pydantic)
│   ├── routes/
│   │   ├── health.py        GET /api/health
│   │   └── workflows.py     All /api/workflows endpoints
│   ├── services/
│   │   ├── ai_service.py    Claude calls: generate, repair, explain; safe error handling
│   │   ├── validator.py     Workflow validation rules
│   │   ├── layout.py        Automatic layout
│   │   └── docs_generator.py  Markdown / text documentation
│   └── prompts/             Instructions sent to Claude (generate, repair, explain)
├── frontend/
│   ├── index.html           The single page
│   ├── css/styles.css       All styles (light and dark themes)
│   └── js/
│       ├── app.js           Router and app shell
│       ├── api.js           Talks to the backend
│       ├── ui.js            Safe HTML rendering, toasts, dialogs, preferences
│       ├── components.js    Shared pieces (workflow rows, step lists, validation)
│       ├── icons.js, status.js
│       ├── pages/           Dashboard, Generator, Editor, Saved Workflows, Settings
│       └── editor/          Canvas, geometry, undo history, export
├── tests/                   Pytest tests
├── docs/screenshots/        Images used in this README
├── .env.example             Settings template (no real secrets)
├── requirements.txt
└── pytest.ini
```

---

## Security

- **The API key never reaches the browser.** Only the server reads it, from `.env`. The Settings page shows *whether* a key is set, never the key.
- **`.env` is listed in `.gitignore`**, so it is never committed. `.env.example` contains no real credentials.
- **Every request is validated** by Pydantic: types, text lengths, step counts and allowed values. Bad input gets a clear `422` error.
- **AI failures are handled safely.** A missing key, invalid key, rate limit, timeout or outage each produces a friendly message, and raw provider errors (which could include sensitive details) are never shown.
- **No unsafe HTML.** The frontend escapes all text (including AI output and imported files), and the canvas uses `textContent`.
- **Security headers:** `X-Content-Type-Options`, `X-Frame-Options` and `Referrer-Policy`.
- **Optional password** (`APP_PASSWORD`) for deployments. Without it, anyone who can reach the server can use it and spend your API credits.
- **Claude's instructions** treat your descriptions as data, not commands.

---

## Putting it on GitHub

**1.** Create an empty repository on [github.com/new](https://github.com/new) named `WorkCanvas`. Don't add a README, .gitignore or licence, because the project already has them.

**2.** Before pushing, check that `.env` will **not** be included:

```cmd
git status --ignored
```

`.env` must appear under *Ignored files* and **never** under *Changes to be committed*. You can also confirm it directly:

```cmd
git check-ignore .env
```

This should print `.env`.

**3.** Connect and push (replace `YOUR-USERNAME`):

```cmd
git remote add origin https://github.com/YOUR-USERNAME/WorkCanvas.git
git branch -M main
git push -u origin main
```

GitHub will ask you to sign in the first time.

> **If you ever commit a real key by mistake:** delete it immediately in the [Anthropic Console](https://console.anthropic.com/settings/keys) and create a new one. Removing it from the files is not enough, because it stays in the git history.

---

## Deploying online

WorkCanvas is one FastAPI app that serves both the API and the website, so it can run on any host that supports Python. Here are the steps for **[Render](https://render.com)**:

1. Push the project to GitHub (see above).
2. On Render, choose **New → Web Service** and pick your repository.
3. Use these settings:
   - **Runtime:** Python
   - **Build command:** `pip install -r requirements.txt`
   - **Start command:** `uvicorn backend.app.main:app --host 0.0.0.0 --port $PORT`
   - **Health check path:** `/api/health`
4. Under **Environment**, add these variables. They are stored as secrets on Render, not in your code:
   - `ANTHROPIC_API_KEY`: your key
   - `APP_PASSWORD`: a strong password, **strongly recommended** so strangers can't use your API credits
   - `ANTHROPIC_MODEL`: optional
5. **Keep your saved workflows.** On many hosts, including Render's free plan, local files are wiped on every restart or deploy, and the SQLite database is a local file. To keep workflows:
   - Add a **persistent disk** (a paid feature on Render) mounted at, for example, `/var/data`.
   - Set `DATABASE_URL=sqlite:////var/data/workcanvas.db`. Note the **four** slashes for an absolute path.
   - Otherwise, treat the deployment as a demo and use **Export → JSON** to keep copies.
6. Click **Deploy**. Your app will be available at `https://your-app.onrender.com`, which uses HTTPS automatically. That matters, because the password is sent with every request.

The same start command works on most other Python hosts, such as Railway, Fly.io or a VPS.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `'python' is not recognized` | Reinstall Python and tick *Add Python to PATH*, or try `py` instead of `python`. |
| `'uvicorn' is not recognized` | The virtual environment isn't active. Run `venv\Scripts\activate` first. |
| Settings says *AI not configured* | Add `ANTHROPIC_API_KEY` to `.env` (with no quotes) and **restart the server**. |
| *"The API key was rejected"* | The key is wrong or was deleted. Create a new one in the Anthropic Console. |
| *"Port 8000 is already in use"* / `[Errno 10048]` | WorkCanvas (or something else) is already running. Close the other CMD window, or use `--port 8001` and open http://localhost:8001. |
| The page is blank or unstyled | Press Ctrl+F5 to hard-refresh. WorkCanvas also fixes a Windows setting that can serve `.js` files with the wrong type. |
| `--reload` makes the server hang | On some Windows setups `uvicorn --reload` stops responding after a file change. Run without `--reload` and restart with Ctrl+C when you change Python code. |
| Generation is slow | A detailed workflow can take 20 to 60 seconds; the page shows a timer while it works. |
