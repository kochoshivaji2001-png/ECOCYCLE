"use strict";

// Each saved report has its own key. Older recovery entries use the same namespace.
const entryPrefix = "ecocycle.recovery.v1.";
const dialog = document.getElementById("record-dialog");
const form = document.getElementById("record-form");
const notice = document.getElementById("notice");
const materials = new Set(Array.from(form.elements.material.options, option => option.value).filter(Boolean));
const sessionEntries = [];
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const weightFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

// Saved reports keep their original storage keys, including pre-dashboard entries.
const byId = id => document.getElementById(id);
const pickupStates = ["Pending", "Assigned", "In progress", "Collected"];
const filters = byId("report-filters");
const reportPreview = byId("report-preview");
let imageVersion = 0;

function parseEntry(raw, key) {
  try {
    const entry = JSON.parse(raw);
    if (!materials.has(entry?.material) || !Number.isFinite(entry.weight) ||
        entry.weight <= 0 || entry.weight > 1000000 || typeof entry.date !== "string" ||
        !Number.isFinite(Date.parse(entry.date))) return null;
    entry.outcome ??= "recovered";
    if (!["reported", "recovered"].includes(entry.outcome)) return null;
    entry.id = "ECO-" + key.slice(entryPrefix.length).toUpperCase();
    return entry;
  } catch {
    return null;
  }
}

function readEntries() {
  const entries = sessionEntries.slice();
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(entryPrefix)) continue;
      const entry = parseEntry(localStorage.getItem(key), key);
      if (entry) entries.push(entry);
    }
  } catch {
    notice.textContent = "Browser storage is unavailable. Reports last for this visit.";
  }
  return entries.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
}

function element(tag, content) {
  const node = document.createElement(tag);
  node.textContent = content;
  return node;
}

function reportRow(entry) {
  const row = document.createElement("tr");
  const values = [entry.id, entry.material, entry.site || "Unrecorded",
    weightFormat.format(entry.weight) + " kg", dateFormat.format(new Date(entry.date)), entry.pickup];
  const headings = ["Report ID", "Category", "Location", "Quantity", "Submitted", "Collection status"];
  values.forEach((value, i) => {
    const cell = element("td", value);
    cell.dataset.label = headings[i];
    row.append(cell);
  });
  if (entry.description || entry.reporter || entry.photo) {
    const detail = document.createElement("details");
    detail.append(element("summary", entry.id));
    if (entry.reporter) detail.append(element("p", entry.reporter));
    if (entry.description) detail.append(element("p", entry.description));
    if (typeof entry.photo === "string" && entry.photo.startsWith("data:image/jpeg;base64,")) {
      const photo = new Image();
      photo.alt = "Waste photo for " + entry.id;
      photo.loading = "lazy";
      photo.src = entry.photo;
      detail.append(photo);
    }
    row.firstElementChild.replaceChildren(detail);
  }
  return row;
}

function showReports(entries) {
  const search = byId("report-search").value.trim().toLowerCase();
  const category = byId("category-filter").value;
  const status = byId("status-filter").value;
  const matches = entries.filter(entry => {
    const terms = [entry.id, entry.site, entry.material, entry.description, entry.reporter].join(" ").toLowerCase();
    return terms.includes(search) && (!category || entry.material === category) &&
      (!status || entry.pickup === status);
  });
  byId("entries").replaceChildren(...matches.map(reportRow));
  document.querySelector(".report-table").hidden = matches.length === 0;
  byId("log-description").textContent = !entries.length
    ? "No waste reports yet. Select Report Waste to add the first one."
    : matches.length ? "" : "No matching reports. Try another search, category, or status.";
}

function reportsWithPickup() {
  const requests = new Map(trackerRecords("collection"));
  return readEntries().map(entry => {
    const request = requests.get(requestKey(entry.id));
    const step = request?.step ?? (entry.outcome === "recovered" ? 3 : 0);
    return { ...entry, pickup: pickupStates[step], collectedKg: request?.collectedKg };
  });
}

function renderDashboard() {
  const entries = reportsWithPickup();
  const reportIds = new Set(entries.map(entry => entry.id));
  const categories = new Set(entries.map(entry => entry.material));
  let total = 0;
  let recovered = 0;
  for (const entry of entries) {
    total += entry.weight;
    if (entry.outcome === "recovered") recovered += entry.weight;
  }
  for (const [, batch] of trackerRecords("batch")) {
    if (!reportIds.has(batch.reportId)) total += batch.weight;
    if (batch.step === 3) recovered += batch.yieldKg;
    categories.add(batch.material);
  }
  byId("stat-weight").textContent = weightFormat.format(total);
  byId("stat-recovered").textContent = weightFormat.format(recovered);
  byId("stat-rate").textContent = total ? Math.round(100 * recovered / total) : "0";
  byId("stat-types").textContent = categories.size;
  showReports(entries);
  renderWorkspace(entries, total, recovered);
}

for (const material of materials) byId("category-filter").add(new Option(material, material));
for (const status of pickupStates) byId("status-filter").add(new Option(status, status));
filters.addEventListener("submit", event => event.preventDefault());
filters.addEventListener("input", () => showReports(reportsWithPickup()));

// Store a small JPEG with the report to keep local image storage economical.
async function preparePhoto(file) {
  const image = new Image();
  const url = URL.createObjectURL(file);
  try {
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 640 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.72);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function previewReportPhoto() {
  const version = ++imageVersion;
  const input = byId("report-image");
  byId("remove-photo").hidden = !input.files.length;
  reportPreview.hidden = true;
  reportPreview.removeAttribute("src");
  input.setCustomValidity("");
  byId("report-feedback").textContent = "";
  byId("submit-report").disabled = Boolean(input.files.length);
  if (!input.files.length) return;
  try {
    const photo = await preparePhoto(input.files[0]);
    if (version !== imageVersion) return;
    reportPreview.src = photo;
    reportPreview.hidden = false;
  } catch {
    if (version !== imageVersion) return;
    input.setCustomValidity("Choose a readable image or remove this attachment.");
    byId("report-feedback").textContent = input.validationMessage;
  } finally {
    if (version === imageVersion) byId("submit-report").disabled = false;
  }
}

byId("report-image").addEventListener("change", previewReportPhoto);
byId("remove-photo").addEventListener("click", () => {
  byId("report-image").value = "";
  previewReportPhoto();
});
document.querySelectorAll("[data-record]").forEach(button => {
  button.addEventListener("click", () => dialog.showModal());
});
byId("cancel").addEventListener("click", () => dialog.close());
form.elements.description.addEventListener("input", () => form.elements.description.setCustomValidity(""));
form.addEventListener("submit", event => {
  event.preventDefault();
  if (byId("submit-report").disabled) return;
  const description = form.elements.description.value.trim();
  if (!description) {
    form.elements.description.setCustomValidity("Describe the waste you are reporting.");
    form.elements.description.reportValidity();
    return;
  }
  const suffix = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
  const entry = {
    id: "ECO-" + suffix.toUpperCase(),
    owner: DemoAccounts.current()?.email || "",
    reporter: form.elements.reporter.value.trim(),
    material: form.elements.material.value,
    weight: form.elements.weight.valueAsNumber,
    site: form.elements.site.value.trim(),
    description,
    photo: reportPreview.getAttribute("src") || "",
    outcome: form.elements.outcome.value,
    date: new Date().toISOString()
  };
  let confirmation = entry.id + " submitted and saved on this device.";
  try {
    localStorage.setItem(entryPrefix + suffix, JSON.stringify(entry));
  } catch (error) {
    if (error.name === "QuotaExceededError") {
      byId("report-feedback").textContent = "Device storage is full. Remove the photo or free space, then submit again.";
      return;
    }
    sessionEntries.push(entry);
    confirmation = entry.id + " submitted for this visit. Browser storage is unavailable.";
  }
  filters.reset();
  renderDashboard();
  notice.textContent = confirmation;
  form.reset();
  previewReportPhoto();
  dialog.close();
  location.hash = "dashboard";
  byId("dashboard").scrollIntoView();
});

// Navigation and section highlighting
const menu = document.getElementById("main-nav");
const menuToggle = document.querySelector(".menu-toggle");
const navLinks = Array.from(menu.querySelectorAll("a"));
const sections = Array.from(document.querySelectorAll("main > section[id], .role-workspace"));
const compactMenu = window.matchMedia("(max-width: 820px)");

function setMenu(open) {
  menu.classList.toggle("is-open", open);
  menu.inert = compactMenu.matches && !open;
  menuToggle.setAttribute("aria-expanded", String(open));
  menuToggle.setAttribute("aria-label", open ? "Close navigation" : "Open navigation");
}
menuToggle.addEventListener("click", () => setMenu(!menu.classList.contains("is-open")));
document.addEventListener("click", event => {
  if (!menuToggle.contains(event.target)) setMenu(false);
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && menu.classList.contains("is-open")) {
    setMenu(false);
    menuToggle.focus();
  }
});
compactMenu.addEventListener("change", () => setMenu(false));
setMenu(false);

function updateNavigation() {
  const atBottom = Math.ceil(window.scrollY + window.innerHeight) >= document.documentElement.scrollHeight;
  let current = sections[0];
  for (const section of sections) {
    if (section.hidden) continue;
    if (atBottom || section.getBoundingClientRect().top <= window.innerHeight * 0.3) current = section;
  }
  const activeId = current.id === "sorting-station" ? "innovations" : current.id;
  navLinks.forEach(link => {
    if (link.pathname === location.pathname && link.hash === "#" + activeId) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  });
}

window.addEventListener("scroll", updateNavigation, { passive: true });
window.addEventListener("resize", updateNavigation);
updateNavigation();

// Innovation tools share the material names already accepted by waste reports.
const demoMaterials = [...materials].filter(material => material !== "Other");
for (const id of ["photo-category", "batch-material"]) {
  document.getElementById(id).replaceChildren(...demoMaterials.map(name => new Option(name, name)));
}
document.querySelectorAll("[data-tool]").forEach(button => {
  button.addEventListener("click", () => {
    const tool = document.getElementById(button.dataset.tool);
    if (tool.id !== "identify-dialog") renderTracker(tool.id.split("-")[0]);
    tool.showModal();
  });
});
document.querySelectorAll(".tool-close").forEach(button => {
  button.addEventListener("click", () => button.closest("dialog").close());
});

// Lightweight visual heuristic for the identification demo.
const photoInput = document.getElementById("waste-photo");
const photoPreview = document.getElementById("photo-preview");
const photoStatus = document.getElementById("photo-status");
const identityForm = document.getElementById("identity-form");
let previewURL = "";
const guidance = {
  Plastic: "Empty the container and check which plastic types your local recycling service accepts.",
  Paper: "Keep clean, dry sheets and cardboard together. Separate food-soiled paper.",
  Metal: "Place empty food and drink cans in the metal stream accepted by your collector.",
  Glass: "Separate empty glass bottles and jars from ceramics and other glass items.",
  "Organic waste": "Put accepted food scraps and plant matter in the organics collection.",
  "E-waste": "Keep electronics separate and use a designated electronics collection point."
};
function showGuidance() {
  byId("sorting-guidance").textContent = guidance[byId("photo-category").value] || "Select a category for sorting guidance.";
}
byId("photo-category").addEventListener("change", showGuidance);

function suggestMaterial(image) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 32;
  const context = canvas.getContext("2d");
  context.drawImage(image, 0, 0, 32, 32);
  const { data } = context.getImageData(0, 0, 32, 32);
  const votes = new Map(demoMaterials.map(name => [name, 0]));
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const [r, g, b] = data.subarray(i, i + 3);
    const brightness = (r + g + b) / 3;
    const spread = Math.max(r, g, b) - Math.min(r, g, b);
    let material = "Plastic";
    if (brightness < 55) material = "E-waste";
    else if (spread < 30) material = brightness > 185 ? "Paper" : "Metal";
    else if (g > r && b > r && Math.abs(b - g) < 50) material = "Glass";
    else if (g > b && (g >= r || r - g < 60)) material = "Organic waste";
    votes.set(material, votes.get(material) + 1);
  }
  const [material, count] = [...votes].sort((a, b) => b[1] - a[1])[0];
  return count > 0 ? material : "";
}

function resetPhoto() {
  photoPreview.hidden = true;
  identityForm.hidden = true;
  photoPreview.removeAttribute("src");
  URL.revokeObjectURL(previewURL);
  previewURL = "";
  photoStatus.textContent = "";
}
photoInput.addEventListener("change", async () => {
  resetPhoto();
  const file = photoInput.files[0];
  if (!file) return;
  const url = URL.createObjectURL(file);
  previewURL = url;
  photoPreview.src = url;
  photoStatus.textContent = "Reading image…";
  try {
    await photoPreview.decode();
    if (url !== previewURL) return;
    const suggested = suggestMaterial(photoPreview);
    document.getElementById("photo-category").value = suggested;
    showGuidance();
    photoPreview.hidden = false;
    identityForm.hidden = false;
    photoStatus.textContent = suggested ? "Demo suggestion: " + suggested : "Choose the category for this image.";
  } catch {
    if (url === previewURL) {
      resetPhoto();
      photoStatus.textContent = "This image could not be read. Try a JPEG, PNG, or WebP image.";
    }
  }
});
document.getElementById("identify-dialog").addEventListener("close", () => {
  resetPhoto();
  photoInput.value = "";
});
identityForm.addEventListener("submit", event => {
  event.preventDefault();
  form.elements.material.value = document.getElementById("photo-category").value;
  byId("report-image").files = photoInput.files;
  previewReportPhoto();
  identityForm.closest("dialog").close();
  dialog.showModal();
  form.elements.weight.focus();
});

// One storage key per batch or request keeps unrelated records independent.
const toolPrefix = "ecocycle.tools.v1.";
const temporaryRecords = new Map();
const stages = {
  batch: ["Collected", "Segregated", "Recycling", "Recovered"],
  collection: ["Requested", "Assigned", "In progress", "Collected"]
};
const nextActions = {
  batch: ["Mark segregated", "Start recycling", "Record recovery"],
  collection: ["Assign worker", "Start pickup", "Complete pickup"]
};
const workers = ["Worker A", "Worker B", "Worker C"];
const resources = {
  "Paper": "Paper pulp", "Plastic": "Plastic flakes", "Metal": "Scrap metal",
  "Glass": "Glass cullet", "Organic waste": "Compost", "E-waste": "Reusable electronic components"
};

function trackerRecords(kind) {
  const prefix = toolPrefix + kind + ".";
  const records = new Map();
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix)) continue;
      try {
        const record = JSON.parse(localStorage.getItem(key));
        if (!record || !Number.isInteger(record.step) || !stages[kind][record.step]) continue;
        if (kind === "batch" && (!demoMaterials.includes(record.material) ||
            !Number.isFinite(record.weight) || record.weight <= 0 || record.weight > 1000000)) continue;
        if (kind === "batch" && record.step === 3 && (!Number.isFinite(record.yieldKg) ||
            record.yieldKg < 0 || record.yieldKg > record.weight)) continue;
        if (kind === "collection" && typeof record.site !== "string") continue;
        records.set(key, record);
      } catch { /* Skip a damaged record. */ }
    }
  } catch { /* Session-only records remain available when storage is disabled. */ }
  for (const [key, record] of temporaryRecords) {
    if (key.startsWith(prefix)) records.set(key, record);
  }
  return [...records].sort(([a], [b]) => b.localeCompare(a));
}

function requestKey(reportId) {
  return toolPrefix + "collection." + reportId;
}

// A pending report is also a collection request. Store only its progress updates.
function workflowRecords(kind) {
  const records = new Map(trackerRecords(kind));
  if (kind === "collection") {
    for (const entry of readEntries()) {
      const key = requestKey(entry.id);
      if (entry.outcome === "reported" && !records.has(key)) {
        records.set(key, { step: 0, site: entry.site || "Location unrecorded", reportId: entry.id, weight: entry.weight, details: entry.description });
      }
    }
  }
  return [...records];
}

function batchCandidates() {
  const linked = new Set(trackerRecords("batch").map(([, batch]) => batch.reportId));
  return reportsWithPickup().filter(entry => entry.pickup === "Collected" && entry.outcome === "reported" &&
    demoMaterials.includes(entry.material) && !linked.has(entry.id)).map(entry => ({
      ...entry, weight: Number.isFinite(entry.collectedKg) ? Math.min(entry.collectedKg, entry.weight) : entry.weight
    }));
}

function syncBatchFields() {
  const source = byId("batch-source").selectedOptions[0];
  const linked = Boolean(source?.value);
  byId("batch-material").disabled = linked;
  byId("batch-weight").readOnly = linked;
  if (linked) {
    byId("batch-material").value = source.dataset.material;
    byId("batch-weight").value = source.dataset.weight;
  }
}
byId("batch-source").addEventListener("change", syncBatchFields);

function refreshBatchSources() {
  const source = byId("batch-source");
  const previous = source.value;
  source.replaceChildren(new Option("New material intake", ""));
  for (const entry of batchCandidates()) {
    const option = new Option(entry.id + " · " + entry.material + " · " + entry.weight + " kg", entry.id);
    option.dataset.material = entry.material;
    option.dataset.weight = entry.weight;
    source.add(option);
  }
  source.value = previous;
  if (source.selectedIndex < 0) source.selectedIndex = 0;
  syncBatchFields();
}

function saveToolRecord(kind, record, key) {
  key ??= toolPrefix + kind + "." + Date.now() + "." + Math.random().toString(36).slice(2, 9);
  let message = stages[kind][record.step] + " · Saved on this device.";
  try {
    localStorage.setItem(key, JSON.stringify(record));
    temporaryRecords.delete(key);
  } catch {
    temporaryRecords.set(key, record);
    message = "Browser storage is unavailable. This update lasts for this visit.";
  }
  renderTracker(kind);
  renderDashboard();
  document.querySelector("#" + kind + "-dialog .tool-status").textContent = message;
}

function renderTracker(kind) {
  const list = document.getElementById(kind + "-list");
  const records = workflowRecords(kind);
  if (kind === "batch") refreshBatchSources();
  else {
    const completed = records.filter(([, record]) => record.step === 3).length;
    byId("collection-counts").textContent = (records.length - completed) + " pending · " + completed + " completed";
  }
  const rows = records.map(([key, record]) => trackerRow(kind, key, record));
  list.replaceChildren(...rows);
  if (!rows.length) {
    const empty = document.createElement("p");
    empty.textContent = kind === "batch" ? "No batches recorded yet." : "No collection requests yet.";
    list.append(empty);
  }
}

function trackerRow(kind, key, record, workspace = false) {
    const row = document.createElement("div");
    row.className = "tool-record";
    const title = document.createElement("strong");
    title.textContent = kind === "batch"
      ? record.material + " · " + weightFormat.format(record.weight) + " kg · Batch " + key.slice(-7).toUpperCase()
      : record.site;
    const status = document.createElement("p");
    status.textContent = stages[kind][record.step];
    if (record.worker) status.textContent += " · " + record.worker;
    if (Number.isFinite(record.collectedKg)) status.textContent += " · " + weightFormat.format(record.collectedKg) + " kg collected";
    if (kind === "batch" && record.step === 3) {
      status.textContent += " · " + weightFormat.format(record.yieldKg) + " kg of " + resources[record.material].toLowerCase();
    }
    row.append(title, status);
    if (record.reportId) row.append(element("p", record.reportId));
    if (record.details) row.append(element("p", record.details));
    if (record.step < 3) row.append(progressForm(kind, key, record, workspace));
    return row;
}

function progressForm(kind, key, record, workspace) {
  const progress = document.createElement("form");
  let field;
  let labelText;
  if (kind === "collection" && record.step === 0) {
    field = document.createElement("select");
    field.add(new Option("Choose a worker", ""));
    [...workers, ...DemoAccounts.collectors().map(profile => profile.email)].forEach(worker => field.add(new Option(worker, worker)));
    labelText = "Collection worker";
  } else if (kind === "batch" && record.step === 2) {
    field = document.createElement("input");
    field.type = "number";
    field.min = "0";
    field.max = String(record.weight);
    field.step = "0.01";
    labelText = "Recovered " + resources[record.material].toLowerCase() + " (kg)";
  } else if (kind === "collection" && record.step === 2) {
    field = document.createElement("input");
    field.type = "number";
    field.min = "0.01";
    field.max = String(record.weight || 1000000);
    field.step = "0.01";
    labelText = workspace ? "Collected quantity (kg)" : "Collected quantity (kg, optional)";
  }
  if (field) {
    field.id = key + (workspace ? "-workspace-value" : "-value");
    field.required = workspace || kind === "batch" || record.step === 0;
    const label = document.createElement("label");
    label.htmlFor = field.id;
    label.textContent = labelText;
    progress.append(label, field);
  }
  const action = document.createElement("button");
  action.type = "submit";
  action.className = "button secondary";
  action.textContent = nextActions[kind][record.step];
  progress.append(action);
  progress.addEventListener("submit", event => {
    event.preventDefault();
    const current = workflowRecords(kind).find(([id]) => id === key)?.[1];
    if (!current || current.step !== record.step) {
      renderTracker(kind);
      return;
    }
    if (kind === "collection" && record.step === 0) current.worker = field.value;
    if (kind === "collection" && record.step === 2 && field.value) current.collectedKg = field.valueAsNumber;
    if (field && kind === "batch") current.yieldKg = field.valueAsNumber;
    saveToolRecord(kind, { ...current, step: current.step + 1 }, key);
  });
  return progress;
}

document.getElementById("batch-form").addEventListener("submit", event => {
  event.preventDefault();
  const reportId = byId("batch-source").value;
  const source = reportId && batchCandidates().find(entry => entry.id === reportId);
  if (reportId && !source) {
    renderTracker("batch");
    document.querySelector("#batch-dialog .tool-status").textContent = "This report has already been processed. Choose another source.";
    return;
  }
  saveToolRecord("batch", {
    reportId,
    material: source ? source.material : byId("batch-material").value,
    weight: source ? source.weight : byId("batch-weight").valueAsNumber,
    step: 0
  }, reportId ? toolPrefix + "batch." + reportId : undefined);
  event.currentTarget.reset();
  syncBatchFields();
});
document.getElementById("collection-form").addEventListener("submit", event => {
  event.preventDefault();
  saveToolRecord("collection", { site: byId("bin-site").value.trim(), details: byId("complaint").value.trim(), step: 0 });
  event.currentTarget.reset();
});
window.addEventListener("storage", event => {
  if (event.key && !event.key.startsWith(entryPrefix) && !event.key.startsWith(toolPrefix) &&
      !event.key.startsWith(DemoAccounts.prefix) && event.key !== DemoAccounts.sessionKey) return;
  renderDashboard();
  for (const kind of Object.keys(stages)) if (byId(kind + "-dialog").open) renderTracker(kind);
});

function workspaceSummary(label, info) {
  const row = document.createElement("div");
  row.className = "tool-record";
  row.append(element("strong", label), element("p", info));
  return row;
}

function renderWorkspace(reports, total, recovered) {
  const profile = DemoAccounts.current();
  const panel = document.querySelector(".role-workspace");
  const link = byId("account-link");
  panel.hidden = !profile;
  link.textContent = profile ? "Workspace" : "Log in";
  link.href = profile ? "#workspace-" + profile.role : "account.html#login";
  if (!profile) {
    panel.removeAttribute("id");
    byId("workspace-list").replaceChildren();
    return;
  }
  panel.id = "workspace-" + profile.role;
  byId("workspace-heading").textContent = DemoAccounts.roles[profile.role] + " workspace";
  byId("workspace-account").textContent = "Signed in as " + profile.email;
  for (const action of panel.querySelectorAll("[data-for]")) {
    action.hidden = !action.dataset.for.split(" ").includes(profile.role);
  }
  let title;
  let empty;
  let rows;
  switch (profile.role) {
    case "citizen":
      title = "Your submitted reports";
      empty = "Reports you submit while signed in will appear here.";
      rows = reports.filter(report => report.owner === profile.email).map(report =>
        workspaceSummary(report.id + " · " + report.material, [report.site, weightFormat.format(report.weight) + " kg", report.pickup].join(" · ")));
      break;
    case "collector":
      title = "Your assigned pickups";
      empty = "No tasks assigned yet. Choose this demo email when assigning a collection request.";
      rows = workflowRecords("collection").filter(([, record]) => record.worker === profile.email)
        .map(([key, record]) => trackerRow("collection", key, record, true));
      break;
    case "facility":
      title = "Incoming materials";
      empty = "Collected reports ready for a recycling batch will appear here.";
      rows = batchCandidates().map(report => workspaceSummary(report.id, report.material + " · " + weightFormat.format(report.weight) + " kg received"));
      break;
    case "administrator": {
      title = "Platform overview";
      const pickups = workflowRecords("collection");
      const completed = pickups.filter(([, record]) => record.step === 3).length;
      rows = [
        workspaceSummary("Material recovery", weightFormat.format(recovered) + " kg recovered from " + weightFormat.format(total) + " kg recorded"),
        workspaceSummary("Reports and collections", reports.length + " reports · " + (pickups.length - completed) + " pickups pending · " + completed + " completed")
      ];
      break;
    }
  }
  byId("workspace-list-title").textContent = title;
  byId("workspace-list").replaceChildren(...(rows.length ? rows : [element("p", empty)]));
}

byId("logout").addEventListener("click", () => {
  try {
    DemoAccounts.logout();
    location.assign("account.html#signed-out");
  } catch {
    byId("workspace-account").textContent = "Browser storage is unavailable. Enable it and try logging out again.";
  }
});
window.addEventListener("pageshow", event => {
  if (event.persisted) renderDashboard();
});
renderDashboard();
if (location.hash.startsWith("#workspace-")) {
  const profile = DemoAccounts.current();
  if (profile) {
    location.replace("#workspace-" + profile.role);
    document.querySelector(".role-workspace").scrollIntoView({ behavior: "instant" });
  } else {
    location.replace("account.html#login");
  }
}
