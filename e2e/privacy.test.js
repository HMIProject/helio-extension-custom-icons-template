// Uses the built page (dist) in a real browser and checks that no icon or
// company data leaves it. Run with `npm run test:e2e`.
import fs from "node:fs";
import http from "node:http";
import { chromium } from "playwright";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { preview } from "vite";

const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M0 0h24v24H0z" fill="currentColor"/></svg>';
/** An icon that tries to contact another server when it is shown. */
const TRACKING_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><style>@import url("https://example.com/a.css");</style><image href="https://example.com/a.png" width="9" height="9"/><script>fetch("https://example.com/b")</script><path d="M0 0h5v5z"/></svg>';

let server;
let browser;
let page;
let url;
/** Every request of the page except data: and blob: URLs, which stay in the browser. */
let requests;

const files = (...entries) =>
  entries.map(([name, svg]) => ({ name, mimeType: "image/svg+xml", buffer: Buffer.from(svg) }));
const cardNames = () => page.locator(".icon-name").evaluateAll((inputs) => inputs.map((input) => input.value));

beforeAll(async () => {
  server = await preview({ preview: { port: 0, host: "127.0.0.1" } });
  url = server.resolvedUrls.local[0];
  browser = await chromium.launch({ channel: process.env.E2E_BROWSER_CHANNEL });
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

beforeEach(async () => {
  const context = await browser.newContext();
  page = await context.newPage();
  requests = [];
  context.on("request", (request) => {
    if (!/^(data|blob):/.test(request.url())) requests.push(`${request.method()} ${request.url()}`);
  });
  await page.goto(url);
  await page.locator("#file-input:enabled").waitFor({ state: "attached" });
  return () => context.close();
});

it("makes no request while adding, changing and downloading icons", async () => {
  // Only the page itself, its script, its stylesheet and its font.
  await page.evaluate(() => document.fonts.ready);
  expect(requests).toHaveLength(4);
  expect(requests.every((request) => request.startsWith(`GET ${url}`))).toBe(true);
  requests.length = 0;

  await page.fill("#company-domain", "secret-customer.com");
  await page.fill("#extension-version", "2.1.0");
  await page.click("#company-save");
  await page.setInputFiles("#file-input", files(["Lock.svg", SVG], ["Key.svg", SVG], ["Tracking.svg", TRACKING_SVG]));
  await page.locator(".icon-card").nth(2).waitFor();
  await page.check("#black-as-current-color");

  await page.locator(".icon-name").first().fill("Renamed");
  await page.locator(".icon-name").first().press("Enter");
  await page.getByText("Renamed to “Renamed”.").waitFor();

  // Replacing goes through the review dialog.
  await page.setInputFiles("#file-input", files(["lock.svg", SVG.replace("24H0z", "20H0z")]));
  await page.click("#upload-confirm");
  await page.getByText("1 replaced.").waitFor();

  await page.locator(".icon-card", { has: page.locator('[aria-label="Delete Tracking"]') }).hover();
  await page.click('[aria-label="Delete Tracking"]');
  await page.click("#delete-confirm");
  await page.getByText("Deleted 1 icon.").waitFor();

  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#download-button")]);
  expect(download.suggestedFilename()).toBe("helio-extension-icons-secret-customer-2.1.0.js");
  const code = fs.readFileSync(await download.path(), "utf8");
  expect(code).toContain('name: "Renamed"');
  expect(code).toContain('name: "Lock"');
  expect(code).toContain("com.secret-customer.custom-icons");

  expect(requests).toEqual([]);
});

it("blocks requests even if a script on the page tried to send data", async () => {
  // A real server that counts what arrives; Playwright also reports requests the browser blocks before sending.
  const received = [];
  const thirdParty = http.createServer((request, response) => {
    received.push(`${request.method} ${request.url}`);
    response.end();
  });
  await new Promise((resolve) => thirdParty.listen(0, "127.0.0.1", resolve));
  const target = `http://127.0.0.1:${thirdParty.address().port}/`;
  try {
    await fetch(`${target}works`);
    expect(received).toEqual(["GET /works"]);

    const violations = await page.evaluate(async (target) => {
      const directives = [];
      document.addEventListener("securitypolicyviolation", (event) => directives.push(event.effectiveDirective));
      const image = new Image();
      image.src = `${target}?image`;
      navigator.sendBeacon(`${target}beacon`, "icon");
      await fetch(`${target}fetch`, { method: "POST", mode: "no-cors", body: "icon" }).catch(() => {});
      await fetch("/same-origin", { method: "POST", body: "icon" }).catch(() => {});
      const form = document.createElement("form");
      form.action = `${target}form`;
      form.method = "post";
      document.body.append(form);
      form.submit();
      await new Promise((resolve) => setTimeout(resolve, 500));
      return directives.sort();
    }, target);

    expect(violations).toEqual(["connect-src", "connect-src", "connect-src", "form-action", "img-src"]);
    expect(received).toEqual(["GET /works"]);
  } finally {
    thirdParty.close();
  }
});

it("keeps icons and settings in the browser after a reload", async () => {
  await page.fill("#company-domain", "a-company.com");
  await page.click("#company-save");
  await page.setInputFiles("#file-input", files(["Lock.svg", SVG]));
  await page.locator(".icon-card").waitFor();
  await page.reload();
  await page.locator(".icon-card").waitFor();
  expect(await cardNames()).toEqual(["Lock"]);
  expect(await page.inputValue("#company-domain")).toBe("a-company.com");
  expect(await page.locator("#download-button").isEnabled()).toBe(true);
});

it("shows changes from another tab", async () => {
  const other = await page.context().newPage();
  await other.goto(url);
  await other.locator("#file-input:enabled").waitFor({ state: "attached" });
  await other.setInputFiles("#file-input", files(["Lock.svg", SVG]));
  await page.locator(".icon-card").waitFor();
  expect(await cardNames()).toEqual(["Lock"]);
});
