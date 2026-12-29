import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:4173/',
    channel: 'chrome',
    // Without the last one, a media key pressed on this computer would pause the tests.
    launchOptions: { args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--disable-features=HardwareMediaKeyHandling'] },
    trace: 'retain-on-failure',
    serviceWorkers: 'block', // it would fetch the real catalogue behind the tests' back
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 860 } } },
    { name: 'phone', use: { ...devices['Pixel 7'], channel: 'chrome' } },
  ],
  webServer: { command: 'npx vite preview --port 4173 --strictPort', url: 'http://localhost:4173/', reuseExistingServer: !process.env.CI },
});