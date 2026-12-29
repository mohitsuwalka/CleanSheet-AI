# CleanSheet AI

**Your Intelligent Excel Data Assistant**

CleanSheet AI helps you inspect, validate, standardize, and clean messy spreadsheet data both as a **Standalone Browser Workspace** and as a **Microsoft Excel Add-in** (Desktop and Web). It combines deterministic manual cleaning tools, transparent quality scoring, and optional Bring-Your-Own-Key (BYOK) natural-language AI planning backed by a reusable Python FastAPI engine.

---

## Live Links

| Resource | URL |
| --- | --- |
| **Browser App** | https://clean-sheet-ai-mu.vercel.app/ |
| **Documentation** | https://clean-sheet-ai-mu.vercel.app/docs |
| **Support** | https://clean-sheet-ai-mu.vercel.app/support |
| **Privacy Policy** | https://clean-sheet-ai-mu.vercel.app/privacy |
| **Terms of Service** | https://clean-sheet-ai-mu.vercel.app/terms |
| **Backend Health** | https://cleansheet-ai-vl02.onrender.com/api/v1/health |

---

## Key Features (v1.0.0)

### Dual-Mode Experience
- **Standalone Browser Mode:** Upload `.xlsx` or UTF-8 `.csv` files (up to **10 MB**, macro-enabled `.xlsm` rejected), switch between worksheets, or click **Try Sample Dataset** (`Sample Customers`, 18 rows × 6 columns of fictional data).
- **Microsoft Excel Add-in:** Compact `Office.js` task pane for Excel Desktop (Windows/Mac) and Excel for the web. Reads the selected range and writes approved output strictly to a **new** `Cleaned Data` worksheet.

### Deterministic Data Cleaning & Profiling (No AI Key Required)
- **Automatic Data Quality Profiler:** Transparent score out of `100`, grade (`Excellent`, `Good`, `Fair`, `Needs Attention`), penalty breakdown, and detailed findings table.
- **Five Deterministic Operations:**
  1. **Trim Spaces** (`trim_whitespace`)
  2. **Remove Duplicates** (`remove_duplicates`)
  3. **Find and Replace** (`find_replace`, exact/contains, optional case sensitivity)
  4. **Standardize Text** (`change_case`: `UPPERCASE`, `lowercase`, `Title Case`)
  5. **Handle Missing Values** (`fill_missing`)
- **Applied Steps Queue & Undo/Redo:** Queue up to **20** sequential steps, undo/redo, remove individual steps, or clear all (undoable). Every recalculation runs from the **original** dataset values.
- **Before & After Data Quality Score:** Atomic backend comparison with score delta, grade transition, and a collapsible 7-category breakdown (Duplicate rows, Missing cells, Invalid emails, Whitespace issues, Inconsistent casing, Empty rows & columns, Data type warnings).
- **Session Cleaning History:** Memory-only history capped at **50** entries for the active dataset, tracking *Previewed*, *Worksheet Created*, and *Download Initiated* statuses.
- **Downloadable Quality Reports:** Client-side, print-ready **HTML report** (`.html`, Print → Save as PDF) and formula-injection-safe **CSV summary** (`.csv`) containing aggregate metadata and safe operation summaries only.

### Optional AI Natural-Language Planning (BYOK)
- **Connect Your AI** supports **OpenAI**, **Google Gemini** (default `gemini-3.5-flash-lite`), and **Anthropic Claude**.
- AI responses are validated into the five allowlisted deterministic cleaning operations only — arbitrary AI-generated code is never executed.
- **Local AI (Ollama / LM Studio)** is shown as *Coming Soon* and is not active in v1.0.0.

---

## Architecture Overview

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the complete v1.0.0 system design, API endpoints, security boundaries, and data flows.

```mermaid
flowchart LR
    Browser["Standalone Browser\n(.xlsx / .csv Upload)"] -->|HTTPS JSON\n/ Multipart| API
    Excel["Microsoft Excel\n(Desktop / Web)"] <-->|Office.js\nExcel.run| TaskPane["Frontend Task Pane\n(React + TS + Vite)"]
    TaskPane <-->|HTTPS JSON\n/api/v1/*| API["FastAPI Backend\n(Python 3.13 on Render)"]
    API --> Engine["Deterministic Engine\n(Profiler + Pipeline)"]
    API --> Files["Safe XLSX / CSV I/O\n(OpenPyXL + Body Limits)"]
    API --> AI["BYOK AI Planner\n(Allowlisted JSON)"]
    AI -.->|Per-request\nX-AI-* Headers| LLM["OpenAI / Gemini / Anthropic"]
```

---

## Security & Privacy Highlights

- **Non-destructive by design:** Original Excel worksheets and uploaded files are never overwritten. Approved results are written to a new `Cleaned Data` worksheet (Excel) or downloaded as a new `.xlsx` workbook (browser).
- **Explicit approval & formula acknowledgement:** Users must review the Before/After preview and explicitly approve output; formula-containing ranges require a separate acknowledgement that calculated values (not live formulas) are written.
- **BYOK key lifecycle:** User API keys stay in **React in-memory state only** (never saved in `localStorage`, `sessionStorage`, cookies, or IndexedDB), are sent per request in `X-AI-*` HTTPS headers, are cleared when leaving *Connect Your AI* mode or disconnecting, and are not logged or persisted by CleanSheet AI. Server-side `.env` fallback is **disabled by default** (`ALLOW_SERVER_AI_FALLBACK=false`).
- **AI data minimization & consent:** AI planning requires explicit user consent and sends only column headers, row/column counts, up to 5 sample rows (max 40 characters per cell), and the user's prompt.
- **Upload & export protections:** `10 MB` max file size, pure ASGI streaming body limits (`11 MB` parse / `22 MB` export), `50 MB` decompressed ZIP cap, zip-slip/encryption/macro rejection, and Excel/CSV formula-injection neutralization.
- **Report privacy:** Quality reports exclude raw spreadsheet rows, individual email addresses, API keys, and literal user-entered Find/Replace or Fill Missing text.
- **Production hardening:** `DEBUG=false`, `/docs` disabled (`404`) in production, strict CORS, HSTS, `X-Content-Type-Options: nosniff`, and per-IP rate limiting (`10/min` AI endpoints, `20/min` file endpoints).

*Note:* Starlette's multipart parser (`SpooledTemporaryFile`) may transiently spool uploaded files larger than 1 MB to OS temporary storage until the request completes and the handle is closed.

---

## Technology Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React `18.3.1`, TypeScript `5.6.3`, Tailwind CSS `3.4.15`, Vite `6.0.0`, `lucide-react` `0.460.0`, Office.js (`@types/office-js` `1.0.400`) |
| **Backend** | Python `3.11–3.13` (prod `3.13.18`), FastAPI `>=0.115,<1`, Uvicorn `>=0.32,<1`, Pydantic `>=2.9,<3`, Pydantic Settings `>=2.6,<3`, Pandas `>=2.2.3,<3`, OpenPyXL `>=3.1.5,<4`, `httpx` `>=0.27.2,<1`, `python-multipart` `>=0.0.20,<1` |
| **Hosting** | Vercel (frontend) & Render Free (backend) |

---

## Local Development Setup

### Prerequisites
- **Node.js** 18+ (22 recommended)
- **Python** 3.11–3.13 (workspace uses `uv` + Python 3.13)
- **Microsoft Excel** (optional — required only for sideloading the add-in)

### 1. Start the Backend (FastAPI)

From `backend/`:

```powershell
Copy-Item .env.example .env
.\.venv\Scripts\Activate.ps1
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

- Health check: `http://127.0.0.1:8000/api/v1/health`
- Local Swagger docs (development only): `http://127.0.0.1:8000/docs`

### 2. Install Local HTTPS Dev Certificates (One-Time, for Excel Add-in)

From `frontend/`:

```powershell
npm run certs:install
npm run certs:verify
```

### 3. Start the Frontend (React + Vite over HTTPS)

From `frontend/`:

```powershell
# Starts HTTPS dev server on https://localhost:3000 (matches manifest.xml)
# Proxies /api -> http://127.0.0.1:8000
npm run dev
```

For plain HTTP browser-only checks:

```powershell
npm run dev:http
```

### 4. Sideload into Microsoft Excel Desktop (Windows)

1. Ensure both the backend (`:8000`) and HTTPS frontend (`https://localhost:3000`) are running.
2. Sideload `frontend/manifest.xml` via **Shared Folder Catalog** (`File → Options → Trust Center → Trust Center Settings → Trusted Add-in Catalogs`) or:
   ```powershell
   cd frontend
   npx --yes office-addin-debugging start manifest.xml desktop
   ```
3. Click **Open CleanSheet** on the **Home** tab.

---

## Useful Commands & Testing

| Location | Command | Purpose |
| --- | --- | --- |
| `backend/` | `python -m unittest discover -s tests -v` | Run automated backend test suite (87 tests) |
| `frontend/` | `npm run dev` | Start HTTPS dev server (`vite --mode https`) |
| `frontend/` | `npm run dev:http` | Start HTTP dev server (`vite`) |
| `frontend/` | `npm run typecheck` | Run TypeScript check (`tsc --noEmit`) |
| `frontend/` | `npm run build` | Type-check and build production bundle |
| `frontend/` | `npm run validate:manifest` | Validate development `manifest.xml` |
| `frontend/` | `npm audit --omit=dev` | Check frontend runtime dependencies |

**Testing note:** Automated coverage includes backend unit/security tests, TypeScript checks, production build, and dependency audits (run via GitHub Actions CI on `main`). Automated browser E2E tests (e.g., Playwright) are **not** included in this release; browser and Excel host flows were verified through structured manual checklists (see [docs/DEVELOPMENT_CHECKLIST.md](docs/DEVELOPMENT_CHECKLIST.md)).

---

## Current Limitations

- **Local AI mode** (Ollama / LM Studio) is *Coming Soon* and inactive in v1.0.0.
- **Render Free cold starts:** Backend may take ~30–60 seconds to wake after inactivity (handled by the in-app waking-up indicator).
- **In-memory rate limiting:** Single-instance counters reset on server restart (`10/min` AI endpoints, `20/min` file endpoints).
- **Formula output:** Exported/new cleaned worksheets receive calculated values, not copied live Excel formulas.
- **Duplicate-removal diffs:** When `remove_duplicates` changes the row count, the pipeline preview displays per-step summaries and directs users to the **After** tab instead of cell-level diffs.
- **Session-only history:** Cleaning History clears on dataset switch or page reload.

---

## Contact

- **Operator:** Mohit Suwalka (Individual, India)
- **Support & privacy:** rohitsuwalka616@gmail.com
- **Security note:** Never email passwords, API keys, credentials, or sensitive spreadsheets.
