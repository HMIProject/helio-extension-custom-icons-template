// Optional setting "blackAsCurrentColor": black in an SVG becomes currentColor,
// so icons drawn in black take on the text color in HELIO. The extension is
// built with the svgo plugin (see extension.js); the icon list uses
// blackToCurrentColor to show which icons keep a fixed color.
import { optimize } from "svgo";

/** Black as attribute or CSS value: keyword, hex with or without alpha, rgb()/rgba(). */
const BLACK =
  /^(?:black|#000|#000f|#000000|#000000ff|rgba?\(\s*0+%?\s*,\s*0+%?\s*,\s*0+%?\s*(?:,\s*(?:1|1\.0*|100%)\s*)?\))$/i;

const COLOR_PROPERTIES = ["fill", "stroke", "stop-color", "flood-color", "lighting-color", "color"];

/** A color declaration in a style attribute or <style> element, e.g. "fill: #000". */
const COLOR_DECLARATION = new RegExp(
  `(^|[;{\\s])((?:${COLOR_PROPERTIES.join("|")})\\s*:\\s*)([^;}!]+?)(?=\\s*(?:!important\\s*)?(?:;|}|$))`,
  "gi",
);

/** Elements that are drawn with the fill color; without a fill they are black. */
const FILLED_ELEMENTS = new Set(["path", "rect", "circle", "ellipse", "polygon", "polyline", "text", "use"]);

/** In masks black means "hidden" and clip paths ignore colors, so their content stays as it is. */
const KEEP_CONTENT = new Set(["mask", "clipPath"]);

/** Content of these is only drawn through <use>, which gets the default fill instead. */
const REFERENCED_CONTENT = new Set(["defs", "symbol"]);

export function isBlack(value) {
  return BLACK.test(String(value).trim());
}

function replaceBlackDeclarations(css) {
  return css.replace(COLOR_DECLARATION, (match, before, property, value) =>
    isBlack(value) ? `${before}${property}currentColor` : match,
  );
}

function hasOwnFill(node) {
  return node.attributes.fill !== undefined || /(^|;)\s*fill\s*:/i.test(node.attributes.style ?? "");
}

function convertBlack(node) {
  for (const name of COLOR_PROPERTIES) {
    if (node.attributes[name] !== undefined && isBlack(node.attributes[name])) {
      node.attributes[name] = "currentColor";
    }
  }
  if (node.attributes.style) node.attributes.style = replaceBlackDeclarations(node.attributes.style);
  if (node.name === "style") {
    for (const child of node.children) {
      if (child.type === "text" || child.type === "cdata") child.value = replaceBlackDeclarations(child.value);
    }
  }
}

/** svgo plugin that turns black (explicit or as the default fill) into currentColor. */
export const blackToCurrentColorPlugin = {
  name: "blackToCurrentColor",
  fn: () => {
    // One entry per open element, inherited by its children.
    const stack = [];
    return {
      element: {
        enter(node) {
          const parent = stack.at(-1) ?? { fillSet: false, keep: false, referenced: false };
          const keep = parent.keep || KEEP_CONTENT.has(node.name);
          const referenced = parent.referenced || REFERENCED_CONTENT.has(node.name);
          const fillSet = parent.fillSet || hasOwnFill(node);
          if (!keep) {
            convertBlack(node);
            // A class may set the fill through CSS, so only elements without one get the default.
            if (FILLED_ELEMENTS.has(node.name) && !fillSet && !referenced && node.attributes.class === undefined) {
              node.attributes.fill = "currentColor";
            }
          }
          stack.push({ fillSet, keep, referenced });
        },
        exit() {
          stack.pop();
        },
      },
    };
  },
};

/** Applies the plugin to an SVG text; returns the text unchanged if it cannot be parsed. */
export function blackToCurrentColor(svgText) {
  try {
    // svgo returns an empty string for some invalid input instead of throwing.
    return optimize(svgText, { plugins: [blackToCurrentColorPlugin] }).data || svgText;
  } catch {
    return svgText;
  }
}
