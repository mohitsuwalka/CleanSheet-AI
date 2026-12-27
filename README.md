# CleanSheet AI

CleanSheet AI is a Microsoft Excel Add-in that helps users clean, standardize, validate, and analyze messy spreadsheet data using natural-language AI prompts (translated into safe, structured JSON operations) and deterministic manual cleaning tools.

The backend is designed as a **host-agnostic Python API** built with FastAPI, Pandas, and OpenPyXL so it can power both the Excel Add-in and a future standalone web application without rewriting the cleaning engine.

> **Current status:** Foundation scaffold only (v0.1.0). Excel worksheet reading/writing, data-quality analysis, and AI prompt cleaning are **not yet implemented or tested inside Microsoft Excel**.

---

## Architecture Overview

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full system diagram, security boundaries, and frontend–add-in–backend communication protocol.

```
CleanSheet-AI/
├── docs/
│   ├── ARCHITECTURE.md            # System design & communication flow
│   └── DEVELOPMENT_CHECKLIST.md   # Phased build & verification checklist
├── frontend/                      # React + TypeScript + Tailwind CSS + Vite + Office.js
│   ├── manifest.xml               # Excel Task Pane add-in manifest
│   ├── public/assets/             # Add-in ribbon icons (16, 32, 64, 80 px)
│   └── src/
│       ├── components/            # Minimal SaaS task pane UI shell
│       ├── services/              # Office.js adapter & typed FastAPI client
│       └── types/                 # TypeScript contracts
└── backend/                       # Reusable Python FastAPI backend
    ├── pyproject.toml             # Project config & dependency ranges
    ├── requirements.txt           # Pip-compatible dependency list
    └── app/
        ├── api/v1/                # Versioned REST endpoints (/api/v1/health)
        ├── core/                  # Settings & exception handling
        ├── schemas/               # Host-agnostic Pydantic request/response models
        └── services/
            ├── cleaning_engine/   # Declarative Pandas/OpenPyXL operations (no exec)
            └── ai/                # Structured JSON LLM planner contract
```

---

## Security & Safety Principles

- **No arbitrary code execution:** AI prompts are planned into a strictly typed, whitelisted JSON schema (`CleaningOperation`). Arbitrary Python, JS, or Excel formula execution is prohibited.
- **No frontend secrets:** All LLM API keys and credentials live exclusively in backend environment variables (`backend/.env`).
- **Explicit user approval:** Original worksheet data must never be overwritten automatically; changes require a preview and explicit confirmation.
- **No mock Excel data:** Outside Microsoft Excel, the app clearly reports *Standalone Browser* mode and displays no fabricated spreadsheet data.

---

## Prerequisites

- **Node.js** 18+ (tested in this workspace with Node v26.13.1, npm 11.20.0)
- **Python** 3.11–3.13 (managed in this workspace with `uv` 0.13.7 + Python 3.13.18)
- **Microsoft Excel** (Desktop or Web) — required later when sideloading and testing `frontend/manifest.xml`

---

## Running Locally

### 1. Run the Backend (FastAPI)

From `backend/`:

```powershell
# Copy env template (optional for health check; required later for AI keys)
Copy-Item .env.example .env

# Activate the virtual environment created by uv
.\.venv\Scripts\Activate.ps1

# Start the API server
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Verify:
- Health endpoint: `http://127.0.0.1:8000/api/v1/health`
- Interactive OpenAPI docs: `http://127.0.0.1:8000/docs`

### 2. Install & Verify Local HTTPS Dev Certificates (One-Time)

Microsoft Excel requires Add-ins to be served over **trusted HTTPS** (`https://localhost:3000`). From `frontend/`:

```powershell
# Generate and trust Microsoft's Office Add-in development certificate
npm run certs:install

# Confirm the certificate is installed and trusted
npm run certs:verify
```

When prompted by Windows Security, approve trusting **"Developer CA for Microsoft Office Add-ins"**.

### 3. Run the Frontend (React + Vite over HTTPS)

From `frontend/`:

```powershell
# Starts HTTPS dev server on https://localhost:3000 (matches manifest.xml)
# Proxies /api -> http://127.0.0.1:8000
npm run dev
```

If you want plain HTTP for quick browser-only UI checks:

```powershell
npm run dev:http
```

### 4. Sideload into Microsoft Excel Desktop (Windows)

> **Important:** Sideloading and Excel integration have **not** been tested yet. Complete these steps in Excel Desktop after both backend and HTTPS frontend are running.

1. Start the **backend** (`uvicorn app.main:app --reload --host 127.0.0.1 --port 8000`).
2. Start the **frontend** over HTTPS (`npm run dev` in `frontend/`).
3. Verify `https://localhost:3000/index.html` loads in your browser with no certificate warning.
4. Sideload `frontend/manifest.xml` into Excel Desktop using either method:
   - **Option A — Shared Folder Catalog (manual):**
     1. Create a local folder (e.g., `C:\ExcelAddins`) and share it on Windows (Right-click → Properties → Sharing → Share). Copy `frontend\manifest.xml` into it.
     2. In Excel, open **File → Options → Trust Center → Trust Center Settings → Trusted Add-in Catalogs**.
     3. Paste the network share path (e.g., `\\<YourPCName>\ExcelAddins`), click **Add catalog**, check **Show in Menu**, click **OK**, and restart Excel.
     4. Open a workbook → **Home → Add-ins** (or **Insert → My Add-ins**) → **Shared Folder** → select **CleanSheet AI** → **Add**.
   - **Option B — Office Add-in Debugging CLI:**
     ```powershell
     cd frontend
     npx --yes office-addin-debugging start manifest.xml desktop
     ```
5. Click **Open CleanSheet** on the **Home** tab to open the task pane and confirm it detects **Microsoft Excel** and **API Online**.

---

## Useful Commands

| Location | Command | Purpose |
| --- | --- | --- |
| `frontend/` | `npm run dev` | Start Vite dev server (HTTP) |
| `frontend/` | `npm run dev:https` | Start Vite dev server (HTTPS via basic-ssl) |
| `frontend/` | `npm run typecheck` | Run TypeScript type check |
| `frontend/` | `npm run build` | Type-check and build production bundle |
| `frontend/` | `npm run validate:manifest` | Validate `manifest.xml` schema |
| `backend/` | `uvicorn app.main:app --reload` | Run FastAPI development server |

---

## Development Roadmap

Track progress in [docs/DEVELOPMENT_CHECKLIST.md](docs/DEVELOPMENT_CHECKLIST.md).
