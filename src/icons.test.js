import { beforeEach, describe, expect, it } from "vitest";
import {
  applyUpload,
  ensureSvgNamespace,
  listIcons,
  nameFromFileName,
  planUpload,
  renameIcon,
  replaceIcon,
  toPascalCase,
} from "./icons.js";

const V1 = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M1"/></svg>';
const V2 = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M2" fill="currentColor"/></svg>';

/** File name -> SVG text, like the saved icons. */
let icons;

beforeEach(() => {
  icons = new Map([
    ["Lock.svg", V1],
    ["arrow-left.svg", V2],
  ]);
});

describe("toPascalCase", () => {
  it("builds valid component names", () => {
    expect(toPascalCase("arrow-left")).toBe("ArrowLeft");
    expect(toPascalCase("my icon_2")).toBe("MyIcon2");
    expect(toPascalCase("3d")).toBe("Icon3d");
    expect(toPascalCase("---")).toBe("Icon");
  });
});

describe("listIcons", () => {
  it("lists the icons sorted by name", () => {
    expect(listIcons(icons)).toEqual([
      { fileName: "arrow-left.svg", iconName: "ArrowLeft", svg: V2, usesCurrentColor: true },
      { fileName: "Lock.svg", iconName: "Lock", svg: V1, usesCurrentColor: false },
    ]);
  });
});

describe("renameIcon", () => {
  it("renames the icon and keeps its content", () => {
    expect(renameIcon("Lock.svg", "Padlock", icons)).toBe("Padlock.svg");
    expect([...icons.keys()].sort()).toEqual(["Padlock.svg", "arrow-left.svg"]);
    expect(icons.get("Padlock.svg")).toBe(V1);
  });

  it("refuses a name that results in the icon name of another icon", () => {
    expect(() => renameIcon("Lock.svg", "Arrow Left", icons)).toThrow(/already exists/);
    expect(icons.size).toBe(2);
  });

  it("allows changing only the spelling of the same icon", () => {
    expect(renameIcon("Lock.svg", "lock", icons)).toBe("lock.svg");
    expect(icons.has("Lock.svg")).toBe(false);
  });

  it("strips a .svg extension from the name", () => {
    expect(renameIcon("Lock.svg", "Key.svg", icons)).toBe("Key.svg");
  });

  it.each(["", "   ", "../evil", "a/b", "a\\b", "näme", "x".repeat(101)])("rejects the name %j", (name) => {
    expect(() => renameIcon("Lock.svg", name, icons)).toThrow();
    expect(icons.get("Lock.svg")).toBe(V1);
  });

  it("reports a missing icon", () => {
    expect(() => renameIcon("Missing.svg", "x", icons)).toThrow(/not found/);
  });
});

describe("ensureSvgNamespace", () => {
  const NS = 'xmlns="http://www.w3.org/2000/svg"';

  it("adds a missing xmlns to the root element", () => {
    expect(ensureSvgNamespace('<svg viewBox="0 0 24 24"><path/></svg>')).toBe(
      `<svg ${NS} viewBox="0 0 24 24"><path/></svg>`,
    );
    expect(ensureSvgNamespace("<svg><path/></svg>")).toBe(`<svg ${NS}><path/></svg>`);
  });

  it("keeps the prolog and only touches the root element", () => {
    const input = '<?xml version="1.0"?>\n<!-- <svg> in a comment -->\n<svg\n  width="1em"><g><svg x="1"/></g></svg>';
    expect(ensureSvgNamespace(input)).toBe(
      `<?xml version="1.0"?>\n<!-- <svg> in a comment -->\n<svg ${NS}\n  width="1em"><g><svg x="1"/></g></svg>`,
    );
  });

  it("handles '>' inside attribute values", () => {
    expect(ensureSvgNamespace('<svg data-x="a>b"><path/></svg>')).toBe(`<svg ${NS} data-x="a>b"><path/></svg>`);
  });

  it.each([
    `<svg ${NS}><path/></svg>`,
    "<svg xmlns='http://www.w3.org/2000/svg'><path/></svg>",
    '<svg width="1" xmlns = "http://www.w3.org/2000/svg"><path/></svg>',
  ])("leaves %j unchanged", (input) => {
    expect(ensureSvgNamespace(input)).toBe(input);
  });

  it("does not treat a prefixed namespace as the default namespace", () => {
    expect(ensureSvgNamespace('<svg xmlns:xlink="http://www.w3.org/1999/xlink"><use/></svg>')).toBe(
      `<svg ${NS} xmlns:xlink="http://www.w3.org/1999/xlink"><use/></svg>`,
    );
  });

  it("is applied when adding icons", () => {
    const icons = new Map();
    applyUpload([{ name: "NoNs.svg", svg: '<svg viewBox="0 0 24 24"><path/></svg>' }], icons);
    expect(icons.get("NoNs.svg")).toBe(`<svg ${NS} viewBox="0 0 24 24"><path/></svg>`);
  });
});

describe("nameFromFileName", () => {
  it.each([
    ["Lock.svg", "Lock"],
    ["my icon (1).svg", "my icon -1"],
    ["folder/sub/arrow.SVG", "arrow"],
    ["äöü.svg", "icon"],
  ])("%j -> %j", (input, expected) => {
    expect(nameFromFileName(input)).toBe(expected);
  });
});

describe("planUpload", () => {
  it("classifies files as add, replace, unchanged and error without changing anything", () => {
    const plan = planUpload(
      [
        { name: "lock.svg", svg: V2 },
        { name: "Arrow Left.svg", svg: V2 },
        { name: "New One.svg", svg: V1 },
        { name: "broken.svg", svg: "<html/>" },
        { name: "big.svg", svg: `<svg>${" ".repeat(1024 * 1024)}</svg>` },
      ],
      icons,
    );
    expect(plan.map(({ action, fileName }) => [action, fileName])).toEqual([
      ["replace", "Lock.svg"],
      ["unchanged", "arrow-left.svg"],
      ["add", "New One.svg"],
      ["error", undefined],
      ["error", undefined],
    ]);
    expect(plan[3].error).toMatch(/not a valid SVG/);
    expect(plan[4].error).toMatch(/1 MB/);
    expect([...icons]).toEqual([
      ["Lock.svg", V1],
      ["arrow-left.svg", V2],
    ]);
  });

  it("treats missing xmlns as the same content", () => {
    expect(planUpload([{ name: "Lock.svg", svg: '<svg><path d="M1"/></svg>' }], icons)[0].action).toBe("unchanged");
  });

  it("reports two files with the same icon name", () => {
    const plan = planUpload(
      [
        { name: "my-icon.svg", svg: V1 },
        { name: "my_icon.svg", svg: V2 },
      ],
      icons,
    );
    expect(plan.map((result) => result.action)).toEqual(["add", "error"]);
    expect(plan[1].error).toMatch(/my-icon\.svg/);
  });
});

describe("applyUpload", () => {
  it("saves valid files and keeps the existing file name when replacing", () => {
    const results = applyUpload(
      [
        { name: "lock.svg", svg: V2 },
        { name: "Key.svg", svg: V1 },
        { name: "broken.svg", svg: "<html/>" },
      ],
      icons,
    );
    expect(results).toEqual([
      { source: "lock.svg", action: "replace", fileName: "Lock.svg" },
      { source: "Key.svg", action: "add", fileName: "Key.svg" },
      { source: "broken.svg", action: "error", error: expect.any(String) },
    ]);
    expect(Object.fromEntries(icons)).toEqual({ "Lock.svg": V2, "arrow-left.svg": V2, "Key.svg": V1 });
  });
});

describe("replaceIcon", () => {
  it("replaces the content and reports whether it changed", () => {
    expect(replaceIcon("Lock.svg", V2, icons)).toBe(true);
    expect(replaceIcon("Lock.svg", V2, icons)).toBe(false);
    expect(icons.get("Lock.svg")).toBe(V2);
    expect(() => replaceIcon("Lock.svg", "<html/>", icons)).toThrow(/not a valid SVG/);
    expect(() => replaceIcon("Missing.svg", V2, icons)).toThrow(/not found/);
  });
});
