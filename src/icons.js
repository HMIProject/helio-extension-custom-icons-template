// The icon list. Icons are kept in a Map: file name -> SVG text. The functions
// that change icons change the given map; app.js saves it afterwards.
import { UserError } from "./errors.js";
import { blackToCurrentColor } from "./svg-colors.js";

const MAX_SVG_BYTES = 1024 * 1024;
const MAX_SVG_LABEL = `${MAX_SVG_BYTES / 1024 / 1024} MB`;
/** Characters allowed in icon names (= SVG file names without extension). */
const NAME_CHARS = "A-Za-z0-9 _-";
const ICON_NAME_PATTERN = new RegExp(`^[${NAME_CHARS}]+$`);
const INVALID_NAME_CHARS = new RegExp(`[^${NAME_CHARS}]+`, "g");

export function toPascalCase(value) {
  const cleaned = value
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");

  if (!cleaned) return "Icon";
  if (/^[0-9]/.test(cleaned)) return `Icon${cleaned}`;
  return cleaned;
}

function stripSvgExtension(fileName) {
  return fileName.replace(/\.svg$/i, "");
}

/**
 * The name HELIO uses for an icon: "arrow-left.svg" -> "ArrowLeft". HELIO projects
 * reference icons by this name, so the rule must not change.
 */
function iconNameOf(fileName) {
  return toPascalCase(stripSvgExtension(fileName));
}

/** `{ fileName, iconName }` for all icons, sorted by file name. */
export function iconEntries(icons) {
  return [...icons.keys()]
    .sort((a, b) => a.localeCompare(b))
    .map((fileName) => ({ fileName, iconName: iconNameOf(fileName) }));
}

/** Maps icon name -> file name. Icon names are unique, see planUpload and renameIcon. */
function iconNameIndex(icons) {
  return new Map([...icons.keys()].map((fileName) => [iconNameOf(fileName), fileName]));
}

/** Checks a user-supplied icon name (without extension) and returns it trimmed. */
function validateName(name) {
  const trimmed = stripSvgExtension(String(name ?? "").trim());
  if (!trimmed) throw new UserError("Please enter a name for the icon.");
  if (trimmed.length > 100) throw new UserError("The icon name must not be longer than 100 characters.");
  if (!ICON_NAME_PATTERN.test(trimmed)) {
    throw new UserError("The icon name may only contain letters, digits, spaces, '-' and '_'.");
  }
  return trimmed;
}

function assertExists(icons, fileName) {
  if (!icons.has(fileName)) throw new UserError(`Icon "${fileName}" not found.`);
}

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

// Optional prolog (BOM, XML declaration, comments, doctype), then the opening
// <svg …> tag. Attribute values are matched as quoted strings so a ">" inside
// a value does not end the tag early.
const ROOT_TAG_PATTERN =
  /^(\uFEFF?(?:\s|<\?xml[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)*)<svg((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)(\s*\/?>)/i;

/**
 * Validates an uploaded SVG and returns it ready to be stored: with
 * xmlns="http://www.w3.org/2000/svg" on the root element if it had no default
 * namespace. Browsers need it to render an SVG loaded as a file (e.g. via
 * <img>); without it they treat the tags as unknown XML.
 */
function prepareSvg(svgText) {
  const text = String(svgText ?? "");
  if (new TextEncoder().encode(text).length > MAX_SVG_BYTES) {
    throw new UserError(`The SVG file is larger than ${MAX_SVG_LABEL}.`);
  }
  if (!ROOT_TAG_PATTERN.test(text) || !/<\/svg>\s*$/i.test(text)) {
    throw new UserError("The file is not a valid SVG (missing <svg> root element).");
  }
  return ensureSvgNamespace(text);
}

/** Adds the SVG namespace to the root element if it has no default namespace. */
export function ensureSvgNamespace(svgText) {
  const match = svgText.match(ROOT_TAG_PATTERN);
  if (!match) return svgText;
  const [whole, prolog, attributes, end] = match;
  // Only the default namespace counts; prefixed ones like xmlns:xlink do not.
  if (/(^|\s)xmlns\s*=/.test(attributes)) return svgText;
  return `${prolog}<svg xmlns="${SVG_NAMESPACE}"${attributes}${end}${svgText.slice(whole.length)}`;
}

/** Whether the built icon takes on the text color; with `blackAsCurrentColor` black counts as well. */
export function usesCurrentColor(svgText, { blackAsCurrentColor = false } = {}) {
  return /currentColor/i.test(blackAsCurrentColor ? blackToCurrentColor(svgText) : svgText);
}

/** Results of usesCurrentColor from the last listIcons call, so unchanged icons are not checked again. */
let colorCache = new Map();

/** Lists all icons with `fileName`, `iconName`, `svg` and `usesCurrentColor`, sorted by file name. */
export function listIcons(icons, { blackAsCurrentColor = false } = {}) {
  const nextCache = new Map();
  const list = iconEntries(icons).map((entry) => {
    const svg = icons.get(entry.fileName);
    const cacheKey = `${blackAsCurrentColor}:${svg}`;
    const currentColor = colorCache.get(cacheKey) ?? usesCurrentColor(svg, { blackAsCurrentColor });
    nextCache.set(cacheKey, currentColor);
    return { ...entry, svg, usesCurrentColor: currentColor };
  });
  colorCache = nextCache;
  return list;
}

/** "my icon (1).svg" -> "my icon -1-" -> "my icon -1": only characters allowed in icon names. */
export function nameFromFileName(fileName) {
  const base = stripSvgExtension(
    String(fileName ?? "")
      .split(/[/\\]/)
      .at(-1),
  );
  return base.replace(INVALID_NAME_CHARS, "-").replace(/^-+|-+$/g, "") || "icon";
}

/**
 * Decides for each uploaded file what would happen, without changing anything:
 * - "add":       no icon with this name exists yet
 * - "replace":   an icon with the same name exists and its content differs
 *                (the existing file name is kept, so HELIO references stay valid)
 * - "unchanged": an icon with the same name and identical content exists
 * - "error":     the file is invalid; `error` says why
 *
 * Names are matched by their icon name, so "lock.svg" replaces "Lock.svg".
 * `files` is a list of `{ name, svg }` where `name` is the uploaded file name.
 */
export function planUpload(files, icons) {
  const existing = iconNameIndex(icons);
  const seen = new Map();

  return files.map(({ name, svg } = {}) => {
    const source = String(name ?? "");
    try {
      const validName = validateName(nameFromFileName(source));
      const content = prepareSvg(svg);
      const iconName = toPascalCase(validName);
      if (seen.has(iconName)) {
        throw new UserError(
          `"${seen.get(iconName)}" in this selection already results in the icon name "${iconName}".`,
        );
      }
      seen.set(iconName, source);

      const target = existing.get(iconName);
      if (!target) return { source, action: "add", fileName: `${validName}.svg`, content };
      return { source, action: icons.get(target) === content ? "unchanged" : "replace", fileName: target, content };
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      return { source, action: "error", error: error.message };
    }
  });
}

/** Applies an upload as described by planUpload and returns the results (without file contents). */
export function applyUpload(files, icons) {
  return planUpload(files, icons).map(({ content, ...result }) => {
    if (result.action === "add" || result.action === "replace") icons.set(result.fileName, content);
    return result;
  });
}

/** Replaces the content of an existing icon; its name stays the same. Returns whether it changed. */
export function replaceIcon(fileName, svgText, icons) {
  assertExists(icons, fileName);
  const content = prepareSvg(svgText);
  const changed = icons.get(fileName) !== content;
  icons.set(fileName, content);
  return changed;
}

/** Renames an icon and returns its new file name. */
export function renameIcon(fileName, newName, icons) {
  assertExists(icons, fileName);
  const newFileName = `${validateName(newName)}.svg`;
  const iconName = iconNameOf(newFileName);
  const clash = iconNameIndex(icons).get(iconName);
  if (clash && clash !== fileName) {
    throw new UserError(`An icon named "${iconName}" already exists (${clash}).`);
  }
  const svg = icons.get(fileName);
  icons.delete(fileName);
  icons.set(newFileName, svg);
  return newFileName;
}
