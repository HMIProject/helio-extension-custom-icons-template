import * as SDK from "@hmiproject/helio-sdk";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { deriveCompany } from "./company.js";
import { buildExtension } from "./extension.js";

const company = deriveCompany({
  companyDomain: "hmi-project.com",
  displayName: 'HMI "Project" ${x}',
  version: "1.2.0",
});
const svg = (content, attributes = "") =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"${attributes}>${content}</svg>`;

/** Runs the extension like HELIO does, with the real SDK and React as globals. */
function load(code) {
  const body = code.replace("export default", "return");
  return new Function("React", "HELIO", body)(React, { v1: SDK }).library;
}

/** Builds one icon and returns the HTML it renders. */
async function render(svgText, { props, ...options } = {}) {
  const { code } = await buildExtension(new Map([["my icon.svg", svgText]]), company, options);
  const [icon] = Object.values(load(code).icons);
  return renderToStaticMarkup(React.createElement(icon.Icon, props));
}

describe("buildExtension", () => {
  it("creates an extension the HELIO SDK accepts", async () => {
    const icons = new Map([
      ["Lock.svg", svg('<path d="M0 0h1v1z"/>')],
      ["arrow-left.svg", svg('<path d="M0 0h2v2z"/>')],
    ]);
    const { fileName, code } = await buildExtension(icons, company);
    expect(fileName).toBe("helio-extension-icons-hmi-project-1.2.0.js");
    const library = load(code);
    expect(library).toMatchObject({
      name: 'HMI "Project" ${x} Icons',
      author: 'HMI "Project" ${x}',
      description: 'Custom icons for HMI "Project" ${x}',
      version: "1.2.0",
      minimumRequiredHelioVersion: "25.4.0",
    });
    expect(
      Object.values(library.icons).map(({ name, category, namespace }) => [name, category, namespace.$heNamespace]),
    ).toEqual([
      ["ArrowLeft", 'HMI "Project" ${x}', "com.hmi-project.custom-icons"],
      ["Lock", 'HMI "Project" ${x}', "com.hmi-project.custom-icons"],
    ]);
  });

  it("names the icons that cannot be built", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const icons = new Map([
      ["Good.svg", svg("<path/>")],
      ["Broken.svg", "<svg><path></svg>"],
    ]);
    await expect(buildExtension(icons, company)).rejects.toThrow(/delete them: Broken\.svg$/);
  });

  it("fails without icons", async () => {
    await expect(buildExtension(new Map(), company)).rejects.toThrow(/Add icons first/);
  });
});

describe("built icons", () => {
  it("scale with the font size and accept props from HELIO", async () => {
    const html = await render(svg('<path d="M0 0h5v5z"/>', ' width="24" height="24" version="1.1"'), {
      props: { className: "x" },
    });
    expect(html).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 24 24" class="x"><path d="M0 0h5v5z"></path></svg>',
    );
  });

  it("keep attributes, styles and text", async () => {
    const html = await render(
      svg(
        '<path stroke="red" stroke-width="2" clip-rule="evenodd" data-a="1" d="M0 0h5v5z" style="mix-blend-mode:multiply;--x:1"/><text x="1">A &amp; &lt;B</text>',
      ),
    );
    expect(html).toContain('stroke-width="2"');
    expect(html).toContain('clip-rule="evenodd"');
    expect(html).toContain('data-a="1"');
    expect(html).toContain('style="mix-blend-mode:multiply;--x:1"');
    expect(html).toContain("A &amp; &lt;B");
  });

  it("get their own ids", async () => {
    const html = await render(
      svg(
        '<linearGradient id="a"><stop offset="1" stop-color="red"/></linearGradient><path fill="url(#a)" d="M0 0h5v5z"/>',
      ),
    );
    expect(html).toContain('id="my_icon_svg__a"');
    expect(html).toContain('fill="url(#my_icon_svg__a)"');
  });

  it("use currentColor for black if enabled", async () => {
    const black = svg('<path fill="#000" d="M0 0h5v5z"/>');
    expect(await render(black)).not.toContain("currentColor");
    expect(await render(black, { blackAsCurrentColor: true })).toContain('fill="currentColor"');
  });

  it("drop event handlers, which React does not accept as text", async () => {
    expect(await render(svg('<path onclick="alert(1)" d="M0 0h5v5z"/>'))).not.toContain("alert");
  });
});
