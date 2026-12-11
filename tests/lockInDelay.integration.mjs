/**
 * Playwright integration tests for the 2-second lock-in delay.
 *
 * Requires: npm install playwright && npx playwright install chromium
 * Run: node tests/lockInDelay.integration.mjs
 */

import { chromium } from "playwright";
import { createServer } from "http";
import { readFileSync, existsSync, statSync } from "fs";
import { join, extname, dirname } from "path";
import { fileURLToPath } from "url";
import assert from "assert/strict";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(__dirname, "..");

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
      } catch {
        res.writeHead(500);
        res.end("Server error");
      }
    });

    server.listen(port, "127.0.0.1", () => resolve(server));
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

  const url = `http://127.0.0.1:${PORT}/?random=1&seed=12345`;

  async function loadRound(page, seed = 12345) {
    // Clear persisted run state so each test starts on a fresh round screen.
    await page.goto(`http://127.0.0.1:${PORT}/`, {
      waitUntil: "domcontentloaded",
      timeout: 15000,
    });
    await page.evaluate(() => {
      try {
        localStorage.clear();
        sessionStorage.clear();
      } catch {
        /* ignore */
      }
    });
    const freshUrl = `http://127.0.0.1:${PORT}/?random=1&seed=${seed}`;
    await page.goto(freshUrl, { waitUntil: "networkidle", timeout: 15000 });
    await page.waitForSelector(".screen-round", { timeout: 10000 });
    return page.waitForSelector(".btn-lock", { timeout: 5000 });
  }

  try {
    server = await createStaticServer(PORT);
    console.log(`Static server running on http://127.0.0.1:${PORT}`);

    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext();
    const page = await context.newPage();

    await loadRound(page);
    console.log(`Loaded ${url}\n`);

    // Test 1
    console.log("Test 1: Lock button pending (full opacity) initially");
    try {
      const lockBtn = await page.$(".btn-lock");
      assert.equal(
        await lockBtn.evaluate((el) =>
          el.classList.contains("is-lock-pending")
        ),
        true
      );
      const opacity = await lockBtn.evaluate(
        (el) => getComputedStyle(el).opacity
      );
      assert.equal(opacity, "1", "Pending lock button should not look ghosted");
      passed++;
      console.log("  PASS\n");
    } catch (err) {
      failed++;
      console.log(`  FAIL: ${err.message}\n`);
    }

    // Test 2
    console.log("Test 2: Lock button remains pending shortly after load");
    try {
      const lockBtn = await loadRound(page);
      await page.waitForTimeout(200);
      assert.equal(
        await lockBtn.evaluate((el) =>
          el.classList.contains("is-lock-pending")
        ),
        true
      );
      passed++;
      console.log("  PASS\n");
    } catch (err) {
      failed++;
      console.log(`  FAIL: ${err.message}\n`);
    }

    // Test 3
    console.log("Test 3: Lock button ready after 2 seconds");
    try {
      const lockBtn = await loadRound(page);
      const slider = await page.$(".slider-track");
      if (slider) {
        await slider.click();
        await page.waitForTimeout(50);
      }
      await page.waitForTimeout(2100);
      assert.equal(
        await lockBtn.evaluate((el) =>
          el.classList.contains("is-lock-pending")
        ),
        false
      );
      assert.equal(await lockBtn.isEnabled(), true);
      passed++;
      console.log("  PASS\n");
    } catch (err) {
      failed++;
      console.log(`  FAIL: ${err.message}\n`);
    }

    // Test 4: forced early click
    console.log("Test 4: Forced early click does not lock in");
    try {
      const lockBtn = await loadRound(page);
      const slider = await page.$(".slider-track");
      if (slider) {
        await slider.click();
        await page.waitForTimeout(50);
      }
      await lockBtn.click({ force: true });
      await page.waitForTimeout(100);
      assert.ok(await page.$(".screen-round"), "Should stay on round screen");
      passed++;
      console.log("  PASS\n");
    } catch (err) {
      failed++;
      console.log(`  FAIL: ${err.message}\n`);
    }

    // Test 5: works after delay
    console.log("Test 5: Lock button works after delay");
    try {
      const lockBtn = await loadRound(page);
      const slider = await page.$(".slider-track");
      if (slider) {
        await slider.click();
        await page.waitForTimeout(50);
      }
      await page.waitForTimeout(2100);
      await lockBtn.click();
      await page.waitForSelector(".screen-reveal", { timeout: 3000 });
      passed++;
      console.log("  PASS\n");
    } catch (err) {
      failed++;
      console.log(`  FAIL: ${err.message}\n`);
    }

    // Test 6: rapid Next → Lock in (the accidental double-tap case)
    console.log("Test 6: Rapid Next → Lock in is blocked");
    try {
      // Fresh seed so we don't resume a prior run from localStorage.
      let lockBtn = await loadRound(page, 99999);
      let slider = await page.$(".slider-track");
      if (slider) {
        await slider.click();
        await page.waitForTimeout(50);
      }
      await page.waitForTimeout(2100);
      await lockBtn.click();
      await page.waitForSelector(".screen-reveal", { timeout: 3000 });

      // Click Next, then immediately try to Lock in (ghost click)
      const nextBtn = await page.waitForSelector(
        ".screen-reveal .btn-primary",
        { timeout: 3000 }
      );
      await nextBtn.click();
      await page.waitForSelector(".screen-round", { timeout: 3000 });
      lockBtn = await page.waitForSelector(".btn-lock", { timeout: 3000 });

      // Immediately force-click Lock in (same position / rapid tap)
      assert.equal(
        await lockBtn.evaluate((el) =>
          el.classList.contains("is-lock-pending")
        ),
        true,
        "Should be pending right after Next"
      );
      await lockBtn.click({ force: true });
      await page.waitForTimeout(150);

      assert.ok(
        await page.$(".screen-round"),
        "Rapid Next→Lock must not leave the new round"
      );
      assert.equal(
        await page.$(".screen-reveal"),
        null,
        "Must not have locked in to reveal yet"
      );

      // After the delay, lock-in should work again
      await page.waitForTimeout(2100);
      assert.equal(
        await lockBtn.evaluate((el) =>
          el.classList.contains("is-lock-pending")
        ),
        false
      );
      passed++;
      console.log("  PASS\n");
    } catch (err) {
      failed++;
      console.log(`  FAIL: ${err.message}\n`);
    }

    console.log("=".repeat(50));
    console.log(`Integration Tests: ${passed} passed, ${failed} failed`);
    console.log("=".repeat(50));

    if (failed > 0) process.exitCode = 1;
  } catch (err) {
    console.error("Test setup error:", err);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    if (server) server.close();
  }
}

runTests();
