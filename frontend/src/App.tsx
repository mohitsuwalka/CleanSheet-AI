import { useCallback, useEffect, useRef, useState } from 'react';
import { Analytics, type BeforeSendEvent } from '@vercel/analytics/react';
import { AlertCircle, Loader2, RefreshCw } from 'lucide-react';
import { AIDataAssistantCard } from './components/AIDataAssistantCard';
import { AIProviderCard } from './components/AIProviderCard';
import { FileUploadCard } from './components/FileUploadCard';
import { Header } from './components/Header';
import { HostStatusBanner } from './components/HostStatusBanner';
import { LocalAICard } from './components/LocalAICard';
import { ManualCleaningCard } from './components/ManualCleaningCard';
import { ModeSwitcher } from './components/ModeSwitcher';
import { QualityReportCard } from './components/QualityReportCard';
import { SelectedRangeCard } from './components/SelectedRangeCard';
import { getHealthStatus } from './services/apiClient';
import { getExcelHostInfo } from './services/excelService';
import type {
  AppMode,
  ByokCredentials,
  HealthResponse,
  ParsedWorkbookResponse,
} from './types/api';
import type { ExcelRangeData } from './types/excel';

const COLD_START_NOTICE_MS = 4000;

function sanitizeAnalyticsEvent(event: BeforeSendEvent): BeforeSendEvent {
  try {
    const parsed = new URL(event.url);
    parsed.search = '';
    parsed.hash = '';
    return { ...event, url: parsed.toString() };
  } catch {
    return { ...event, url: event.url.split('#')[0].split('?')[0] };
  }
}

export default function App() {
  const hostInfo = getExcelHostInfo();
  const isExcel = hostInfo.environment === 'excel';

  const [mode, setMode] = useState<AppMode>('basic');
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isWaking, setIsWaking] = useState<boolean>(false);
  const [rangeData, setRangeData] = useState<ExcelRangeData | null>(null);
  const [datasetKey, setDatasetKey] = useState<number>(0);
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [uploadedWorkbook, setUploadedWorkbook] = useState<ParsedWorkbookResponse | null>(null);
  const [selectedSheetName, setSelectedSheetName] = useState<string>('');
  const [isSampleData, setIsSampleData] = useState<boolean>(false);

  const handleRangeLoaded = useCallback((data: ExcelRangeData | null) => {
    setRangeData(data);
    setDatasetKey((prev) => prev + 1);
  }, []);

  const handleWorkbookChanged = useCallback(
    (
      nextWorkbook: ParsedWorkbookResponse | null,
      nextSheetName: string,
      nextIsSample: boolean,
      nextFile: File | null,
      nextRange: ExcelRangeData | null
    ) => {
      setUploadedWorkbook(nextWorkbook);
      setSelectedSheetName(nextSheetName);
      setIsSampleData(nextIsSample);
      setUploadedFile(nextFile);
      setRangeData(nextRange);
      setDatasetKey((prev) => prev + 1);
    },
    []
  );

  const handleSheetSelected = useCallback(
    (nextSheetName: string, nextRange: ExcelRangeData | null) => {
      setSelectedSheetName(nextSheetName);
      setRangeData(nextRange);
      setDatasetKey((prev) => prev + 1);
    },
    []
  );

  // BYOK credentials are held strictly in React in-memory state.
  // Never persisted to localStorage, sessionStorage, cookies, IndexedDB, or backend files.
  const [byokSession, setByokSession] = useState<ByokCredentials | null>(null);

  const wakingTimerRef = useRef<number | null>(null);

  const clearWakingTimer = () => {
    if (wakingTimerRef.current !== null) {
      window.clearTimeout(wakingTimerRef.current);
      wakingTimerRef.current = null;
    }
  };

  const checkBackend = useCallback(async () => {
    clearWakingTimer();
    setIsLoading(true);
    setIsWaking(false);
    setError(null);

    wakingTimerRef.current = window.setTimeout(() => {
      setIsWaking(true);
    }, COLD_START_NOTICE_MS);

    try {
      const data = await getHealthStatus();
      setHealth(data);
    } catch (err) {
      setHealth(null);
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to reach the CleanSheet AI service right now.'
      );
    } finally {
      clearWakingTimer();
      setIsWaking(false);
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void checkBackend();
    return clearWakingTimer;
  }, [checkBackend]);

  const handleModeChange = (nextMode: AppMode) => {
    // Clear in-memory API key whenever leaving Connect Your AI mode.
    if (mode === 'byok' && nextMode !== 'byok') {
      setByokSession(null);
    }
    setMode(nextMode);
  };

  const displayVersion = health?.version ?? '1.0.0';

  return (
    <div className="flex min-h-full flex-col bg-surface-muted text-navy">
      <Header
        backendConnected={Boolean(health && !error)}
        isChecking={isLoading}
        isWaking={isWaking}
        wide={!isExcel}
        onRetry={() => void checkBackend()}
      />

      <main
        className={`mx-auto flex w-full flex-1 flex-col gap-4 p-4 ${
          isExcel ? 'max-w-md' : 'max-w-6xl px-4 py-6 sm:px-6'
        }`}
      >
        {/* Top intro & mode switcher */}
        <div
          className={
            isExcel
              ? 'flex flex-col gap-3'
              : 'flex flex-col gap-4 md:flex-row md:items-end md:justify-between'
          }
        >
          {!isExcel && (
            <div className="max-w-xl">
              <h2 className="text-lg font-semibold tracking-tight text-navy sm:text-xl">
                Spreadsheet Cleaning Workspace
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-navy-muted sm:text-sm">
                Upload an Excel or CSV file, inspect data quality, preview every change, and
                download a clean workbook — your original file is never overwritten.
              </p>
            </div>
          )}

          <div className={isExcel ? 'w-full' : 'w-full md:w-auto md:min-w-[360px]'}>
            <ModeSwitcher
              activeMode={mode}
              onChangeMode={handleModeChange}
              byokConnected={Boolean(byokSession)}
            />
          </div>
        </div>

        {/* Compact workflow, trust statements, and Excel Add-in link (standalone browser only) */}
        {!isExcel && (
          <section
            aria-label="How CleanSheet AI works"
            className="flex flex-col gap-2 rounded-lg border border-surface-border bg-surface px-3.5 py-2.5 text-[11px] sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
          >
            <ol className="flex flex-wrap items-center gap-x-3 gap-y-1 font-medium text-navy">
              <li className="inline-flex items-center gap-1.5">
                <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-brand-soft text-[10px] font-semibold text-brand">
                  1
                </span>
                Upload or Try Sample
              </li>
              <li className="inline-flex items-center gap-1.5">
                <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-brand-soft text-[10px] font-semibold text-brand">
                  2
                </span>
                Analyze &amp; Queue Steps
              </li>
              <li className="inline-flex items-center gap-1.5">
                <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-brand-soft text-[10px] font-semibold text-brand">
                  3
                </span>
                Review &amp; Download .xlsx
              </li>
            </ol>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-navy-subtle">
              <span>No sign-up required</span>
              <span aria-hidden="true">&middot;</span>
              <span>No AI key needed for Basic Cleaning</span>
              <span aria-hidden="true">&middot;</span>
              <span>Originals never overwritten</span>
              <span aria-hidden="true" className="hidden sm:inline">&middot;</span>
              <a
                href="/docs"
                className="font-medium text-brand hover:underline"
              >
                Using Excel? View Add-in setup guide
              </a>
            </div>
          </section>
        )}

        {/* Friendly cold-start & offline banners (shown only when needed) */}
        {isWaking && isLoading && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900"
          >
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-600" aria-hidden="true" />
            <span>
              Waking up CleanSheet AI... This can take a little longer after inactivity.
            </span>
          </div>
        )}

        {error && !isLoading && (
          <div
            role="alert"
            aria-live="polite"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-900"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
              <div>
                <p className="font-medium">Unable to connect to the CleanSheet AI service</p>
                <p className="mt-0.5 text-[11px] text-red-800">{error}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void checkBackend()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-red-200 bg-surface px-2.5 py-1 text-[11px] font-medium text-red-800 hover:bg-red-100"
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              Retry
            </button>
          </div>
        )}

        {/* Excel Add-in compact mode: exact original vertical task-pane layout */}
        {isExcel && (
          <>
            <HostStatusBanner hostInfo={hostInfo} />

            {mode === 'basic' && (
              <>
                <SelectedRangeCard hostInfo={hostInfo} onRangeLoaded={handleRangeLoaded} />
                <QualityReportCard rangeData={rangeData} datasetKey={datasetKey} isExcel={isExcel} />
                <ManualCleaningCard
                  hostInfo={hostInfo}
                  rangeData={rangeData}
                  datasetKey={datasetKey}
                />
              </>
            )}

            {mode === 'byok' && (
              <>
                <AIProviderCard
                  connectedSession={byokSession}
                  onConnect={setByokSession}
                  onDisconnect={() => setByokSession(null)}
                />
                <SelectedRangeCard hostInfo={hostInfo} onRangeLoaded={handleRangeLoaded} />
                <AIDataAssistantCard
                  hostInfo={hostInfo}
                  rangeData={rangeData}
                  byokSession={byokSession}
                />
              </>
            )}

            {mode === 'local' && <LocalAICard />}
          </>
        )}

        {/* Standalone browser mode: spacious responsive two-column SaaS workspace */}
        {!isExcel && mode === 'basic' && (
          <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
            <div className="flex flex-col gap-4 lg:col-span-5">
              <FileUploadCard
                workbook={uploadedWorkbook}
                selectedSheetName={selectedSheetName}
                isSampleData={isSampleData}
                onWorkbookChanged={handleWorkbookChanged}
                onSheetSelected={handleSheetSelected}
              />
              <ManualCleaningCard
                hostInfo={hostInfo}
                rangeData={rangeData}
                sourceFile={uploadedFile}
                datasetKey={datasetKey}
              />
            </div>
            <div className="flex flex-col gap-4 lg:col-span-7">
              <QualityReportCard rangeData={rangeData} datasetKey={datasetKey} isExcel={isExcel} />
            </div>
          </div>
        )}

        {!isExcel && mode === 'byok' && (
          <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
            <div className="flex flex-col gap-4 lg:col-span-5">
              <AIProviderCard
                connectedSession={byokSession}
                onConnect={setByokSession}
                onDisconnect={() => setByokSession(null)}
              />
              <FileUploadCard
                workbook={uploadedWorkbook}
                selectedSheetName={selectedSheetName}
                isSampleData={isSampleData}
                onWorkbookChanged={handleWorkbookChanged}
                onSheetSelected={handleSheetSelected}
              />
            </div>
            <div className="flex flex-col gap-4 lg:col-span-7">
              <AIDataAssistantCard
                hostInfo={hostInfo}
                rangeData={rangeData}
                byokSession={byokSession}
                sourceFile={uploadedFile}
              />
            </div>
          </div>
        )}

        {!isExcel && mode === 'local' && (
          <div className="mx-auto w-full max-w-xl">
            <LocalAICard />
          </div>
        )}
      </main>

      <footer className="border-t border-surface-border bg-surface px-4 py-3 text-center text-[11px] text-navy-subtle">
        <div
          className={`flex flex-wrap items-center justify-center gap-x-3 gap-y-1 ${
            isExcel ? '' : 'mx-auto max-w-6xl sm:justify-between'
          }`}
        >
          <span>CleanSheet AI &middot; v{displayVersion}</span>
          <nav aria-label="Support and legal links" className="inline-flex items-center gap-3">
            <a
              href="/docs"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-brand hover:underline"
            >
              Docs
            </a>
            <a
              href="/support"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-brand hover:underline"
            >
              Support &amp; Feedback
            </a>
            <a
              href="/privacy"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-brand hover:underline"
            >
              Privacy
            </a>
            <a
              href="/terms"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-brand hover:underline"
            >
              Terms
            </a>
          </nav>
        </div>
      </footer>
      {!isExcel && <Analytics beforeSend={sanitizeAnalyticsEvent} />}
    </div>
  );
}
