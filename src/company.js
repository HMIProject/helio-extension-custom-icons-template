// The extension details: company domain (required), display name and version, and everything derived from them.
import punycode from "punycode";
import { UserError } from "./errors.js";

const DOMAIN_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
export const DEFAULT_VERSION = "1.0.0";
const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const DOMAIN_EXAMPLE = '"my-company.com"';

/** "müller.de" -> "xn--mller-kva.de"; returns "" if the browser rejects the domain. */
function domainToAscii(domain) {
  try {
    return new URL(`http://${domain}`).hostname;
  } catch {
    return "";
  }
}

/**
 * Turns user input into a plain domain:
 * " https://www.HMI-Project.com/de " -> "hmi-project.com",
 * "müller.de" -> "xn--mller-kva.de" (internationalized domains in ASCII form).
 * Throws an Error with a readable message if it is not a domain.
 */
export function normalizeDomain(input) {
  let value = String(input ?? "")
    .trim()
    .toLowerCase();
  if (!value) {
    throw new UserError(`Please enter your company's domain, e.g. ${DOMAIN_EXAMPLE}.`);
  }
  value = value
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, "") // scheme
    .split(/[/?#]/)[0] // path, query, fragment
    .replace(/^.*@/, "") // user info
    .replace(/:\d+$/, "") // port
    .replace(/\.$/, "") // trailing dot
    .replace(/^www\./, "");

  const ascii = domainToAscii(value);
  const labels = ascii.split(".");
  const valid =
    ascii.length > 0 &&
    ascii.length <= 253 &&
    labels.length >= 2 &&
    labels.every((label) => DOMAIN_LABEL_PATTERN.test(label)) &&
    !/^\d+$/.test(labels.at(-1)); // rejects IP addresses
  if (!valid) {
    throw new UserError(
      `"${String(input).trim()}" is not a valid domain. Enter your company's domain, e.g. ${DOMAIN_EXAMPLE}.`,
    );
  }
  return ascii;
}

/** "hmi-project.com" -> "com.hmi-project.custom-icons" (reverse domain notation) */
function toNamespace(companyDomain) {
  return `${companyDomain.split(".").reverse().join(".")}.custom-icons`;
}

/** Domain without its last part, used in file names: "hmi-project.com" -> "hmi-project", "mueller.co.uk" -> "mueller-co" */
function toFileSlug(companyDomain) {
  return companyDomain.split(".").slice(0, -1).join("-");
}

/** Optional display name; returns "" when none is set. */
function validateDisplayName(displayName) {
  const name = String(displayName ?? "").trim();
  if (name.length > 100) {
    throw new UserError("The display name must not be longer than 100 characters.");
  }
  return name;
}

/** HELIO requires MAJOR.MINOR.PATCH; an empty version becomes the default. */
function validateVersion(version) {
  const value = String(version ?? "").trim() || DEFAULT_VERSION;
  if (!VERSION_PATTERN.test(value)) {
    throw new UserError(`"${value}" is not a valid version. Enter three numbers, e.g. "1.2.0".`);
  }
  return value;
}

/**
 * All values derived from the company domain, the optional display name and the version.
 * `companyName` is what HELIO shows (icon category, extension name): the
 * display name if set, otherwise the domain.
 */
export function deriveCompany({ companyDomain, displayName, version } = {}) {
  const domain = normalizeDomain(companyDomain);
  const name = validateDisplayName(displayName);
  return {
    companyDomain: domain,
    displayName: name,
    companyName: name || punycode.toUnicode(domain),
    companySlug: toFileSlug(domain),
    namespace: toNamespace(domain),
    version: validateVersion(version),
  };
}
