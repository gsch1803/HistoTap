/**
 * Playwright integration tests for the 1-second lock-in delay.
 *
 * Run with: npx --yes playwright test tests/lockInDelay.integration.mjs
 * Or manually: node tests/lockInDelay.integration.mjs
 */

import { chromium } from "playwright";
import { createServer } from "http";
import { readFileSync, existsSync } from "fs";
import { join, extname } from "path";
import { fileURLToPath } from "url";
import { dirname } from "path";
import assert from "assert/strict";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(__dirname, "..");

import { statSync } from "fs";

const MIME_TYPES = {
  ".html": "text/html",
  ".js": "application/javascript",
  ".mjs": "application/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
};

function createStaticServer(port) {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      let reqPath = req.url.split("?")[0];
      let filePath = join(ROOT_DIR, reqPath === "/" ? "/index.html" : reqPath);

      if (!existsSync(filePath)) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }

      // Handle directories
      try {
        const stats = statSync(filePath);
        if (stats.isDirectory()) {
          filePath = join(filePath, "index.html");
          if (!existsSync(filePath)) {
            res.writeHead(404);
            res.end("Not found");
            return;
          }
        }
      } catch {
        res.writeHead(500);
        res.end("Server error");
        return;
      }

      try {
        const content = readFileSync(filePath);
        const ext = extname(filePath);
        const mime = MIME_TYPES[ext] || "application/octet-stream";
        res.writeHead(200, { "Content-Type": mime });
        res.end(content);
      } catch (err) {
        res.writeHead(500);
        res.end("Server error");
      }
    });

    server.listen(port, "127.0.0.1", () => {
      resolve(server);
    });
    server.on("error", reject);
  });
}

async function runTests() {
  console.log("Starting integration tests for lock-in delay...\n");

  const PORT = 3847;
  let server;
  let browser;
  let passed = 0;
  let failed = 0;

  try {
    // Start static server
    server = await createStaticServer(PORT);
    console.log(`Static server running on http://127.0.0.1:${PORT}`);

    // Launch browser
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext();
    const page = await context.newPage();

    // Navigate to the app with random mode (bypasses schedule dependency)
    const url = `http://127.0.0.1:${PORT}/?random=1&seed=12345`;
    await page.goto(url, { waitUntil: "networkidle", timeout: 15000 });
    // Wait for the round screen to appear
    await page.waitForSelector(".screen-round", { timeout: 10000 });
    console.log(`Loaded ${url}\n`);

    // Test 1: Lock button should be disabled initially
    console.log("Test 1: Lock button disabled initially");
    try {
      // Wait for the lock button to appear
      const lockBtn = await page.waitForSelector(".btn-lock", { timeout: 5000 });
      const isDisabled = await lockBtn.isDisabled();
      assert.equal(isDisabled, true, "Lock button should be disabled initially");
      passed++;
      console.log("  PASS: Lock button is disabled on page load\n");
    } catch (err) {
      failed++;
      console.log(`  FAIL: ${err.message}\n`);
    }

    // Test 2: Lock button should remain disabled before 1 second
    console.log("Test 2: Lock button remains disabled shortly after load");
    try {
      // Navigate again to reset timing
      await page.goto(url, { waitUntil: "networkidle", timeout: 15000 });
      await page.waitForSelector(".screen-round", { timeout: 10000 });
      const lockBtn = await page.waitForSelector(".btn-lock", { timeout: 5000 });

      // Check immediately (within ~200ms of screen appearing)
      // The lock button should still be disabled since we're well under 1 second
      await page.waitForTimeout(200);

      const isDisabled = await lockBtn.isDisabled();
      assert.equal(isDisabled, true, "Lock button should still be disabled shortly after load");
      passed++;
      console.log("  PASS: Lock button is still disabled shortly after load\n");
    } catch (err) {
      failed++;
      console.log(`  FAIL: ${err.message}\n`);
    }

    // Test 3: Lock button becomes enabled after 1 second
    console.log("Test 3: Lock button enabled after 1 second");
    try {
      // Navigate again to reset timing
      await page.goto(url, { waitUntil: "networkidle", timeout: 15000 });
      await page.waitForSelector(".screen-round", { timeout: 10000 });
      const lockBtn = await page.waitForSelector(".btn-lock", { timeout: 5000 });

      // First, make a guess by clicking on the slider to ensure there's a guess
      const slider = await page.$(".slider-track");
      if (slider) {
        await slider.click();
        await page.waitForTimeout(100);
      }

      // Wait for the full delay plus a bit more
      await page.waitForTimeout(1100);

      const isEnabled = await lockBtn.isEnabled();
      assert.equal(isEnabled, true, "Lock button should be enabled after 1 second");
      passed++;
      console.log("  PASS: Lock button is enabled after 1 second\n");
    } catch (err) {
      failed++;
      console.log(`  FAIL: ${err.message}\n`);
    }

    // Test 4: Clicking lock button during delay does nothing
    console.log("Test 4: Clicking during delay does not trigger lock-in");
    try {
      // Navigate again to reset timing
      await page.goto(url, { waitUntil: "networkidle", timeout: 15000 });
      await page.waitForSelector(".screen-round", { timeout: 10000 });
      const lockBtn = await page.waitForSelector(".btn-lock", { timeout: 5000 });

      // Make a guess first
      const slider = await page.$(".slider-track");
      if (slider) {
        await slider.click();
        await page.waitForTimeout(50);
      }

      // Try clicking immediately (should be blocked due to both disabled state and guard)
      await lockBtn.click({ force: true });
      await page.waitForTimeout(100);

      // Should still be on the same screen (not transitioned to reveal)
      const stillOnRound = await page.$(".screen-round");
      assert.ok(stillOnRound, "Should still be on round screen after early click");
      passed++;
      console.log("  PASS: Early click did not trigger lock-in\n");
    } catch (err) {
      failed++;
      console.log(`  FAIL: ${err.message}\n`);
    }

    // Test 5: Lock button works after delay
    console.log("Test 5: Lock button works correctly after delay");
    try {
      // Navigate again to reset timing
      await page.goto(url, { waitUntil: "networkidle", timeout: 15000 });
      await page.waitForSelector(".screen-round", { timeout: 10000 });
      const lockBtn = await page.waitForSelector(".btn-lock", { timeout: 5000 });

      // Make a guess
      const slider = await page.$(".slider-track");
      if (slider) {
        await slider.click();
        await page.waitForTimeout(50);
      }

      // Wait for the delay
      await page.waitForTimeout(1100);

      // Now click the lock button
      await lockBtn.click();

      // Wait for the reveal screen to appear
      const revealScreen = await page.waitForSelector(".screen-reveal", {
        timeout: 3000,
      });
      assert.ok(revealScreen, "Should transition to reveal screen after clicking");
      passed++;
      console.log("  PASS: Lock button works after delay\n");
    } catch (err) {
      failed++;
      console.log(`  FAIL: ${err.message}\n`);
    }

    // Summary
    console.log("=".repeat(50));
    console.log(`Integration Tests: ${passed} passed, ${failed} failed`);
    console.log("=".repeat(50));

    if (failed > 0) {
      process.exitCode = 1;
    }
  } catch (err) {
    console.error("Test setup error:", err);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    if (server) server.close();
  }
}

runTests();
