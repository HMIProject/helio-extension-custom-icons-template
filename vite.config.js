import { defineConfig } from "vitest/config";

/**
 * Makes the browser enforce that nothing leaves the page: only the page's own
 * script, stylesheet and font load, and every other request (fetch, XHR, WebSocket,
 * beacons, forms, external images, ...) is blocked. e2e/privacy.test.js checks this.
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src data:", // icon previews
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

/** Only in the build: the dev server needs a WebSocket and inline styles. */
const contentSecurityPolicy = {
  name: "content-security-policy",
  apply: "build",
  transformIndexHtml: () => [
    {
      tag: "meta",
      attrs: { "http-equiv": "Content-Security-Policy", content: CONTENT_SECURITY_POLICY },
      injectTo: "head-prepend",
    },
  ],
};

export default defineConfig({
  // Relative paths, so the page works in any folder of a web server.
  base: "./",
  plugins: [contentSecurityPolicy],
  resolve: {
    alias: [
      { find: /^svgo$/, replacement: "svgo/dist/svgo.browser.js" },
      // Without this, "punycode" would be the Node.js module.
      { find: /^punycode$/, replacement: "punycode/punycode.es6.js" },
    ],
  },
  build: {
    target: "es2022",
    // The polyfill would add a fetch() call to the page.
    modulePreload: false,
    // SVGO alone is about 800 kB.
    chunkSizeWarningLimit: 1000,
  },
  test: {
    // Run the tests with the same browser builds as the page.
    server: { deps: { inline: ["svgo", "punycode"] } },
    // The browser tests in e2e take longer than the default of 5 seconds.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
