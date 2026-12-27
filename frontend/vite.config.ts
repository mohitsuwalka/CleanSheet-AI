import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ServerOptions } from 'node:https';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

function loadOfficeDevCerts(): ServerOptions {
  const certDir = path.join(os.homedir(), '.office-addin-dev-certs');
  const keyPath = path.join(certDir, 'localhost.key');
  const certPath = path.join(certDir, 'localhost.crt');
  const caPath = path.join(certDir, 'ca.crt');

  if (!fs.existsSync(keyPath) || !fs.existsSync(certPath)) {
    throw new Error(
      `Office Add-in dev certificates not found in ${certDir}. Run "npm run certs:install" first.`
    );
  }

  return {
    key: fs.readFileSync(keyPath),
    cert: fs.readFileSync(certPath),
    ...(fs.existsSync(caPath) ? { ca: fs.readFileSync(caPath) } : {}),
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const useHttps = mode === 'https' || env.VITE_DEV_HTTPS === 'true';

  return {
    plugins: [react()],
    server: {
      port: 3000,
      strictPort: true,
      host: 'localhost',
      https: useHttps ? loadOfficeDevCerts() : undefined,
      headers: {
        // Allows Excel desktop/web task pane framing during local development
        'Access-Control-Allow-Origin': '*',
      },
      proxy: {
        '/api': {
          target: env.VITE_BACKEND_URL || 'http://127.0.0.1:8000',
          changeOrigin: true,
        },
      },
    },
    build: {
      outDir: 'dist',
      sourcemap: true,
    },
  };
});
