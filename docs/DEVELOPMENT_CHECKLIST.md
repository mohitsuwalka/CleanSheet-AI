# CleanSheet AI — Development Checklist

Status as of **v1.0.0** (deployed on Vercel & Render).

---

## A. Completed and Deployed — v1.0.0

### Core Platform & Excel Integration
- [x] Decoupled React + TypeScript + Tailwind CSS frontend & reusable FastAPI backend
- [x] Trusted local HTTPS development environment & validated `manifest.xml` / `manifest.prod.xml`
- [x] Office.js `Read Selected Range` (read-only values, text, formulas, number formats)
- [x] Non-destructive `Create Cleaned Worksheet` (`Cleaned Data` or unique numbered sheet)
- [x] Responsive dual-mode layout (compact `max-w-md` Excel task pane vs. `max-w-6xl` two-column browser workspace)
- [x] Branded PNG add-in icons (`16`, `32`, `64`, `80` px)
- [x] Render cold-start detection (`Waking up CleanSheet AI...`) and header retry pill

### Data Profiling & Cleaning Engine
- [x] Deterministic Data Quality Profiler (`POST /api/v1/analyze`) with score (`0–100`), grades, penalty breakdown, and findings table
- [x] Five deterministic manual operations: `trim_whitespace`, `remove_duplicates`, `find_replace`, `change_case`, `fill_missing`
- [x] Multi-step sequential pipeline (`POST /api/v1/clean/pipeline/preview`)
- [x] Applied Steps Queue (`MAX_QUEUED_STEPS = 20`) with Undo, Redo, Remove, Clear All, and draft-vs-queued separation
- [x] Before & After Data Quality Score (`quality_comparison`) with 7-category delta breakdown and rate-based note
- [x] Explicit user approval and formula-to-values acknowledgement safeguards

### Standalone Browser Mode & Reports
- [x] Secure `.xlsx` and `.csv` upload & export (`/api/v1/files/parse`, `/api/v1/files/export`)
- [x] One-click **Try Sample Dataset** (`Sample Customers`, 18 × 6 fictional CSV)
- [x] Ownership-bound, session-only **Cleaning History** (`MAX_SESSION_HISTORY_ENTRIES = 50`)
- [x] Local downloadable **Quality Reports** (print-ready `.html` & formula-injection-safe `.csv`, metadata only)

### AI Planning (BYOK)
- [x] Modular provider adapters: OpenAI, Google Gemini (`gemini-3.5-flash-lite` default), Anthropic Claude, and Local AI foundation
- [x] Secure per-request BYOK headers (`X-AI-*`) with React in-memory-only key lifecycle
- [x] Explicit privacy consent with 5-row / 40-char sample cap
- [x] Strict 5-operation allowlist validation (no arbitrary code execution)

### Security, Hardening & Public Pages
- [x] Request size limits (`10,000` rows, `100` cols, `100,000` cells) and catch-all `500 INTERNAL_ERROR`
- [x] Pure ASGI `FileUploadBodyLimitMiddleware` (`11 MB` parse / `22 MB` export), `50 MB` decompressed ZIP cap, macro/encryption/zip-slip rejection, Excel formula-injection neutralization
- [x] In-memory per-IP rate limiting (`10/min` AI, `20/min` files) with safe proxy-header handling
- [x] Production config (`DEBUG=false`, `/docs` disabled, strict CORS, HSTS, `nosniff`, Office `frame-ancestors` CSP)
- [x] Public pages live at `/docs`, `/support`, `/privacy`, `/terms`

---

## B. Verification and Release History — Phases 1–13

- [x] Phases 1–8: Foundation, Excel range reader, profiler, manual cleaning, AI planner, BYOK adapters/UI, security hardening, production deploy, legal/docs pages
- [x] Phase 9: Secure standalone `.xlsx`/`.csv` upload & export mode + security re-review (`a4f1e12`)
- [x] Phase 10: Responsive SaaS workspace (`fa5b755`), Try Sample Dataset & async request safety (`15d433f`), Applied Steps Queue + Undo/Redo (`f48a84a`) — **30/30** user-confirmed manual tests passed *(13 original + 17 recovered in Phase 13 Step 2)*
- [x] Phase 11: Before & After Data Quality Score (`0b9b86c`) — **18/18** user-confirmed manual tests passed
- [x] Phase 12: Session Cleaning History & downloadable HTML/CSV reports (`9d6f177`) — **25/25** user-confirmed manual tests passed
- [x] Phase 13: Product-wide QA recovery, cross-platform audit, final security/dependency audit (`0` npm/pip vulnerabilities), public documentation polish (`8fe4977`), launch readiness review
- [x] Automated baseline: **87/87** backend `unittest` tests passing, frontend `typecheck` & `build` passing

---

## C. Future / Planned — v1.1+

- [ ] Local AI runtime integration (Ollama / LM Studio)
- [ ] Additional deterministic operations: `standardize_date`, `convert_type`, phone number validation
- [ ] Automated frontend end-to-end tests (e.g., Playwright)
- [ ] Distributed rate limiting (e.g., Redis) if scaling beyond a single backend instance
- [ ] Always-on backend hosting tier to eliminate Render Free cold starts
- [ ] Optional license selection & GitHub release tagging (`v1.0.0`)
- [ ] Optional human legal review prior to commercial/enterprise launch
