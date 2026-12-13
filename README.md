# WorkCanvas

**Turn your ideas into visual workflows.** Describe a process in plain English, and WorkCanvas uses Claude AI to build a flowchart you can edit, check and export.

![Dashboard](docs/screenshots/dashboard.png)
![Editor](docs/screenshots/editor.png)
![Saved workflows](docs/screenshots/workflows.png)

**Built with:** HTML, CSS and JavaScript · FastAPI · SQLite · Claude API

## Run

```cmd
pip install -r requirements.txt
copy .env.example .env
uvicorn backend.app.main:app --port 8000
```

Add your `ANTHROPIC_API_KEY` to `.env`, then open http://localhost:8000.
