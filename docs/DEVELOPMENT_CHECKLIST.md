# CleanSheet AI — Development Checklist

Track progress milestone by milestone. Mark items complete only after they are built **and** verified in the target environment.

---

## Phase 1: Project Foundation (Current)
- [x] Inspect empty workspace and available runtimes (Node.js, npm, `uv`, Python 3.13)
- [x] Design decoupled architecture (Excel Add-in + React Frontend + Reusable FastAPI Backend)
- [x] Create root, frontend, and backend `.gitignore` files
- [x] Scaffold React + TypeScript + Tailwind CSS + Vite + Office.js frontend
- [x] Configure Excel Add-in manifest (`frontend/manifest.xml`) and ribbon icons
- [x] Scaffold FastAPI backend with Pydantic settings, CORS, and `/api/v1/health`
- [x] Add declarative operation contract (`CleaningOperation`) and AI planner contract (`CleaningPlan`)
- [x] Document architecture, communication flow, and setup in `README.md` and `docs/ARCHITECTURE.md`
- [x] Validate `manifest.xml` schema with `office-addin-manifest`
- [x] Confirm trusted local HTTPS dev certificates (`office-addin-dev-certs`)
- [ ] Sideload and verify task pane opens inside Microsoft Excel

## Phase 2: Excel Read Integration
- [ ] Implement `readSelectedRange()` in `frontend/src/services/excelService.ts`
- [ ] Implement `readActiveWorksheet()` and worksheet listing
- [ ] Display real worksheet metadata and range preview in task pane (no mock data)
- [ ] Handle empty selection, large ranges, and Excel API errors gracefully
- [ ] Verify end-to-end inside Microsoft Excel (Desktop and/or Web)

## Phase 3: Data Quality Analysis & Scoring
- [ ] Implement Pandas profiling service in `backend/app/services/cleaning_engine/`
- [ ] Detect duplicates (exact & column-subset)
- [ ] Detect missing/blank/whitespace-only values
- [ ] Detect invalid emails and phone numbers
- [ ] Infer column data types and flag mismatches
- [ ] Compute transparent Data Quality Score (0–100) with breakdown
- [ ] Expose `POST /api/v1/analyze` endpoint and wire UI panel

## Phase 4: Declarative Manual Cleaning Engine
- [ ] Implement whitelisted operations in `backend/app/services/cleaning_engine/`
  - [ ] `trim_whitespace`
  - [ ] `change_case`
  - [ ] `remove_duplicates`
  - [ ] `fill_missing` / `drop_empty_rows`
  - [ ] `standardize_date`
  - [ ] `convert_type`
- [ ] Return before-and-after diff preview without mutating original input
- [ ] Build manual cleaning toolbar in the task pane
- [ ] Add unit tests (`pytest`) covering every operation and edge case

## Phase 5: Safe Write-Back, Approval & Undo
- [ ] Require explicit user approval before writing to Excel
- [ ] Capture pre-change range snapshot for in-session Undo
- [ ] Add option to write cleaned data to a **new worksheet** instead of overwriting
- [ ] Verify rollback/error recovery inside Microsoft Excel

## Phase 6: Structured AI Prompt Cleaning
- [ ] Integrate LLM API adapter on backend with strict JSON schema output
- [ ] Reject any response containing non-whitelisted operations
- [ ] Return plain-language plan summary + warnings for user review
- [ ] Preview AI-proposed changes through the exact same deterministic engine
- [ ] Add prompt/security tests ensuring no arbitrary code execution path exists

## Phase 7: History, Reports & Future Web Readiness
- [ ] Record cleaning session history and applied operation log
- [ ] Export cleaning report (summary + before/after quality score)
- [ ] Add `.xlsx` upload/download endpoints using OpenPyXL for future web UI
- [ ] Prepare production deployment, auth, and HTTPS hosting configs
