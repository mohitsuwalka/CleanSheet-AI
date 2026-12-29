# CleanSheet AI — System Architecture (v1.0.0)

This document describes the **implemented and deployed v1.0.0 architecture**, API endpoints, state ownership, and security boundaries for CleanSheet AI.

---

## 1. High-Level Architecture

```mermaid
flowchart LR
    Browser["Standalone Browser\n(FileUploadCard + Sample Data)"] -->|HTTPS JSON / Multipart\n/api/v1/*| API
    Excel["Microsoft Excel\n(Desktop / Web)"] <-->|Office.js\nExcel.run| TaskPane["Task Pane Frontend\n(React + TS + Tailwind + Vite)"]
    TaskPane <-->|HTTPS JSON\n/api/v1/*| API["FastAPI Backend\n(Python 3.13 on Render)"]
    API --> Engine["Deterministic Engine\n(profiler / cleaner / pipeline)"]
    API --> FileIO["Safe XLSX / CSV I/O\n(file_io.py + OpenPyXL)"]
    API --> AI["BYOK AI Planner\n(Allowlisted JSON Only)"]
    AI -.->|Per-request\nX-AI-* Headers| LLM["OpenAI / Gemini / Anthropic"]
```

---

## 2. Frontend Layer (`frontend/src/`)

- **`App.tsx`:** Detects host environment (`isExcel = hostInfo.environment === 'excel'`).
  - *Excel mode:* Renders compact `max-w-md` vertical task pane (`SelectedRangeCard`, `QualityReportCard`, `ManualCleaningCard`, `AIProviderCard`, `AIDataAssistantCard`, `LocalAICard`).
  - *Standalone browser mode:* Renders spacious `max-w-6xl` responsive two-column workspace (`lg:grid-cols-12`) with `FileUploadCard` instead of `SelectedRangeCard`.
  - Owns shared `rangeData`, monotonic `datasetKey`, lifted standalone upload metadata (`uploadedWorkbook`, `selectedSheetName`, `isSampleData`, `uploadedFile`), Render cold-start notice timer (`4000 ms`), and memory-only `byokSession` (cleared automatically when leaving `byok` mode).
- **`services/excelService.ts`:** Isolates all `Office.js` calls (`readSelectedRange`, `createCleanedWorksheet` — always creates a **new** unique worksheet such as `Cleaned Data`, never overwrites the source sheet).
- **`services/apiClient.ts`:** Typed `fetch` client enforcing HTTPS `VITE_API_BASE_URL` in production builds and forwarding optional `AbortSignal` on analysis and preview endpoints.
- **`components/FileUploadCard.tsx`:** Standalone `.xlsx`/`.csv` drag-and-drop/picker upload (≤ 10 MB), multi-sheet selector, preview table, and **Try Sample Dataset** (`frontend/src/data/sampleDataset.ts`, 18 × 6 fictional CSV).
- **`components/QualityReportCard.tsx`:** Read-only profiler UI calling `POST /api/v1/analyze` with `AbortController`, monotonic `requestIdRef`, and synchronous `latestDatasetRef` ownership checks.
- **`components/ManualCleaningCard.tsx`:**
  - Draft operation forms for all 5 deterministic operations (`trim_whitespace`, `remove_duplicates`, `find_replace`, `change_case`, `fill_missing`).
  - **`QueueHistoryState`:** Immutable Undo/Redo snapshot stack (`ownerRange`, `ownerDatasetKey`, `history`, `index`), max **20** steps, monotonic `nextStepIdRef`. Synchronous `historyMatchesDataset` guard prevents cross-dataset pipeline POSTs before `useEffect` runs.
  - Sequential preview via `POST /api/v1/clean/pipeline/preview` (always starting from original `rangeData.values`) including atomic **Before & After Data Quality Score** (`quality_comparison`).
  - **`SessionHistoryState`:** In-memory, ownership-bound cleaning log (`ownerRange`, `ownerDatasetKey`, `entries`), max **50** entries, tracking `previewed`, `worksheet_created`, and `download_initiated` with safe operation metadata only.
  - Explicit approval + formula acknowledgement gates before `createCleanedWorksheet()` (Excel) or `exportCleanedWorkbook()` (browser).
- **`utils/qualityReportExport.ts`:** Zero-dependency local generators for print-ready **HTML** (`escapeHtml()` + `@media print`) and **CSV** (`neutralizeCsvFormula()` + RFC-4180 quoting) quality reports, plus `sanitizeReportFilename()`.
- **`components/AIProviderCard.tsx` & `AIDataAssistantCard.tsx`:** BYOK provider/model selection, password-masked in-memory key input, explicit privacy consent checkbox, accept/reject step controls, and pipeline preview.

---

## 3. Backend Layer (`backend/app/`)

### API Endpoints (`/api/v1`)
| Method | Path | Purpose | Rate Limit / Auth |
| --- | --- | --- | --- |
| `GET` | `/health` | Service status, version (`1.0.0`), environment, `ai_configured` | Public |
| `POST` | `/analyze` | Deterministic, read-only data quality profiling (`QualityReport`) | Size limits (`10k×100 / 100k`) |
| `POST` | `/clean/preview` | Single-operation non-destructive before/after preview | Size limits |
| `POST` | `/clean/pipeline/preview` | Sequential 1–20 step pipeline + atomic `quality_comparison` | Size limits |
| `GET` | `/ai/providers` | Public provider catalog & default models (no secrets) | Public |
| `GET` | `/ai/status` | Server-side fallback status (never exposes keys) | Public |
| `POST` | `/ai/test` | Minimal BYOK connection test via `X-AI-*` headers | `10 req/min/IP` |
| `POST` | `/ai/plan` | Consented natural-language → allowlisted JSON cleaning plan | `10 req/min/IP` + consent |
| `POST` | `/files/parse` | Validate & parse uploaded `.xlsx` / `.csv` (≤ 10 MB) | `20 req/min/IP` + `11 MB` body limit |
| `POST` | `/files/export` | Export cleaned data as new `.xlsx` (preserving other sheets) | `20 req/min/IP` + `22 MB` body limit |

### Core Services
- **`services/cleaning_engine/profiler.py`:** Stateless deterministic profiler (`score` 0–100, `_grade_for_score` thresholds `>=90` Excellent, `>=75` Good, `>=50` Fair, `<50` Needs Attention, 6 capped penalty categories).
- **`services/cleaning_engine/cleaner.py` & `operations.py`:** Deep-copy execution of the 5 allowlisted operations.
- **`services/cleaning_engine/pipeline.py`:** Sequential runner calling `preview_cleaning()` and `_build_quality_comparison()` (`profile_dataset()` with shared `has_header`, `formulas=None`, `max_findings=1`).
- **`services/file_io.py`:** Extension + content validation, streaming `50 MB` decompressed ZIP check, zip-slip/encryption/macro (`vbaProject.bin`) rejection, BOM/ragged CSV parsing, and Excel formula-injection neutralization (`cell.data_type = "s"`, `number_format = "@"`).
- **`services/ai/providers/`:** Modular `httpx` adapters for `openai`, `gemini` (`x-goog-api-key` header, default `gemini-3.5-flash-lite`), `anthropic`, and `local` (foundation), with error redaction and `repr` key masking.

---

## 4. Security & Reliability Controls

| Control | Implementation |
| --- | --- |
| **No arbitrary AI code** | Output validated strictly against the 5-operation Pydantic allowlist. |
| **BYOK session-only keys** | Held only in React memory; sent via `X-AI-Provider`, `X-AI-Model`, `X-AI-API-Key` headers; `ALLOW_SERVER_AI_FALLBACK=false`. |
| **Upload DoS / ZIP protection** | Pure ASGI `FileUploadBodyLimitMiddleware` (`11 MB` parse / `22 MB` export), `10 MB` file cap, `50 MB` decompressed cap, macro & encrypted archive rejection. |
| **Transient disk note** | Starlette `UploadFile` (`SpooledTemporaryFile`) may transiently spool multipart uploads > 1 MB to OS temp storage until closed in `finally`. |
| **Formula & XSS protection** | Exported `.xlsx` forces literal strings for `=`, `+`, `-`, `@`; CSV reports neutralize leading `=`, `+`, `-`, `@`, `\t`, `\r` (including after leading whitespace/control chars); HTML reports escape all dynamic values via `escapeHtml()`. |
| **Rate limiting** | In-memory per-IP counters (`10/min` AI, `20/min` files); ignores spoofed `X-Forwarded-For` unless trusted proxy explicitly enabled. |
| **Production hardening** | `APP_ENV=production`, `DEBUG=false`, `/docs` returns `404`, strict CORS (`https://clean-sheet-ai-mu.vercel.app`), HSTS, `X-Content-Type-Options: nosniff`, generic `500 INTERNAL_ERROR` handler. |
| **Excel iframe embedding** | Vercel CSP `frame-ancestors` permits Microsoft Office origins; `X-Frame-Options` intentionally omitted. |

---

## 5. Deployment Architecture

- **Frontend:** Vercel (`https://clean-sheet-ai-mu.vercel.app/`), static Vite build (`dist/`), rewrites for `/docs`, `/support`, `/privacy`, `/terms`.
- **Backend:** Render Free (`https://cleansheet-ai-vl02.onrender.com`), Python `3.13.18`, `uvicorn app.main:app --host 0.0.0.0 --port $PORT`, health check `/api/v1/health`.
- **Production Manifest:** `frontend/manifest.prod.xml` (no `localhost` or placeholder URLs).
