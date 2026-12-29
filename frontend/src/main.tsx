import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';

function renderApp() {
  const container = document.getElementById('root');
  if (!container) {
    throw new Error('Root element #root was not found.');
  }

  createRoot(container).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>
  );
}

// Wait for Office.js initialization when loaded inside Microsoft Excel.
// When opened directly in a regular browser during development, render immediately.
if (typeof window !== 'undefined' && typeof Office !== 'undefined' && Office.onReady) {
  Office.onReady(() => {
    renderApp();
  });
} else {
  renderApp();
}
