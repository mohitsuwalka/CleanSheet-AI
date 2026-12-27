# CleanSheet AI — System Architecture

This document defines the architecture, data flow, and communication boundaries between the Microsoft Excel Add-in, the React task pane frontend, and the reusable FastAPI backend.

---

## 1. High-Level Architecture

```mermaid
flowchart LR
    Excel["Microsoft Excel\n(Workbook / Worksheets)"] <-->|Office.js\nExcel.run| Frontend["Task Pane Frontend\n(React + TypeScript + Tailwind)"]
    WebFuture["Future Web App\n(File Upload UI)"] -.->|HTTP JSON\n/ Multipart| API
    Frontend <-->|HTTPS JSON\n/api/v1/*| API["FastAPI Backend\n(Python 3.11-3.13)"]
    API --> Engine["Declarative Cleaning Engine\n(Pandas + OpenPyXL)"]
    API --> Planner["Structured AI Planner\n(JSON Schema Validation)"]
    Planner -.->|Backend-only\nAPI Key| LLM["External LLM API"]
```

---

## 2. Layer Responsibilities

### A. Excel Add-in Layer (`frontend/manifest.xml` + `Office.js`)
- Registers the **CleanSheet AI** task pane button on Excel's **Home** ribbon tab.
- Loads the React application inside an embedded WebView (`SourceLocation: https://localhost:3000/index.html`).
- Grants `ReadWriteDocument` permission so later milestones can read selected ranges and apply user-approved changes.
- **Boundary:** Never calls the LLM directly and never holds API keys.

### B. Frontend Layer (`frontend/src/`)
- **`main.tsx`**: Waits for `Office.onReady()` when inside Excel; falls back cleanly to standalone browser rendering during UI/API development.
- **`services/excelService.ts`**: Isolates all `Office.js` interactions from React components. UI components never call `Excel.run()` directly, making the UI easy to adapt for a future web version.
- **`services/apiClient.ts`**: Typed `fetch` wrapper targeting `/api/v1/*` (proxied through Vite during local dev or pointed to `VITE_API_BASE_URL` in deployed environments).
- **`components/`**: Minimal, spreadsheet-oriented light-theme SaaS components (white/light-grey surfaces, dark navy typography, green primary accent).

### C. Backend Layer (`backend/app/`)
- **`api/v1/`**: Versioned REST endpoints. Currently exposes `GET /api/v1/health`.
- **`core/`**: Centralized `pydantic-settings` configuration (`config.py`) and structured error handlers (`exceptions.py`).
- **`schemas/`**: Host-agnostic Pydantic models (e.g., `TabularDataset`) that accept tabular data from Excel, CSV, or XLSX uploads identically.
- **`services/cleaning_engine/`**: Pure Pandas/OpenPyXL transformation engine designed to execute only **whitelisted declarative operations** (`CleaningOperation`).
- **`services/ai/`**: Structured JSON planner (`CleaningPlan`) translating natural-language prompts into validated `CleaningOperation` lists.

---

## 3. Communication Flow (Excel ↔ Frontend ↔ Backend)

1. **Initialization**
   - Excel opens `index.html` over HTTPS using `manifest.xml`.
   - `Office.onReady()` resolves and `getExcelHostInfo()` identifies `Excel` vs `Browser`.
   - The frontend calls `GET /api/v1/health` to verify backend reachability and whether AI credentials are configured (never returning the key itself).

2. **Planned Cleaning Workflow (Next Milestones)**
   - **Read:** User selects a range or worksheet in Excel. `excelService` reads values via `Excel.run()` and converts them into a host-agnostic `TabularDataset`.
   - **Profile / Plan:** Frontend sends `TabularDataset` (plus optional natural-language prompt) to FastAPI (`POST /api/v1/...`).
   - **Validate:** If AI is used, the backend LLM adapter requests structured JSON matching `CleaningPlan`, validates every operation against the `CleaningOperation` allowlist, and rejects unknown operations.
   - **Preview:** Backend runs operations on an **in-memory copy** of the DataFrame and returns a before/after diff, summary statistics, and updated quality score.
   - **Approve & Apply:** User reviews and explicitly approves. Only then does `excelService` write the approved values back to Excel, capturing a snapshot first for undo/recovery.

---

## 4. Security Boundaries

| Risk | Mitigation |
| --- | --- |
| Arbitrary code execution from AI | LLM never outputs executable Python/JS/formulas; output must validate against `AllowedOperationType` literal union. |
| Exposed LLM API keys | Keys exist only in `backend/.env` and are read via `Settings.llm_api_key`. |
| Unintended worksheet overwrite | Backend operates on DataFrame copies; frontend will require explicit confirmation + undo snapshot before calling write APIs. |
| Cross-origin blocking | FastAPI configures `CORSMiddleware` from `CORS_ORIGINS` (including `https://localhost:3000`). |

---

## 5. Future Web App Reuse Strategy

Because `TabularDataset`, `cleaning_engine`, and `ai/planner` have **zero dependency on Office.js**:
- A future web app only needs a new file-upload/download adapter (using OpenPyXL on the backend for `.xlsx` I/O) and a browser-based grid UI.
- All profiling, validation, AI planning, and cleaning operations are reused directly.
