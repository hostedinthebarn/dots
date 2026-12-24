import { defineConfig, devices } from "@playwright/test";

// End-to-end tests against `wrangler dev` serving the built public/ folder, on a phone-sized screen,
// in the installed Google Chrome. One worker only: more starts a Chrome per core and hits the process cap
// in the agent containers (GEN-240).
export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  use: { baseURL: "http://localhost:8788", trace: "retain-on-failure" },
  projects: [{ name: "mobile", use: { ...devices["Pixel 7"], channel: process.env.PW_CHANNEL ?? "chrome" } }],
  webServer: {
    command: "npm run build && wrangler dev --port 8788",
    url: "http://localhost:8788/",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
