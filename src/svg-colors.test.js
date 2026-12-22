import { describe, expect, it } from "vitest";
import { listIcons, usesCurrentColor } from "./icons.js";
import { blackToCurrentColor, isBlack } from "./svg-colors.js";

const svg = (content, rootAttributes = "") =>
  `<svg xmlns="http://www.w3.org/2000/svg"${rootAttributes}>${content}</svg>`;

describe("isBlack", () => {
  it.each([
    "black",
    "BLACK",
    "#000",
    "#000000",
    "#000f",
    "#000000FF",
    "rgb(0,0,0)",
    "rgb(0%, 0%, 0%)",
    "rgba(0, 0, 0, 1)",
    " #000 ",
  ])("accepts %j", (value) => expect(isBlack(value)).toBe(true));

  it.each(["#001", "#111111", "white", "none", "currentColor", "rgba(0, 0, 0, 0.5)", "url(#gradient)"])(
    "rejects %j",
    (value) => {
      expect(isBlack(value)).toBe(false);
    },
  );
});

describe("blackToCurrentColor", () => {
  it("replaces black fill and stroke attributes and keeps other colors", () => {
    expect(blackToCurrentColor(svg('<path fill="#000000" stroke="black"/><path fill="#f00"/>'))).toBe(
      svg('<path fill="currentColor" stroke="currentColor"/><path fill="#f00"/>'),
    );
  });

  it("replaces black in style attributes and <style> elements", () => {
    expect(
      blackToCurrentColor(
        svg('<style>.a{fill:#000;stroke:#123}</style><path class="a"/><path style="fill: rgb(0,0,0); opacity: .5"/>'),
      ),
    ).toBe(
      svg(
        '<style>.a{fill:currentColor;stroke:#123}</style><path class="a"/><path style="fill: currentColor; opacity: .5"/>',
      ),
    );
  });

  it("gives shapes without a fill currentColor, since they are black by default", () => {
    expect(blackToCurrentColor(svg('<path d="M0 0"/><g fill="red"><path/></g><path fill="none" stroke="#000"/>'))).toBe(
      svg('<path d="M0 0" fill="currentColor"/><g fill="red"><path/></g><path fill="none" stroke="currentColor"/>'),
    );
  });

  it("keeps the fill of the root element and of elements styled by a class", () => {
    expect(blackToCurrentColor(svg('<path stroke="#000"/>', ' fill="none"'))).toBe(
      svg('<path stroke="currentColor"/>', ' fill="none"'),
    );
    expect(blackToCurrentColor(svg('<path class="a"/>'))).toBe(svg('<path class="a"/>'));
  });

  it("leaves masks unchanged, where black means hidden", () => {
    const mask = '<mask id="m"><rect fill="#fff"/><circle fill="#000"/><path/></mask>';
    expect(blackToCurrentColor(svg(`${mask}<path mask="url(#m)"/>`))).toBe(
      svg(`${mask}<path mask="url(#m)" fill="currentColor"/>`),
    );
  });

  it("gives <use> the default fill instead of the referenced content", () => {
    expect(blackToCurrentColor(svg('<defs><path id="p"/></defs><use href="#p"/><use href="#p" fill="red"/>'))).toBe(
      svg('<defs><path id="p"/></defs><use href="#p" fill="currentColor"/><use href="#p" fill="red"/>'),
    );
  });

  it("returns text that is not valid SVG unchanged", () => {
    expect(blackToCurrentColor("<svg")).toBe("<svg");
  });
});

describe("usesCurrentColor", () => {
  it("counts black only with blackAsCurrentColor", () => {
    const black = svg('<path fill="#000"/>');
    expect(usesCurrentColor(black)).toBe(false);
    expect(usesCurrentColor(black, { blackAsCurrentColor: true })).toBe(true);
    expect(usesCurrentColor(svg('<path fill="#f00"/>'), { blackAsCurrentColor: true })).toBe(false);
  });
});

describe("listIcons", () => {
  it("reports fixed colors depending on the setting", () => {
    const icons = new Map([["Black.svg", svg('<path d="M0 0"/>')]]);
    expect(listIcons(icons)[0].usesCurrentColor).toBe(false);
    expect(listIcons(icons, { blackAsCurrentColor: true })[0].usesCurrentColor).toBe(true);
  });
});
