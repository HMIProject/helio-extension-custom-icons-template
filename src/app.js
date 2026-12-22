// The page itself. Everything runs in the browser: icons and settings are kept
// in IndexedDB (storage.js) and the extension is built here (extension.js).
import { DEFAULT_VERSION, deriveCompany } from "./company.js";
import { UserError } from "./errors.js";
import { buildExtension } from "./extension.js";
import { applyUpload, listIcons, planUpload, renameIcon, replaceIcon } from "./icons.js";
import { loadAll, onExternalChange, openStorage, saveIcons, saveSettings } from "./storage.js";

const $ = (selector) => document.querySelector(selector);

/** Saved icons: file name -> SVG text. Only changed through changeIcons(). */
let iconFiles = new Map();
/** Saved settings: companyDomain, displayName, version, blackAsCurrentColor. */
let settings = {};
/** The icon list derived from iconFiles, see listIcons(). */
let icons = [];
/** Current value of the filter menu: "all", "changed" or "fixed". */
let iconFilter = "all";

// ---------------------------------------------------------------------------
// Saved data

/** The last save or reload. Each one waits for the one before, so none overwrites another. */
let pending = Promise.resolve();

function enqueue(task) {
  const result = pending.then(task);
  pending = result.catch(() => {});
  return result;
}

/** Applies `change` to a copy of the icons and saves it. If saving fails, nothing changes. */
function changeIcons(change) {
  return enqueue(async () => {
    const next = new Map(iconFiles);
    const result = change(next);
    await saveIcons(iconFiles, next);
    iconFiles = next;
    return result;
  });
}

function changeSettings(changes) {
  return enqueue(async () => {
    await saveSettings(changes);
    settings = { ...settings, ...changes };
  });
}

/** Reads everything from the browser's storage and shows it. */
function loadSaved() {
  return enqueue(async () => {
    // Keep what the user is typing when another tab saved something.
    const keepInput = companyChanged();
    const saved = await loadAll();
    iconFiles = saved.icons;
    settings = saved.settings;
    renderCompany({ keepInput });
    $("#black-as-current-color").checked = settings.blackAsCurrentColor === true;
    refreshIcons();
  });
}

// ---------------------------------------------------------------------------
// Helpers

function setStatus(element, message, kind = "") {
  element.textContent = message;
  element.classList.remove("error", "success");
  if (kind) element.classList.add(kind);
}

/** Replaces the children of `list` with one <li> per text. */
function fillList(list, texts) {
  const fragment = document.createDocumentFragment();
  for (const text of texts) {
    const li = document.createElement("li");
    li.textContent = text;
    fragment.append(li);
  }
  list.replaceChildren(fragment);
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

const naturalOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Opens a <dialog method="dialog">; resolves to true if it was closed with the "confirm" button. */
function openDialog(dialog) {
  dialog.returnValue = "cancel";
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "confirm"), { once: true });
  });
}

// ---------------------------------------------------------------------------
// Menus (filter and upload): a <details> with a list of buttons. A menu closes
// after choosing an entry, on a click outside and on Escape.

for (const menu of document.querySelectorAll(".menu-button")) {
  menu.querySelector(".menu").addEventListener("click", (event) => {
    if (event.target.closest(".menu-item")) menu.open = false;
  });
  menu.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && menu.open) {
      menu.open = false;
      menu.querySelector("summary").focus();
    }
  });
}
document.addEventListener("click", (event) => {
  for (const menu of document.querySelectorAll(".menu-button[open]")) {
    if (!menu.contains(event.target)) menu.open = false;
  }
});

// ---------------------------------------------------------------------------
// Company

/** The company derived from the saved settings, or null if no domain is saved yet. */
let savedCompany = null;

function renderCompany({ keepInput = false } = {}) {
  savedCompany = settings.companyDomain ? deriveCompany(settings) : null;
  if (!keepInput) {
    $("#company-domain").value = savedCompany?.companyDomain ?? "";
    $("#display-name").value = savedCompany?.displayName ?? "";
    $("#extension-version").value = savedCompany?.version ?? DEFAULT_VERSION;
  }
  updateSaveButton();
}

/** True while the company form differs from the saved state. */
function companyChanged() {
  return (
    $("#company-domain").value.trim() !== (savedCompany?.companyDomain ?? "") ||
    $("#display-name").value.trim() !== (savedCompany?.displayName ?? "") ||
    $("#extension-version").value.trim() !== (savedCompany?.version ?? DEFAULT_VERSION)
  );
}

/** Save is only enabled with unsaved changes; the download then waits for them. */
function updateSaveButton() {
  $("#company-save").disabled = !companyChanged();
  updateDownloadButton();
}

$("#company-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const status = $("#company-status");
  try {
    const company = deriveCompany({
      companyDomain: $("#company-domain").value,
      displayName: $("#display-name").value,
      version: $("#extension-version").value,
    });
    // Only warn when a namespace already exists and would change.
    if (savedCompany && company.namespace !== savedCompany.namespace) {
      if (!(await openDialog($("#company-dialog")))) return;
    }
    setStatus(status, "");
    const { companyDomain, displayName, version } = company;
    await changeSettings({ companyDomain, displayName, version });
    renderCompany();
  } catch (error) {
    setStatus(status, error.message, "error");
  }
});

for (const button of document.querySelectorAll(".help-button")) {
  button.addEventListener("click", () => document.getElementById(button.dataset.dialog).showModal());
}

$("#company-form").addEventListener("input", () => {
  setStatus($("#company-status"), "");
  updateSaveButton();
});

// ---------------------------------------------------------------------------
// Icons

/** Number of cards rendered at once; more are added with "Show more". */
const PAGE_SIZE = 240;

/** File names added or replaced by the most recent upload or replace. */
let lastChanges = new Set();
let visibleCount = PAGE_SIZE;
let uploadRunning = false;

/**
 * Selected file names. Kept independent of the rendered cards, so "select all"
 * also covers icons behind "Show more" and the selection survives searching.
 */
const selection = new Set();
/** Icons matching the current search/filter, in display order. */
let currentMatches = [];
/** Index in currentMatches of the last clicked checkbox, for shift-click ranges. */
let lastSelectedIndex = null;

const grid = $("#icon-grid");

function baseName(fileName) {
  return fileName.replace(/\.svg$/i, "");
}

/** Preview as a data URL. Browsers neither run scripts nor load external files in SVGs shown as <img>. */
function iconUrl(icon) {
  return `data:image/svg+xml,${encodeURIComponent(icon.svg)}`;
}

function filteredIcons() {
  const query = $("#icon-search").value.trim().toLowerCase();
  return icons.filter((icon) => {
    if (iconFilter === "changed" && !lastChanges.has(icon.fileName)) return false;
    if (iconFilter === "fixed" && icon.usesCurrentColor) return false;
    return !query || icon.fileName.toLowerCase().includes(query) || icon.iconName.toLowerCase().includes(query);
  });
}

function createCard(icon) {
  const card = $("#icon-template").content.firstElementChild.cloneNode(true);
  card.dataset.file = icon.fileName;
  card.querySelector("img").src = iconUrl(icon);
  card.querySelector(".icon-name").value = baseName(icon.fileName);
  card.querySelector(".fixed-badge").hidden = icon.usesCurrentColor;
  const checkbox = card.querySelector(".select-icon");
  checkbox.checked = selection.has(icon.fileName);
  checkbox.setAttribute("aria-label", `Select ${baseName(icon.fileName)}`);
  card.querySelector(".replace").setAttribute("aria-label", `Replace ${baseName(icon.fileName)}`);
  card.querySelector(".delete").setAttribute("aria-label", `Delete ${baseName(icon.fileName)}`);
  card.classList.toggle("selected", checkbox.checked);
  return card;
}

/**
 * Renders the cards for the current search and filter. With `append`, only the
 * cards added by "Show more" are created; the existing ones stay as they are.
 */
function renderIcons({ append = false } = {}) {
  if (!append) {
    currentMatches = filteredIcons();
    // Indices shift with a new list, so a shift-click range would be wrong.
    lastSelectedIndex = null;
  }
  const matches = currentMatches;
  const from = append ? grid.children.length : 0;
  const fragment = document.createDocumentFragment();
  for (const icon of matches.slice(from, visibleCount)) fragment.append(createCard(icon));
  if (append) grid.append(fragment);
  else grid.replaceChildren(fragment);

  const shown = Math.min(visibleCount, matches.length);
  const filtered = matches.length !== icons.length;
  $("#icon-count").textContent = filtered ? `(${matches.length} of ${icons.length})` : `(${icons.length})`;
  $("#icons-empty").hidden = icons.length > 0;
  $("#icons-no-match").hidden = icons.length === 0 || matches.length > 0;
  $("#show-more-wrapper").hidden = shown >= matches.length;
  $("#show-more-info").textContent = `Showing ${shown} of ${matches.length}`;
  $("#show-more").textContent = `Show ${Math.min(PAGE_SIZE, matches.length - shown)} more`;
  updateDownloadButton();
  updateSelectionBar();
}

/** Updates the list after icons or settings changed. */
function refreshIcons() {
  icons = listIcons(iconFiles, settings);
  // Forget changes and selections for icons that no longer exist.
  const existing = new Set(icons.map((icon) => icon.fileName));
  for (const fileName of lastChanges) if (!existing.has(fileName)) lastChanges.delete(fileName);
  for (const fileName of selection) if (!existing.has(fileName)) selection.delete(fileName);
  renderIcons();
}

// --- Selection --------------------------------------------------------------

function updateSelectionBar() {
  const selectedMatches = currentMatches.filter((icon) => selection.has(icon.fileName)).length;
  const hidden = selection.size - selectedMatches;
  const filtered = currentMatches.length !== icons.length;

  $("#selection-bar").hidden = icons.length === 0;
  const selectAll = $("#select-all");
  selectAll.disabled = currentMatches.length === 0;
  selectAll.checked = currentMatches.length > 0 && selectedMatches === currentMatches.length;
  selectAll.indeterminate = selectedMatches > 0 && selectedMatches < currentMatches.length;
  $("#select-all-label").textContent = filtered
    ? `Select all ${currentMatches.length} matching`
    : `Select all ${currentMatches.length}`;

  $("#selection-info").textContent = selection.size
    ? `${selection.size} selected${hidden ? ` (${hidden} not shown by the current search or filter)` : ""}`
    : "";
  $("#clear-selection").hidden = selection.size === 0;
  // Bulk actions only appear while something is selected.
  const deleteButton = $("#delete-selected");
  deleteButton.hidden = selection.size === 0;
  deleteButton.textContent = `Delete ${plural(selection.size, "icon")}`;
}

/** Updates checkboxes of the rendered cards without rebuilding them. */
function syncCardSelection() {
  for (const card of grid.children) {
    const selected = selection.has(card.dataset.file);
    card.classList.toggle("selected", selected);
    card.querySelector(".select-icon").checked = selected;
  }
  updateSelectionBar();
}

function setSelected(fileNames, selected) {
  for (const fileName of fileNames) {
    if (selected) selection.add(fileName);
    else selection.delete(fileName);
  }
  syncCardSelection();
}

function clearSelection() {
  selection.clear();
  lastSelectedIndex = null;
  syncCardSelection();
}

$("#select-all").addEventListener("change", (event) => {
  setSelected(
    currentMatches.map((icon) => icon.fileName),
    event.target.checked,
  );
});
$("#clear-selection").addEventListener("click", clearSelection);
document.addEventListener("keydown", (event) => {
  const typing = event.target.closest?.("input:not([type=checkbox]), textarea");
  if (event.key === "Escape" && selection.size && !typing && !document.querySelector("dialog[open]")) clearSelection();
});

/** Asks for confirmation, then deletes the icons (used for one card and for the selection). */
async function deleteFiles(fileNames) {
  if (fileNames.length === 0) return;
  const sorted = [...fileNames].sort(naturalOrder.compare);
  const count = plural(sorted.length, "icon");
  $("#delete-dialog-title").textContent = sorted.length === 1 ? `Delete “${baseName(sorted[0])}”?` : `Delete ${count}?`;
  $("#delete-list-summary").textContent = `${count} will be deleted`;
  fillList($("#delete-list"), sorted.map(baseName));
  $("#delete-confirm").textContent = `Delete ${count}`;
  if (!(await openDialog($("#delete-dialog")))) return;

  const status = $("#icons-status");
  try {
    await changeIcons((files) => sorted.forEach((fileName) => files.delete(fileName)));
    // Also drops the deleted icons from the selection.
    refreshIcons();
    setStatus(status, `Deleted ${count}.`, "success");
  } catch (error) {
    setStatus(status, error.message, "error");
  }
}

$("#delete-selected").addEventListener("click", () => deleteFiles([...selection]));

// Search and filter start again at the first page.
function showFirstPage() {
  visibleCount = PAGE_SIZE;
  renderIcons();
}
let searchTimer;
$("#icon-search").addEventListener("input", () => {
  // Rendering is cheap, but debounce typing anyway.
  clearTimeout(searchTimer);
  searchTimer = setTimeout(showFirstPage, 120);
});
for (const item of $("#filter-menu").querySelectorAll(".menu-item")) {
  item.addEventListener("click", () => {
    iconFilter = item.dataset.filter;
    for (const other of $("#filter-menu").querySelectorAll(".menu-item")) {
      other.setAttribute("aria-pressed", String(other === item));
    }
    $("#filter-label").textContent = item.textContent;
    showFirstPage();
  });
}
$("#show-more").addEventListener("click", () => {
  visibleCount += PAGE_SIZE;
  renderIcons({ append: true });
});

// --- Card actions (one set of listeners for all cards) ---------------------

async function renameFromInput(input) {
  const fileName = input.closest(".icon-card").dataset.file;
  const oldName = baseName(fileName);
  const newName = input.value.trim();
  if (!newName || newName === oldName) {
    input.value = oldName;
    return;
  }
  try {
    const newFileName = await changeIcons((files) => renameIcon(fileName, newName, files));
    if (lastChanges.delete(fileName)) lastChanges.add(newFileName);
    setStatus($("#icons-status"), `Renamed to “${newName}”.`, "success");
    refreshIcons();
  } catch (error) {
    input.value = oldName;
    setStatus($("#icons-status"), error.message, "error");
  }
}

grid.addEventListener("submit", (event) => {
  event.preventDefault();
  event.target.querySelector(".icon-name")?.blur();
});
grid.addEventListener("focusout", (event) => {
  if (event.target.matches(".icon-name")) renameFromInput(event.target);
});
grid.addEventListener("keydown", (event) => {
  if (event.target.matches(".icon-name") && event.key === "Escape") {
    event.target.value = baseName(event.target.closest(".icon-card").dataset.file);
    event.target.blur();
  }
});

let replaceTarget = null;

grid.addEventListener("click", async (event) => {
  const card = event.target.closest(".icon-card");
  if (!card) return;
  const fileName = card.dataset.file;

  if (event.target.matches(".select-icon")) {
    // The browser already toggled the checkbox; its new state applies to the whole range.
    const index = currentMatches.findIndex((icon) => icon.fileName === fileName);
    const range =
      event.shiftKey && lastSelectedIndex !== null
        ? currentMatches.slice(Math.min(lastSelectedIndex, index), Math.max(lastSelectedIndex, index) + 1)
        : [currentMatches[index]];
    setSelected(
      range.map((icon) => icon.fileName),
      event.target.checked,
    );
    lastSelectedIndex = index;
    return;
  }

  if (event.target.closest(".replace")) {
    replaceTarget = fileName;
    $("#replace-input").click();
    return;
  }

  if (event.target.closest(".delete")) deleteFiles([fileName]);
});

$("#replace-input").addEventListener("change", async (event) => {
  const [file] = event.target.files;
  event.target.value = "";
  const fileName = replaceTarget;
  replaceTarget = null;
  if (!file || !fileName || !iconFiles.has(fileName)) return;
  const status = $("#icons-status");
  try {
    const svg = await file.text();
    const changed = await changeIcons((files) => replaceIcon(fileName, svg, files));
    if (changed) lastChanges.add(fileName);
    refreshIcons();
    if (changed) {
      setStatus(status, `Replaced “${baseName(fileName)}” with ${file.name}.`, "success");
    } else {
      setStatus(status, `“${baseName(fileName)}” is unchanged: ${file.name} has the same content.`);
    }
  } catch (error) {
    setStatus(status, `${file.name}: ${error.message}`, "error");
  }
});

// --- Adding files: collect -> plan -> review -> apply ----------------------

function isSvgFile(file) {
  return /\.svg$/i.test(file.name) || file.type === "image/svg+xml";
}

/** Reads all files from a dropped folder (and its subfolders). */
async function filesFromEntry(entry) {
  if (entry.isFile) {
    return new Promise((resolve) =>
      entry.file(
        (file) => resolve([file]),
        () => resolve([]),
      ),
    );
  }
  if (!entry.isDirectory) return [];
  const reader = entry.createReader();
  const entries = [];
  // readEntries returns results in chunks; call it until it returns nothing.
  for (;;) {
    const chunk = await new Promise((resolve) => reader.readEntries(resolve, () => resolve([])));
    if (chunk.length === 0) break;
    entries.push(...chunk);
  }
  const nested = await Promise.all(entries.map(filesFromEntry));
  return nested.flat();
}

async function filesFromDrop(dataTransfer) {
  const entries = [...dataTransfer.items].map((item) => item.webkitGetAsEntry?.()).filter(Boolean);
  if (entries.length === 0) return [...dataTransfer.files];
  return (await Promise.all(entries.map(filesFromEntry))).flat();
}

function groupResults(results) {
  const groups = { add: [], replace: [], unchanged: [], error: [] };
  for (const result of results) groups[result.action].push(result);
  return groups;
}

/** Upload result types in display order, with their labels in the review dialog. */
const UPLOAD_ACTIONS = [
  { action: "replace", group: "Replace", chip: (count) => `${count} to replace` },
  { action: "add", group: "New", chip: (count) => `${count} new` },
  { action: "error", group: "Errors (skipped)", chip: (count) => plural(count, "error") },
  { action: "unchanged", group: "Unchanged (skipped)", chip: (count) => `${count} unchanged`, collapsed: true },
];

function describeResult(result) {
  if (result.action === "error") return `${result.source}: ${result.error}`;
  const target = baseName(result.fileName);
  // Show the mapping when the uploaded file name differs from the icon file.
  return result.source.toLowerCase() === result.fileName.toLowerCase() ? target : `${target}  ←  ${result.source}`;
}

/** Shows the review dialog; resolves to true if the user confirms. */
function reviewUpload(groups) {
  const dialog = $("#upload-dialog");
  const toSave = groups.add.length + groups.replace.length;

  $("#upload-summary").textContent =
    toSave > 0
      ? `${plural(toSave, "icon")} will be saved. Please check the changes:`
      : "Nothing to save. None of the files would change an icon.";

  const chips = document.createDocumentFragment();
  const sections = document.createDocumentFragment();
  for (const { action, group, chip, collapsed } of UPLOAD_ACTIONS) {
    const items = groups[action];
    if (items.length === 0) continue;

    const chipItem = document.createElement("li");
    chipItem.className = `chip chip-${action}`;
    chipItem.textContent = chip(items.length);
    chips.append(chipItem);

    const details = document.createElement("details");
    details.className = `list-group group-${action}`;
    details.open = !collapsed;
    const summary = document.createElement("summary");
    summary.textContent = `${group} (${items.length})`;
    const list = document.createElement("ul");
    const sorted = [...items].sort((a, b) => naturalOrder.compare(a.fileName ?? a.source, b.fileName ?? b.source));
    fillList(list, sorted.map(describeResult));
    details.append(summary, list);
    sections.append(details);
  }
  $("#upload-chips").replaceChildren(chips);
  $("#upload-groups").replaceChildren(sections);

  $("#upload-replace-note").hidden = groups.replace.length === 0;
  const confirmButton = $("#upload-confirm");
  confirmButton.hidden = toSave === 0;
  confirmButton.textContent = groups.replace.length
    ? `Save ${plural(toSave, "icon")} (${groups.replace.length} replaced)`
    : `Add ${plural(toSave, "icon")}`;
  dialog.querySelector('button[value="cancel"]').textContent = toSave === 0 ? "Close" : "Cancel";
  return openDialog(dialog);
}

function setUploadBusy(busy) {
  uploadRunning = busy;
  if (busy) $("#upload-menu").open = false;
  document.querySelectorAll(".upload-input").forEach((input) => (input.disabled = busy));
  document.querySelectorAll(".upload-button").forEach((label) => label.classList.toggle("disabled", busy));
  $("#drop-zone").classList.toggle("disabled", busy);
}

async function uploadFiles(fileList) {
  const status = $("#icons-status");
  if (uploadRunning) {
    setStatus(status, "Files are already being added.", "error");
    return;
  }
  const svgFiles = [...fileList].filter(isSvgFile);
  if (svgFiles.length === 0) {
    setStatus(status, "No SVG files found. Please choose .svg files or a folder that contains them.", "error");
    return;
  }

  setUploadBusy(true);
  try {
    setStatus(status, `Reading ${plural(svgFiles.length, "file")} …`);
    const files = await Promise.all(svgFiles.map(async (file) => ({ name: file.name, svg: await file.text() })));

    const groups = groupResults(planUpload(files, iconFiles));
    const toSave = groups.add.length + groups.replace.length;

    // Only new icons and no problems: nothing to review, just add them.
    const needsReview = groups.replace.length > 0 || groups.error.length > 0 || toSave === 0;
    // With nothing to save the dialog only offers "Close", so it never confirms.
    if (needsReview && !(await reviewUpload(groups))) {
      setStatus(status, toSave === 0 ? "Nothing changed." : "Cancelled. Nothing was changed.");
      return;
    }

    const done = groupResults(await changeIcons((iconMap) => applyUpload(files, iconMap)));

    lastChanges = new Set([...done.add, ...done.replace].map((result) => result.fileName));
    refreshIcons();

    const parts = [];
    if (done.add.length) parts.push(`${done.add.length} added`);
    if (done.replace.length) parts.push(`${done.replace.length} replaced`);
    if (done.unchanged.length) parts.push(`${done.unchanged.length} unchanged`);
    if (done.error.length) parts.push(`${done.error.length} skipped`);
    setStatus(
      status,
      `${parts.join(", ")}.${lastChanges.size ? " Choose “Recently changed” to review them." : ""}`,
      "success",
    );
  } catch (error) {
    setStatus(status, error.message, "error");
  } finally {
    setUploadBusy(false);
  }
}

for (const item of $("#upload-menu").querySelectorAll(".menu-item")) {
  item.addEventListener("click", () => document.getElementById(item.dataset.input).click());
}

for (const id of ["#file-input", "#folder-input"]) {
  $(id).addEventListener("change", async (event) => {
    const files = [...event.target.files];
    event.target.value = "";
    await uploadFiles(files);
  });
}

const dropZone = $("#drop-zone");
for (const type of ["dragenter", "dragover"]) {
  dropZone.addEventListener(type, (event) => {
    event.preventDefault();
    dropZone.classList.add("active");
  });
}
for (const type of ["dragleave", "drop"]) {
  dropZone.addEventListener(type, () => dropZone.classList.remove("active"));
}
dropZone.addEventListener("drop", async (event) => {
  event.preventDefault();
  // Read the entries synchronously; dataTransfer is cleared after this handler.
  const files = filesFromDrop(event.dataTransfer);
  uploadFiles(await files);
});
// Keep files dropped outside the zone from opening in the browser.
window.addEventListener("dragover", (event) => event.preventDefault());
window.addEventListener("drop", (event) => event.preventDefault());

// ---------------------------------------------------------------------------
// Download

let downloadRunning = false;

/** The download builds with the saved settings, so it needs a valid, saved company and icons. */
function updateDownloadButton() {
  const button = $("#download-button");
  let reason = "";
  if (companyChanged()) reason = "Save your company settings first.";
  else if (!savedCompany) reason = "Enter a valid company domain first.";
  else if (icons.length === 0) reason = "Add icons first.";
  button.disabled = downloadRunning || reason !== "";
  $("#download-wrapper").title = reason;
}

/** Saves `blob` as a file via a temporary link. */
function saveBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Builds the extension with the saved settings and downloads the result.
$("#download-button").addEventListener("click", async () => {
  const button = $("#download-button");
  const status = $("#download-status");
  downloadRunning = true;
  button.disabled = true;
  button.textContent = "Building …";
  setStatus(status, "");
  try {
    const { fileName, code } = await buildExtension(iconFiles, savedCompany, {
      blackAsCurrentColor: settings.blackAsCurrentColor,
      onProgress: (done, total) => (button.textContent = `Building ${done} of ${total} …`),
    });
    saveBlob(new Blob([code], { type: "text/javascript" }), fileName);
  } catch (error) {
    if (!(error instanceof UserError)) console.error(error);
    setStatus(status, error.message, "error");
  } finally {
    downloadRunning = false;
    button.textContent = "Download extension";
    updateDownloadButton();
  }
});

// ---------------------------------------------------------------------------
// Configuration

// Saved right away; the icon list is updated because the setting changes which icons keep a fixed color.
$("#black-as-current-color").addEventListener("change", async (event) => {
  const checkbox = event.target;
  const status = $("#settings-status");
  setStatus(status, "");
  try {
    await changeSettings({ blackAsCurrentColor: checkbox.checked });
    refreshIcons();
  } catch (error) {
    checkbox.checked = !checkbox.checked;
    setStatus(status, error.message, "error");
  }
});

// ---------------------------------------------------------------------------
// Start

async function start() {
  const persistent = await openStorage();
  await loadSaved();
  $("#storage-warning").hidden = persistent;
  $("#black-as-current-color").disabled = false;
  document.querySelectorAll(".upload-input").forEach((input) => (input.disabled = false));
  if (persistent) onExternalChange(() => loadSaved().catch(showLoadError));
}

function showLoadError(error) {
  setStatus($("#icons-status"), `Your saved icons could not be loaded: ${error.message}`, "error");
}

start().catch(showLoadError);
