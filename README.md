# WorkCanvas

**Turn your ideas into visual workflows.**

Describe a business process in plain English and WorkCanvas uses Claude AI to turn it into a flowchart. You can then edit it, check it for mistakes and export it.

![Dashboard](docs/screenshots/dashboard.png)

![Visual editor](docs/screenshots/editor.png)

![Saved workflows](docs/screenshots/workflows.png)

## Features

- **AI Generator:** describe a process and get a complete workflow.
- **Visual Editor:** drag, connect, rename, undo and redo, zoom, and auto-arrange.
- **Decisions:** Yes/No branches.
- **Validation:** finds missing steps, dead ends and loops with no way out.
- **AI explanation:** a plain-language walkthrough of the workflow.
- **Documentation and export:** JSON, SVG, PNG, Markdown or TXT, plus importing JSON files.
- **Saved workflows:** open, duplicate, search and delete.

WorkCanvas designs and documents workflows. It does not carry out the steps.

## Built with

HTML, CSS and vanilla JavaScript (SVG) · Python, FastAPI and Pydantic · SQLite (SQLAlchemy) · Anthropic Claude API · Pytest

## Run it locally (Windows CMD)

You need Python 3.10 or newer.

```cmd
cd WorkCanvas
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
copy .env.example .env
```

Open `.env` and add your Anthropic API key:

```ini
ANTHROPIC_API_KEY=your-key-here
```

Start the app, then open **http://localhost:8000**:

```cmd
uvicorn backend.app.main:app --port 8000
```

Without a key, everything works except Generate and Explain.

## Tests

```cmd
pytest
```

## Security

The API key is used only by the server and is never sent to the browser. `.env` is excluded from git.
