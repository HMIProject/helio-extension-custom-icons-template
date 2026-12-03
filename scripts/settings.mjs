// Build settings that are not derived from the company domain. They are
// stored in company.config.json next to the company settings.
import fs from "node:fs";
import { configFile, readConfigFile } from "./company.mjs";
import { UserError } from "./errors.mjs";

/** All settings with their defaults applied. */
export function readSettings(file = configFile) {
  const config = readConfigFile(file);
  return {
    // See scripts/svg-colors.mjs.
    blackAsCurrentColor: config.blackAsCurrentColor === true,
  };
}

/** Validates and writes the settings. Other keys already in the file are kept. */
export function writeSettings({ blackAsCurrentColor }, file = configFile) {
  if (typeof blackAsCurrentColor !== "boolean") {
    throw new UserError('"blackAsCurrentColor" must be true or false.');
  }
  const config = { ...readConfigFile(file), blackAsCurrentColor };
  fs.writeFileSync(file, JSON.stringify(config, null, 2) + "\n", "utf8");
  return readSettings(file);
}
