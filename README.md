# HELIO Custom Icons

A static web page that turns SVG files into an icon extension for HELIO. Customers open the page, add their
SVGs, enter their company domain and download the finished extension. There is no backend: everything runs in the
customer's browser.

## Build and host

```bash
npm ci
npm run build
```

This creates the `dist` folder. Copy its contents to any web server. The paths are relative, so the page also works
in a subfolder. Opening `index.html` directly as a file does not work.

Pushing a tag like `v1.2.3` runs the same build on GitHub and attaches it to the release as a zip file.

Recommendations for hosting:

- **Use HTTPS**, so nobody can change the page on its way to the customer.
- **Use a separate (sub)domain.** Icons are saved in the browser per domain, so other pages on the same domain could
  read them. Changing the domain later means that customers have to add their icons again.
- Send `Content-Security-Policy: frame-ancestors 'none'` as a response header, so other websites cannot embed the page.
  Browsers ignore this rule in the HTML file.
- Do not let the web server or a CDN remove or change the Content-Security-Policy in `index.html`.

## Privacy

Icons, company domain and display name never leave the browser:

|            |                                                                                                      |
| ---------- | ---------------------------------------------------------------------------------------------------- |
| Processing | SVGs are read, checked and built into the extension by JavaScript in the browser                     |
| Storage    | IndexedDB of the browser, only on the customer's computer                                            |
| Requests   | Only `index.html`, one script, one stylesheet and one font from your own server. No CDN or analytics |

The page does not only avoid requests, the browser also blocks them: the build adds a Content-Security-Policy with
`connect-src 'none'` to `index.html` (see `vite.config.js`). `npm run test:e2e` uses the built page in a real browser
and fails if it makes any request while icons are added, changed and downloaded, or if the policy stops blocking.

As with any website, the web server sees that the page was opened (IP address, time) and may log it.

## How it works for customers

- **Company domain:** determines the namespace, e.g. `hmi-project.com` → `com.hmi-project.custom-icons`. HELIO projects
  reference icons by namespace and icon name, so it should not change later.
- **Version:** shown in HELIO and part of the file name. Customers should increase it when they change their icons.
- **Icon name:** derived from the file name, e.g. `arrow-left.svg` → `ArrowLeft`. Adding a file with the name of an
  existing icon replaces that icon. Renaming or deleting an icon breaks references in HELIO projects that use it.
- **Treat black as `currentColor`:** black parts take on the text color in HELIO.
- **Saved icons:** icons and settings are kept for the next visit, but only in that browser. Customers should keep their
  original SVG files.

Customers who used this repository before get the same namespace and icon names if they enter the same domain and add the
SVGs from their `src/svg` folder. References in their HELIO projects keep working.

## Development

| Command            |                                                                                                                                                                           |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`      | Start a local server that reloads on changes (without the Content-Security-Policy)                                                                                        |
| `npm run preview`  | Serve the built `dist` folder locally                                                                                                                                     |
| `npm test`         | Unit tests                                                                                                                                                                |
| `npm run test:e2e` | Build the page and test it in Chromium. Run `npx playwright install chromium` once before, or use the installed Chrome with `E2E_BROWSER_CHANNEL=chrome npm run test:e2e` |
| `npm run lint`     | ESLint and formatting; `npm run format` fixes the formatting                                                                                                              |

| File                                                  |                                            |
| ----------------------------------------------------- | ------------------------------------------ |
| `index.html`, `src/app.js`, `src/styles.css`          | The page                                   |
| `src/icons.js`, `src/company.js`, `src/svg-colors.js` | Rules for icons, company domain and colors |
| `src/extension.js`                                    | Builds the extension file                  |
| `src/storage.js`                                      | Saves to IndexedDB                         |

`@hmiproject/helio-sdk` is only used in the tests; HELIO provides the SDK when it loads an extension. The oldest HELIO
version that can load the extension is set as `MINIMUM_HELIO_VERSION` in `src/extension.js`.
