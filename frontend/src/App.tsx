import { useCallback, useEffect, useState } from 'react';
import { AIDataAssistantCard } from './components/AIDataAssistantCard';
import { AIProviderCard } from './components/AIProviderCard';
import { FeatureRoadmap } from './components/FeatureRoadmap';
import { FileUploadCard } from './components/FileUploadCard';
import { Header } from './components/Header';
import { HealthStatusCard } from './components/HealthStatusCard';
import { HostStatusBanner } from './components/HostStatusBanner';
import { LocalAICard } from './components/LocalAICard';
import { ManualCleaningCard } from './components/ManualCleaningCard';
import { ModeSwitcher } from './components/ModeSwitcher';
import { QualityReportCard } from './components/QualityReportCard';
import { SelectedRangeCard } from './components/SelectedRangeCard';
import { getHealthStatus } from './services/apiClient';
import { getExcelHostInfo } from './services/excelService';
import type { AppMode, ByokCredentials, HealthResponse } from './types/api';
import type { ExcelRangeData } from './types/excel';

export default function App() {
  const hostInfo = getExcelHostInfo();
  const [mode, setMode] = useState<AppMode>('basic');
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [rangeData, setRangeData] = useState<ExcelRangeData | null>(null);
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const isExcel = hostInfo.environment === 'excel';

  // BYOK credentials are held strictly in React in-memory state.
  // Never persisted to localStorage, sessionStorage, cookies, IndexedDB, or backend files.
  const [byokSession, setByokSession] = useState<ByokCredentials | null>(null);

  const checkBackend = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await getHealthStatus();
      setHealth(data);
    } catch (err) {
      setHealth(null);
      setError(err instanceof Error ? err.message : 'Unable to reach backend API.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void checkBackend();
  }, [checkBackend]);

  const handleModeChange = (nextMode: AppMode) => {
    // Clear in-memory API key whenever leaving Connect Your AI mode.
    if (mode === 'byok' && nextMode !== 'byok') {
      setByokSession(null);
    }
    setMode(nextMode);
  };

  return (
    <div className="flex min-h-full flex-col bg-surface-muted text-navy">
      <Header backendConnected={Boolean(health && !error)} isChecking={isLoading} />

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-3 p-4">
        <ModeSwitcher
          activeMode={mode}
          onChangeMode={handleModeChange}
          byokConnected={Boolean(byokSession)}
        />

        <HostStatusBanner hostInfo={hostInfo} />

        {mode === 'basic' && (
          <>
            {isExcel ? (
              <SelectedRangeCard hostInfo={hostInfo} onRangeLoaded={setRangeData} />
            ) : (
              <FileUploadCard
                onRangeLoaded={setRangeData}
                onSourceFileChanged={setUploadedFile}
              />
            )}
            <QualityReportCard rangeData={rangeData} />
            <ManualCleaningCard
              hostInfo={hostInfo}
              rangeData={rangeData}
              sourceFile={uploadedFile}
            />
            <HealthStatusCard
              health={health}
              error={error}
              isLoading={isLoading}
              onRefresh={() => void checkBackend()}
            />
            <FeatureRoadmap />
          </>
        )}

        {mode === 'byok' && (
          <>
            <AIProviderCard
              connectedSession={byokSession}
              onConnect={setByokSession}
              onDisconnect={() => setByokSession(null)}
            />
            {isExcel ? (
              <SelectedRangeCard hostInfo={hostInfo} onRangeLoaded={setRangeData} />
            ) : (
              <FileUploadCard
                onRangeLoaded={setRangeData}
                onSourceFileChanged={setUploadedFile}
              />
            )}
            <AIDataAssistantCard
              hostInfo={hostInfo}
              rangeData={rangeData}
              byokSession={byokSession}
              sourceFile={uploadedFile}
            />
          </>
        )}

        {mode === 'local' && <LocalAICard />}
      </main>

      <footer className="border-t border-surface-border bg-surface px-4 py-2.5 text-center text-[11px] text-navy-subtle">
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
          <span>CleanSheet AI &middot; v1.0.0</span>
          <nav aria-label="Support and legal links" className="inline-flex items-center gap-2.5">
            <a
              href="/support"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-brand hover:underline"
            >
              Support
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
    </div>
  );
}
