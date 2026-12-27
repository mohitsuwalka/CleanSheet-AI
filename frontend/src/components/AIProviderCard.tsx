import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Info,
  KeyRound,
  Loader2,
  LogOut,
  ShieldAlert,
} from 'lucide-react';
import { getAIProviders, testAIConnection } from '../services/apiClient';
import type {
  ByokCredentials,
  ProviderCatalogItem,
  ProviderId,
} from '../types/api';

interface AIProviderCardProps {
  connectedSession: ByokCredentials | null;
  onConnect: (credentials: ByokCredentials) => void;
  onDisconnect: () => void;
}

const CUSTOM_MODEL_OPTION = '__custom__';

export function AIProviderCard({
  connectedSession,
  onConnect,
  onDisconnect,
}: AIProviderCardProps) {
  const [providers, setProviders] = useState<ProviderCatalogItem[]>([]);
  const [isLoadingCatalog, setIsLoadingCatalog] = useState<boolean>(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [selectedProviderId, setSelectedProviderId] = useState<ProviderId>('openai');
  const [selectedModel, setSelectedModel] = useState<string>('gpt-4o-mini');
  const [customModel, setCustomModel] = useState<string>('');
  const [apiKeyInput, setApiKeyInput] = useState<string>('');

  const [isTesting, setIsTesting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function loadCatalog() {
      setIsLoadingCatalog(true);
      setCatalogError(null);
      try {
        const res = await getAIProviders();
        if (cancelled) return;
        const cloudProviders = res.providers.filter((p) => p.id !== 'local');
        setProviders(cloudProviders);
        if (cloudProviders.length > 0) {
          const initial = cloudProviders[0];
          setSelectedProviderId(initial.id);
          setSelectedModel(initial.default_model);
        }
      } catch (err) {
        if (cancelled) return;
        setCatalogError(
          err instanceof Error
            ? err.message
            : 'Unable to load supported AI providers from backend.'
        );
      } finally {
        if (!cancelled) {
          setIsLoadingCatalog(false);
        }
      }
    }

    void loadCatalog();
    return () => {
      cancelled = true;
    };
  }, []);

  const activeProvider =
    providers.find((p) => p.id === selectedProviderId) ?? null;

  const resolvedModel =
    selectedModel === CUSTOM_MODEL_OPTION
      ? customModel.trim()
      : selectedModel.trim() || activeProvider?.default_model || '';

  const handleProviderChange = (nextId: ProviderId) => {
    setSelectedProviderId(nextId);
    const meta = providers.find((p) => p.id === nextId);
    setSelectedModel(meta?.default_model ?? '');
    setCustomModel('');
    setApiKeyInput('');
    setError(null);
    setStatusMessage(null);
  };

  const handleTestAndConnect = async () => {
    const trimmedKey = apiKeyInput.trim();
    if (!trimmedKey) {
      setError('Enter your API key to test and connect.');
      return;
    }
    if (!resolvedModel) {
      setError('Select or enter a valid model name.');
      return;
    }

    setIsTesting(true);
    setError(null);
    setStatusMessage(null);

    const candidate: ByokCredentials = {
      provider: selectedProviderId,
      model: resolvedModel,
      apiKey: trimmedKey,
    };

    try {
      const result = await testAIConnection(candidate);
      onConnect(candidate);
      // Clear the visible input field immediately so the key is never displayed after connection
      setApiKeyInput('');
      setStatusMessage(result.message);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Connection test failed. Please verify your provider, model, and API key.'
      );
    } finally {
      setIsTesting(false);
    }
  };

  const handleDisconnect = () => {
    setApiKeyInput('');
    setError(null);
    setStatusMessage(null);
    onDisconnect();
  };

  return (
    <section
      aria-label="AI Provider Connection"
      className="rounded-lg border border-surface-border bg-surface p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <KeyRound className="h-4 w-4 shrink-0 text-navy-muted" aria-hidden="true" />
          <h2 className="truncate text-xs font-semibold uppercase tracking-wide text-navy-muted">
            Connect Your AI
          </h2>
        </div>
        <span
          className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
            connectedSession
              ? 'border-brand-border bg-brand-soft text-brand'
              : 'border-surface-border bg-surface-subtle text-navy-subtle'
          }`}
        >
          {connectedSession ? 'Connected' : 'Not Connected'}
        </span>
      </div>

      {/* Subscription / billing clarification */}
      <div className="mt-2.5 flex items-start gap-2 rounded-md border border-surface-border bg-surface-muted p-2.5 text-[11px] text-navy-muted">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-navy-subtle" aria-hidden="true" />
        <p>
          You pay your own AI provider directly. Consumer subscriptions (
          <strong>ChatGPT Plus</strong>, <strong>Gemini Advanced</strong>, and{' '}
          <strong>Claude Pro</strong>) do not automatically include API access.
        </p>
      </div>

      {isLoadingCatalog ? (
        <div className="mt-3 flex items-center gap-2 text-xs text-navy-muted">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          <span>Loading supported providers...</span>
        </div>
      ) : catalogError ? (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-2.5 text-[11px] text-red-900"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" aria-hidden="true" />
          <p>{catalogError}</p>
        </div>
      ) : connectedSession ? (
        <div className="mt-3 space-y-2.5">
          <div className="rounded-md border border-brand-border bg-brand-soft p-2.5 text-xs text-brand">
            <div className="flex items-center gap-1.5 font-semibold">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Connected to{' '}
                {providers.find((p) => p.id === connectedSession.provider)?.name ??
                  connectedSession.provider}
              </span>
            </div>
            <p className="mt-1 text-[11px]">
              Model: <span className="font-mono">{connectedSession.model}</span> &middot; API key
              held in memory only (hidden for security).
            </p>
            {statusMessage && (
              <p className="mt-1 text-[10px] opacity-90">{statusMessage}</p>
            )}
          </div>

          <button
            type="button"
            onClick={handleDisconnect}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-surface-border bg-surface px-3 py-1.5 text-xs font-medium text-navy transition-colors hover:bg-surface-subtle"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            Disconnect &amp; Clear Key
          </button>
        </div>
      ) : (
        <div className="mt-3 space-y-2.5">
          {/* Provider selector */}
          <div>
            <label htmlFor="byok-provider" className="block text-[11px] font-semibold text-navy">
              Provider
            </label>
            <select
              id="byok-provider"
              value={selectedProviderId}
              onChange={(e) => handleProviderChange(e.target.value as ProviderId)}
              className="mt-1 w-full rounded-md border border-surface-border bg-surface px-2.5 py-1.5 text-xs text-navy focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
            >
              {providers.map((provider) => (
                <option key={provider.id} value={provider.id}>
                  {provider.name}
                </option>
              ))}
            </select>
            {activeProvider && (
              <p className="mt-1 text-[10px] text-navy-subtle">{activeProvider.billing_note}</p>
            )}
          </div>

          {/* Model selector */}
          <div>
            <label htmlFor="byok-model" className="block text-[11px] font-semibold text-navy">
              Model
            </label>
            <select
              id="byok-model"
              value={selectedModel}
              onChange={(e) => setSelectedModel(e.target.value)}
              className="mt-1 w-full rounded-md border border-surface-border bg-surface px-2.5 py-1.5 text-xs text-navy focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
            >
              {(activeProvider?.suggested_models ?? []).map((model) => (
                <option key={model} value={model}>
                  {model}
                </option>
              ))}
              <option value={CUSTOM_MODEL_OPTION}>Custom model ID...</option>
            </select>

            {selectedModel === CUSTOM_MODEL_OPTION && (
              <input
                type="text"
                value={customModel}
                onChange={(e) => setCustomModel(e.target.value)}
                placeholder="Enter exact provider model ID"
                className="mt-1.5 w-full rounded-md border border-surface-border bg-surface px-2.5 py-1.5 font-mono text-xs text-navy focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
              />
            )}
          </div>

          {/* API Key input (password-masked, never persisted) */}
          <div>
            <label htmlFor="byok-api-key" className="block text-[11px] font-semibold text-navy">
              API Key
            </label>
            <input
              id="byok-api-key"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder={`Paste your ${activeProvider?.name ?? 'provider'} API key`}
              className="mt-1 w-full rounded-md border border-surface-border bg-surface px-2.5 py-1.5 text-xs text-navy focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
            />
          </div>

          <div className="flex items-start gap-2 rounded-md border border-surface-border bg-surface-muted p-2 text-[10px] text-navy-subtle">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-navy-muted" aria-hidden="true" />
            <p>
              Stored in React memory only for this session. Never saved to localStorage,
              sessionStorage, cookies, IndexedDB, or backend files. Cleared when you disconnect or
              leave Connect Your AI mode.
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-2.5 text-[11px] text-red-900"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" aria-hidden="true" />
              <p>{error}</p>
            </div>
          )}

          <button
            type="button"
            onClick={() => void handleTestAndConnect()}
            disabled={isTesting || !apiKeyInput.trim() || !resolvedModel}
            className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-brand px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
          >
            {isTesting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Testing Connection...
              </>
            ) : (
              <>
                <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                Test Connection
              </>
            )}
          </button>
        </div>
      )}
    </section>
  );
}
