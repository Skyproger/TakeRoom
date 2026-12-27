import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/browser',
  testMatch: '**/*.pw.mjs',
  workers: 1,
  use: {
    baseURL: 'http://127.0.0.1:4317',
    channel: process.env.PLAYWRIGHT_CHROME_CHANNEL,
  },
  webServer: [
    {
      command: 'npm --prefix ../server run test:browser-server',
      url: 'http://127.0.0.1:4318/health',
    },
    {
      command: 'npm run dev -- --host 127.0.0.1 --port 4317 --strictPort',
      env: { TAKEROOM_TEST_API: 'http://127.0.0.1:4318' },
      url: 'http://127.0.0.1:4317/',
    },
  ],
});
