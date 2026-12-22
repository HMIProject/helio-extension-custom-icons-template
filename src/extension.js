// Turns the icons into a HELIO extension: one JavaScript file that HELIO loads.
// Runs completely in the browser. SVGO optimizes each SVG, and the result is
// written as React.createElement calls. `React` and `HELIO.v1` (the HELIO SDK)
// are globals provided by HELIO.
import { optimize } from "svgo";
import { UserError } from "./errors.js";
import { iconEntries } from "./icons.js";
import { blackToCurrentColorPlugin } from "./svg-colors.js";

/** Oldest HELIO version that can load the extension. */
const MINIMUM_HELIO_VERSION = "25.4.0";

/** Attributes whose React name does not follow the camelCase rule in reactName(). */
const SPECIAL_NAMES = { class: "className", tabindex: "tabIndex", crossorigin: "crossOrigin" };

/** "stroke-width" -> "strokeWidth", "xlink:href" -> "xlinkHref"; aria-* and data-* stay as they are. */
function reactName(name) {
  if (/^(aria|data)-/.test(name)) return name;
  if (Object.hasOwn(SPECIAL_NAMES, name)) return SPECIAL_NAMES[name];
  // Other prefixes are unknown to React and kept as custom attributes.
  if (name.includes(":") && !/^(xlink|xml|xmlns):/.test(name)) return name;
  return name.replace(/[-:](.)/g, (_, char) => char.toUpperCase());
}

/** "fill: red; stroke-width: 2px" -> { fill: "red", strokeWidth: "2px" } */
function styleObject(css) {
  const style = {};
  // Semicolons inside quotes or parentheses (e.g. data URLs) do not end a declaration.
  for (const declaration of css.match(/(?:"[^"]*"|'[^']*'|\([^)]*\)|[^;])+/g) ?? []) {
    const colon = declaration.indexOf(":");
    if (colon < 1) continue;
    const property = declaration.slice(0, colon).trim();
    // React does not support "!important" in style objects.
    const value = declaration
      .slice(colon + 1)
      .replace(/\s*!important\s*$/i, "")
      .trim();
    const name = property.startsWith("--")
      ? property
      : property
          .toLowerCase()
          .replace(/^-ms-/, "ms-")
          .replace(/-(.)/g, (_, char) => char.toUpperCase());
    // React adds "px" to numbers where CSS needs a unit.
    style[name] = value !== "" && !Number.isNaN(Number(value)) ? Number(value) : value;
  }
  return style;
}

function reactProps(attributes) {
  const props = {};
  for (const [name, value] of Object.entries(attributes)) {
    // Event handlers would be strings, which React rejects with an error.
    if (/^on/i.test(name)) continue;
    props[reactName(name)] = name === "style" ? styleObject(value) : value;
  }
  return props;
}

function renderNode(node) {
  if (node.type === "text" || node.type === "cdata") return JSON.stringify(node.value);
  if (node.type !== "element") return null;
  return renderElement(node, JSON.stringify(reactProps(node.attributes)));
}

function renderElement(node, props) {
  const children = node.children.map(renderNode).filter((child) => child !== null);
  return `h(${[JSON.stringify(node.name), props, ...children].join(", ")})`;
}

/** Returns the source code of a React component that draws the SVG. */
function renderComponent(fileName, svg, blackAsCurrentColor) {
  let root;
  optimize(svg, {
    // Used by prefixIds, so ids and classes of different icons do not clash.
    path: fileName,
    plugins: [
      // Runs first, before svgo removes fills that equal the default (black).
      ...(blackAsCurrentColor ? [blackToCurrentColorPlugin] : []),
      { name: "preset-default", params: { overrides: { removeViewBox: false } } },
      "prefixIds",
      // Takes the optimized tree directly, so its text does not have to be parsed again.
      { name: "captureTree", fn: (tree) => void (root = tree) },
    ],
  });
  const element = root?.children.find((node) => node.type === "element" && node.name === "svg");
  if (!element) throw new Error("No <svg> element found.");

  // Icons scale with the font size in HELIO.
  const { version: _version, ...attributes } = element.attributes;
  const props = JSON.stringify(reactProps({ ...attributes, width: "1em", height: "1em" }));
  return `(props) => ${renderElement(element, `{ ...${props}, ...props }`)}`;
}

/** Lets the browser update the page during long builds. */
const nextFrame = () => new Promise((resolve) => setTimeout(resolve));

/**
 * Builds the extension and returns `{ fileName, code }`.
 * `icons` maps file name -> SVG text, `company` comes from deriveCompany().
 */
export async function buildExtension(icons, company, { blackAsCurrentColor = false, onProgress } = {}) {
  const entries = iconEntries(icons);
  if (entries.length === 0) throw new UserError("Add icons first.");

  const rendered = [];
  const broken = [];
  let lastPause = performance.now();
  for (const [i, { fileName, iconName }] of entries.entries()) {
    try {
      const component = renderComponent(fileName, icons.get(fileName), blackAsCurrentColor);
      rendered.push(
        `  HELIO.v1.createIcon(namespace, {\n    name: ${JSON.stringify(iconName)},\n    category: companyName,\n    Icon: ${component},\n  }),`,
      );
    } catch (error) {
      console.error(`${fileName}:`, error);
      broken.push(fileName);
    }
    if (performance.now() - lastPause > 50) {
      onProgress?.(i + 1, entries.length);
      await nextFrame();
      lastPause = performance.now();
    }
  }
  if (broken.length > 0) {
    throw new UserError(`These icons are not valid SVG files. Replace or delete them: ${broken.join(", ")}`);
  }

  const { companyName, companySlug, namespace, version } = company;
  return {
    fileName: `helio-extension-icons-${companySlug}-${version}.js`,
    code: `const h = (...args) => React.createElement(...args);
const companyName = ${JSON.stringify(companyName)};
const namespace = HELIO.v1.createNamespace({ name: ${JSON.stringify(namespace)} });

const icons = [
${rendered.join("\n")}
];

export default HELIO.v1.createLibraryExtension({
  name: \`\${companyName} Icons\`,
  description: \`Custom icons for \${companyName}\`,
  version: ${JSON.stringify(version)},
  author: companyName,
  minimumRequiredHelioVersion: ${JSON.stringify(MINIMUM_HELIO_VERSION)},
  icons,
});
`,
  };
}
