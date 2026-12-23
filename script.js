"use strict";

// Each saved report has its own key. Older recovery entries use the same namespace.
const entryPrefix = "ecocycle.recovery.v1.";
const locationPrefix = "ecocycle.report-location.v1.";
const dialog = document.getElementById("record-dialog");
const form = document.getElementById("record-form");
const notice = document.getElementById("notice");
const materials = new Set(Array.from(form.elements.material.options, option => option.value).filter(Boolean));
const sessionEntries = [];
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const submittedFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const weightFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

// Saved reports keep their original storage keys, including pre-dashboard entries.
const byId = id => document.getElementById(id);
const pickupStates = ["Pending", "Assigned", "In Progress", "Collected"];
const filters = byId("report-filters");
const reportPreview = byId("report-preview");
let imageVersion = 0;

function parseEntry(raw, key) {
  try {
    const entry = JSON.parse(raw);
    const optionalWeight = entry?.source === "identification-demo" && entry.weight === null;
    if (!materials.has(entry?.material) || (!optionalWeight && (!Number.isFinite(entry.weight) ||
        entry.weight <= 0 || entry.weight > 1000000)) || typeof entry.date !== "string" ||
        !Number.isFinite(Date.parse(entry.date))) return null;
    entry.outcome ??= "recovered";
    if (!["reported", "recovered"].includes(entry.outcome)) return null;
    for (const name of ["owner", "site", "description", "reporter", "photo", "predictedMaterial"]) {
      if (typeof entry[name] !== "string") delete entry[name];
    }
    entry.id = "ECO-" + key.slice(entryPrefix.length).toUpperCase();
    return entry;
  } catch {
    return null;
  }
}

function readEntries() {
  const entries = new Map(sessionEntries.map(entry => [entry.id, entry]));
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(entryPrefix)) continue;
      const entry = parseEntry(localStorage.getItem(key), key);
      if (entry) {
        entry.site = localStorage.getItem(locationPrefix + entry.id) ?? entry.site;
        if (!entries.has(entry.id)) entries.set(entry.id, entry);
      }
    }
  } catch {
    notice.textContent = "Browser storage is unavailable. Reports last for this visit.";
  }
  return [...entries.values()].sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
}

function element(tag, content) {
  const node = document.createElement(tag);
  node.textContent = content;
  return node;
}

function confirmAction(title, detail, action) {
  const prompt = byId("confirm-action");
  if (prompt.open) return Promise.resolve(false);
  byId("confirm-title").textContent = title;
  byId("confirm-detail").textContent = detail;
  byId("confirm-save").textContent = action;
  prompt.returnValue = "";
  prompt.showModal();
  return new Promise(resolve => prompt.addEventListener("close", () => resolve(prompt.returnValue === "save"), { once: true }));
}

function showMissingImage(image) {
  const description = element("p", image.alt + " Image unavailable.");
  description.className = "photo-unavailable";
  image.replaceWith(description);
}
for (const image of document.querySelectorAll("main img[src]")) {
  image.addEventListener("error", () => showMissingImage(image), { once: true });
  if (image.complete && !image.naturalWidth) showMissingImage(image);
}

function reportQuantity(weight) {
  return Number.isFinite(weight) ? weightFormat.format(weight) + " kg" : "Quantity unrecorded";
}

function statusBadge(step) {
  const badge = element("span", pickupStates[step]);
  badge.className = "pickup-badge pickup-" + step;
  return badge;
}

function pickupEstimate(step) {
  return ["24–48 hours after submission", "4–8 hours after assignment", "Within 2 hours of pickup start", "Pickup complete"][step];
}

function reportDetails(entry) {
  if (entry.description || entry.reporter || entry.photo) {
    const detail = document.createElement("details");
    detail.append(element("summary", entry.id));
    if (entry.reporter) detail.append(element("p", entry.reporter));
    if (entry.description) detail.append(element("p", entry.description));
    if (typeof entry.photo === "string" && entry.photo.startsWith("data:image/jpeg;base64,")) {
      const photo = new Image();
      photo.alt = "Waste photo for " + entry.id;
      photo.loading = "lazy";
      photo.addEventListener("error", () => showMissingImage(photo), { once: true });
      photo.src = entry.photo;
      detail.append(photo);
    }
    return detail;
  }
  return entry.id;
}

function reportRow(entry) {
  const row = document.createElement("tr");
  const values = [reportDetails(entry), entry.material, entry.site || "Unrecorded",
    reportQuantity(entry.weight), (entry.date.includes("T") ? submittedFormat : dateFormat).format(new Date(entry.date)),
    statusBadge(entry.step), pickupEstimate(entry.step)];
  const headings = ["Report / request ID", "Category", "Location", "Quantity", "Submitted", "Collection status", "Demo pickup estimate"];
  values.forEach((value, i) => {
    const cell = row.insertCell();
    cell.dataset.label = headings[i];
    cell.append(value);
  });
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
  byId("entries").closest(".report-table").hidden = matches.length === 0;
  byId("log-description").textContent = !entries.length
    ? "No waste reports yet. Select Report Waste to add the first one."
    : matches.length ? "" : "No matching reports. Try another search, category, or status.";
}

function reportsWithPickup(entries = readEntries(), requests = collectionRequests(entries)) {
  const linked = new Map([...requests.values()].map(request => [request.reportId, request]));
  return entries.map(entry => {
    const { step, collectedKg } = linked.get(entry.id);
    return { ...entry, step, pickup: pickupStates[step], collectedKg };
  });
}

function readPlatformState() {
  const reports = readEntries();
  const requests = collectionRequests(reports);
  const entries = reportsWithPickup(reports, requests);
  const batches = trackerRecords("batch");
  return { requests, entries, batches, journeys: wasteJourneys(entries, batches) };
}

function renderDashboard() {
  const state = readPlatformState();
  const { entries, requests, journeys, batches } = state;
  const counts = [0, 0, 0, 0];
  for (const request of requests.values()) counts[request.step]++;
  byId("pickup-metrics").querySelectorAll("dd").forEach((value, index) => {
    value.textContent = index === 0 ? requests.size : counts[index - 1];
  });
  const categories = new Set();
  let total = 0;
  for (const { report, batch } of journeys) {
    total += report?.weight ?? batch?.weight ?? 0;
    categories.add(report?.material || batch.material);
  }
  const { recovered } = recoveryTotals(journeys, requests);
  byId("stat-weight").textContent = weightFormat.format(total);
  byId("stat-recovered").textContent = weightFormat.format(recovered);
  byId("stat-rate").textContent = total ? Math.round(100 * recovered / total) : "0";
  byId("stat-types").textContent = categories.size;
  showReports(entries);
  renderWorkspace(entries, total, recovered, requests, journeys, counts, batches);
  for (const kind of Object.keys(stages)) if (byId(kind + "-dialog").open) renderTracker(kind, state);
}

for (const material of materials) byId("category-filter").add(new Option(material, material));
for (const status of pickupStates) byId("status-filter").add(new Option(status, status));
filters.addEventListener("submit", event => event.preventDefault());
filters.addEventListener("input", () => showReports(reportsWithPickup()));

// Store a small JPEG with the report to keep local image storage economical.
async function preparePhoto(file, maxSide = 640) {
  const image = new Image();
  const url = URL.createObjectURL(file);
  try {
    image.src = url;
    await image.decode();
    const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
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
  byId("report-feedback").textContent = "Preparing photo preview…";
  try {
    const photo = await preparePhoto(input.files[0]);
    if (version !== imageVersion) return;
    reportPreview.src = photo;
    reportPreview.hidden = false;
    byId("report-feedback").textContent = "Photo ready to submit.";
  } catch {
    if (version !== imageVersion) return;
    input.setCustomValidity("Choose a readable image or remove this attachment.");
    byId("report-feedback").textContent = input.validationMessage;
  } finally {
    if (version === imageVersion) byId("submit-report").disabled = !input.validity.valid;
  }
}

byId("report-image").addEventListener("change", previewReportPhoto);
byId("remove-photo").addEventListener("click", () => {
  byId("report-image").value = "";
  previewReportPhoto();
});
document.querySelectorAll("[data-record]").forEach(button => {
  button.addEventListener("click", () => {
    const profile = DemoAccounts.current();
    if (profile && !form.elements.reporter.value) form.elements.reporter.value = DemoAccounts.displayName(profile);
    dialog.showModal();
  });
});
byId("cancel").addEventListener("click", () => dialog.close());
form.elements.description.addEventListener("input", () => form.elements.description.setCustomValidity(""));
function newReportId() {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return "ECO-" + Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
}

function createReport(fields) {
  return {
    ...fields, id: newReportId(),
    owner: DemoAccounts.current()?.email || "", date: new Date().toISOString()
  };
}

function persistReport(entry) {
  let key = entryPrefix + entry.id.slice(4).toLowerCase();
  while (localStorage.getItem(key) !== null) {
    entry.id = newReportId();
    key = entryPrefix + entry.id.slice(4).toLowerCase();
  }
  localStorage.setItem(key, JSON.stringify(entry));
}

function showSubmittedReport(confirmation) {
  filters.reset();
  renderDashboard();
  notice.textContent = confirmation;
  if (document.body.classList.contains("workspace-mode") && DemoAccounts.current()?.role === "citizen") {
    const feedback = byId("pickup-feedback");
    feedback.textContent = confirmation;
    feedback.tabIndex = -1;
    feedback.focus();
    return;
  }
  location.hash = "dashboard";
  byId("dashboard").scrollIntoView();
  notice.tabIndex = -1;
  notice.focus({ preventScroll: true });
}

form.addEventListener("submit", event => {
  event.preventDefault();
  if (!dialog.open || byId("submit-report").disabled) return;
  const description = form.elements.description.value.trim();
  if (!description) {
    form.elements.description.setCustomValidity("Describe the waste you are reporting.");
    form.elements.description.reportValidity();
    return;
  }
  const entry = createReport({
    reporter: form.elements.reporter.value.trim(),
    material: form.elements.material.value,
    weight: form.elements.weight.valueAsNumber,
    site: form.elements.site.value.trim(),
    description,
    photo: reportPreview.getAttribute("src") || "",
    outcome: form.elements.outcome.value
  });
  let confirmation = " submitted and saved on this device.";
  try {
    persistReport(entry);
  } catch (error) {
    if (error.name === "QuotaExceededError") {
      byId("report-feedback").textContent = "Device storage is full. Remove the photo or free space, then submit again.";
      return;
    }
    sessionEntries.push(entry);
    confirmation = " submitted for this visit. Browser storage is unavailable.";
  }
  form.reset();
  previewReportPhoto();
  dialog.close();
  showSubmittedReport(entry.id + confirmation);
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
    if (!section.getClientRects().length) continue;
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
const demoMaterials = [...materials];
byId("batch-material").replaceChildren(...demoMaterials.map(name => new Option(name, name)));
document.querySelectorAll("[data-tool]").forEach(button => {
  button.addEventListener("click", () => {
    const tool = document.getElementById(button.dataset.tool);
    if (tool.id === "batch-dialog") {
      tool.dataset.personal = String(Boolean(button.closest(".role-workspace")) &&
        ["citizen", "collector"].includes(DemoAccounts.current()?.role));
    }
    if (tool.id !== "identify-dialog") renderTracker(tool.id.split("-")[0]);
    tool.showModal();
  });
});
document.querySelectorAll(".tool-close").forEach(button => {
  button.addEventListener("click", () => button.closest("dialog").close());
});

// One storage key per batch or request keeps unrelated records independent.
const toolPrefix = "ecocycle.tools.v1.";
const temporaryRecords = new Map();
const stages = {
  batch: ["Collected", "Segregated", "Recycling", "Recovered"],
  collection: pickupStates
};
const nextActions = {
  batch: ["Mark segregated", "Start recycling", "Record recovery"],
  collection: ["Simulate assignment", "Mark In Progress", "Mark Collected"]
};
const workers = ["Worker A", "Worker B", "Worker C"];
const resources = {
  "Paper": "Paper pulp", "Plastic": "Plastic flakes", "Metal": "Scrap metal",
  "Glass": "Glass cullet", "Organic waste": "Compost", "E-waste": "Reusable electronic components",
  "Mixed waste": "Sorted materials", "Other": "Recovered material"
};

function batchStepKey(key, step) {
  return toolPrefix + "batch-step." + key.slice((toolPrefix + "batch.").length) + "." + step;
}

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
        for (const name of ["reportId", "date", "updatedAt", "worker", "details", "material"]) {
          if (typeof record[name] !== "string") delete record[name];
        }
        if (kind === "collection") {
          if (!Number.isFinite(record.weight) || record.weight <= 0 || record.weight > 1000000) delete record.weight;
          if (!Number.isFinite(record.collectedKg) || record.collectedKg < 0 ||
              record.collectedKg > (record.weight ?? 1000000)) delete record.collectedKg;
        }
        records.set(key, record);
      } catch { /* Skip a damaged record. */ }
    }
  } catch { /* Session-only records remain available when storage is disabled. */ }
  for (const [key, record] of temporaryRecords) {
    if (key.startsWith(prefix)) records.set(key, record);
  }
  if (kind === "batch") {
    for (const [key, base] of records) {
      const history = [{ step: base.step, date: base.updatedAt || base.date }];
      records.set(key, { ...base, history });
      for (let step = base.step + 1; step <= 3; step++) {
        const id = batchStepKey(key, step);
        try {
          const change = temporaryRecords.get(id) ?? JSON.parse(localStorage.getItem(id));
          if (change?.step !== step) break;
          if (step === 3 && (!Number.isFinite(change.yieldKg) || change.yieldKg < 0 || change.yieldKg > base.weight)) break;
          history.push({ step, date: typeof change.date === "string" ? change.date : null });
          records.set(key, { ...base, step, yieldKg: change.yieldKg, updatedAt: change.date, history });
        } catch { break; }
      }
    }
  }
  return [...records].sort(([a], [b]) => b.localeCompare(a));
}

function requestKey(reportId) {
  return toolPrefix + "collection." + reportId;
}

// Keep reports and older collection snapshots intact. Each forward transition has one key.
function transitionKey(key, step) {
  return toolPrefix + "pickup-step." + key.slice(requestKey("").length) + "." + step;
}

function collectionRequests(reports = readEntries()) {
  const requests = new Map(trackerRecords("collection"));
  const byReport = new Map(reports.map(report => [report.id, report]));
  for (const report of reports) {
    const key = requestKey(report.id);
    if (!requests.has(key)) requests.set(key, { reportId: report.id, step: report.outcome === "recovered" ? 3 : 0 });
  }
  const linked = new Map();
  for (const [key, record] of requests) {
    const report = byReport.get(key.slice(requestKey("").length)) || byReport.get(record.reportId);
    if (report) Object.assign(record, { reportId: report.id, material: report.material, weight: report.weight,
      site: report.site || record.site || "Location unrecorded", date: report.date, details: report.description });
    record.history = record.step || !record.reportId ? [{ step: record.step, date: record.updatedAt || (record.step === 0 ? record.date : null) }] : [];
    for (let step = record.step + 1; step <= 3; step++) {
      try {
        const update = JSON.parse(localStorage.getItem(transitionKey(key, step)));
        if (update?.step !== step) break;
        record.step = step;
        record.updatedAt = typeof update.date === "string" ? update.date : null;
        record.history.push({ step, date: record.updatedAt });
        if (step === 1 && typeof update.worker === "string") record.worker = update.worker;
        if (step === 3 && Number.isFinite(update.collectedKg) && update.collectedKg >= 0 &&
            update.collectedKg <= (record.weight ?? 1000000)) record.collectedKg = update.collectedKg;
      } catch { break; }
    }
    // Older snapshots can name the same report under different keys. Count its furthest saved step once.
    if (record.reportId) {
      const previous = linked.get(record.reportId);
      if (previous && requests.get(previous).step >= record.step) requests.delete(key);
      else {
        if (previous) requests.delete(previous);
        linked.set(record.reportId, key);
      }
    }
  }
  return requests;
}

async function updatePickup(key, previousStep, changes, workspace) {
  const feedback = workspace ? byId("pickup-feedback") : document.querySelector("#collection-dialog .tool-status");
  const save = () => {
    const request = collectionRequests().get(key);
    const collector = DemoAccounts.current();
    if (workspace && (collector?.role !== "collector" ||
        collector.email !== (previousStep === 0 ? changes.worker : request?.worker))) {
      return "Open your collector workspace to update an assigned pickup.";
    }
    if (!request || request.step !== previousStep) return "This request has already changed. Its latest status is shown.";
    const step = previousStep + 1;
    const eventKey = transitionKey(key, step);
    if (localStorage.getItem(eventKey) !== null) return "A saved update already exists for this step.";
    localStorage.setItem(eventKey, JSON.stringify({ step, date: new Date().toISOString(), ...changes }));
    return (request.reportId || "Bin pickup") + " · " + pickupStates[step] + " saved on this device.";
  };
  try {
    // Live Server's localhost origin supports Web Locks for simultaneous tabs.
    const message = navigator.locks ? await navigator.locks.request(key, save) : save();
    renderDashboard();
    feedback.textContent = message;
  } catch {
    feedback.textContent = "Could not save the pickup update. Allow browser storage or free space, then retry.";
  }
}

function batchCandidates(entries = reportsWithPickup(), batches = trackerRecords("batch")) {
  const linked = new Set(batches.map(([, batch]) => batch.reportId));
  return entries.filter(entry => entry.pickup === "Collected" && entry.outcome === "reported" &&
    demoMaterials.includes(entry.material) && !linked.has(entry.id)).map(entry => ({
      ...entry, weight: Number.isFinite(entry.collectedKg) ? Math.min(entry.collectedKg, entry.weight ?? Infinity) : entry.weight
    }));
}

function syncBatchFields() {
  const source = byId("batch-source").selectedOptions[0];
  const linked = Boolean(source?.value);
  byId("batch-material").disabled = linked;
  byId("batch-weight").readOnly = linked && Boolean(source.dataset.weight);
  if (linked) {
    byId("batch-material").value = source.dataset.material;
    byId("batch-weight").value = source.dataset.weight;
  }
}
byId("batch-source").addEventListener("change", syncBatchFields);

function refreshBatchSources(candidates) {
  const source = byId("batch-source");
  const previous = source.value;
  source.replaceChildren(new Option("New material intake", ""));
  for (const entry of candidates) {
    const option = new Option(entry.id + " · " + entry.material + " · " + reportQuantity(entry.weight), entry.id);
    option.dataset.material = entry.material;
    option.dataset.weight = entry.weight ?? "";
    source.add(option);
  }
  if (previous && !candidates.some(entry => entry.id === previous)) {
    source.add(new Option(previous + " · Already in processing", previous));
  }
  source.value = previous;
  if (previous && source.selectedOptions[0].dataset.weight) syncBatchFields();
}

function saveToolRecord(kind, record, key, sessionOnly = false) {
  key ??= toolPrefix + kind + "." + newReportId();
  const status = document.querySelector("#" + kind + "-dialog .tool-status");
  let message = stages[kind][record.step] + " · Saved on this device.";
  try {
    if (temporaryRecords.has(key) || localStorage.getItem(key) !== null) {
      status.textContent = "This entry already has a saved record. Your existing data has been kept.";
      return false;
    }
    if (!sessionOnly) localStorage.setItem(key, JSON.stringify(record));
  } catch {
    sessionOnly = true;
  }
  if (sessionOnly) {
    temporaryRecords.set(key, record);
    message = "Browser storage is unavailable. This update lasts for this visit.";
  } else temporaryRecords.delete(key);
  renderDashboard();
  status.textContent = message;
  return true;
}

async function changeBatch(key, change) {
  try {
    if (navigator.locks) await navigator.locks.request(key, change);
    else change();
  } catch {
    document.querySelector("#batch-dialog .tool-status").textContent = "Could not update this batch. Check browser storage and try again.";
  }
}

function renderTracker(kind, state = readPlatformState()) {
  const list = document.getElementById(kind + "-list");
  if (kind === "batch") {
    const { requests, entries, batches } = state;
    const personal = byId("batch-dialog").dataset.personal === "true";
    const profile = DemoAccounts.current();
    const assignedIds = new Set([...requests.values()].filter(r => r.worker === profile?.email).map(r => r.reportId));
    const journeys = state.journeys.filter(({ report }) => !personal ||
      (profile?.role === "citizen" ? report?.owner === profile.email : report && assignedIds.has(report.id)));
    const values = Object.values(recoveryTotals(journeys, personal ? new Map() : requests));
    byId("recovery-metrics").querySelectorAll("dd").forEach((cell, i) => {
      cell.textContent = reportQuantity(values[i]);
    });
    refreshBatchSources(batchCandidates(entries, batches));
    byId("batch-intake").hidden = personal;
    list.replaceChildren(...journeys.map(journey => journeyCard(journey, personal)));
    if (!journeys.length) list.append(element("p", personal ? "No waste journeys for this account yet." : "Submit a waste report or record a material intake to start a journey."));
    return;
  }
  const records = [...state.requests];
  byId("collection-counts").textContent = records.length + (records.length === 1 ? " request" : " requests");
  const rows = records.map(([key, record]) => trackerRow(kind, key, record));
  list.replaceChildren(...rows);
  if (!rows.length) {
    const empty = document.createElement("p");
    empty.textContent = "No collection requests yet. Submit a waste report or use Report an overflowing bin to start a pickup.";
    list.append(empty);
  }
}

function trackerRow(kind, key, record, workspace = false) {
  const card = document.createElement("article");
  card.className = "tool-record pickup-card";
  const header = document.createElement("header");
  header.append(element("strong", record.site), statusBadge(record.step));
  const id = record.reportId || "BIN-" + key.slice(requestKey("").length).toUpperCase();
  const meta = element("small", id);
  const facts = document.createElement("dl");
  const fields = [
    ["Waste category", record.material || "Bin overflow"], ["Quantity", reportQuantity(record.weight)],
    ["Demo pickup estimate", pickupEstimate(record.step)]
  ];
  if (record.date) fields.push(["Submitted", Number.isFinite(Date.parse(record.date)) ?
    submittedFormat.format(new Date(record.date)) : "Date unrecorded"]);
  if (record.worker) fields.push(["Assigned collector", record.worker]);
  if (Number.isFinite(record.collectedKg)) fields.push(["Collected quantity", reportQuantity(record.collectedKg)]);
  for (const [name, value] of fields) {
    const pair = document.createElement("div");
    pair.append(element("dt", name), element("dd", value));
    facts.append(pair);
  }
  card.append(header, meta, facts);
  if (record.details) card.append(element("p", record.details));
  if (record.step < 3) card.append(progressForm(kind, key, record, workspace));
  return card;
}

function progressForm(kind, key, record, workspace) {
  const progress = document.createElement("form");
  let field;
  let labelText;
  if (kind === "collection" && record.step === 0) {
    field = document.createElement("select");
    field.add(new Option("Choose a worker", ""));
    [...DemoAccounts.collectors().map(profile => profile.email), ...workers].forEach(worker => field.add(new Option(worker, worker)));
    labelText = "Demo collection worker";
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
    if (workspace && Number.isFinite(record.weight)) field.value = record.weight;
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
  progress.addEventListener("submit", async event => {
    event.preventDefault();
    if (record.step === 2) {
      const pickup = kind === "collection";
      const quantity = field.value ? reportQuantity(field.valueAsNumber) : "Quantity unrecorded";
      const detail = [record.reportId || record.site || record.material, quantity,
        pickup ? "This completes the pickup." : "This closes the processing batch."].join(" · ");
      if (!await confirmAction(pickup ? "Complete collection?" : "Record recovered resources?", detail, action.textContent)) return;
    }
    if (kind === "collection") {
      const changes = {};
      if (record.step === 0) changes.worker = field.value;
      if (record.step === 2 && field.value) changes.collectedKg = field.valueAsNumber;
      updatePickup(key, record.step, changes, workspace);
      return;
    }
    const step = record.step + 1;
    const update = { step, date: new Date().toISOString() };
    if (field) update.yieldKg = field.valueAsNumber;
    changeBatch(key, () => {
      const current = trackerRecords("batch").find(([id]) => id === key)?.[1];
      if (current?.step !== record.step) {
        renderTracker("batch");
        document.querySelector("#batch-dialog .tool-status").textContent = "This batch has already changed. Its latest stage is shown.";
        return;
      }
      const sessionOnly = temporaryRecords.has(key) || temporaryRecords.has(batchStepKey(key, record.step));
      saveToolRecord("batch", update, batchStepKey(key, step), sessionOnly);
    });
  });
  return progress;
}

document.getElementById("batch-form").addEventListener("submit", async event => {
  event.preventDefault();
  const intake = event.currentTarget;
  const button = intake.querySelector("button");
  if (button.disabled) return;
  button.disabled = true;
  const reportId = byId("batch-source").value;
  const key = toolPrefix + "batch." + (reportId || newReportId());
  const material = byId("batch-material").value;
  const weight = byId("batch-weight").valueAsNumber;
  await changeBatch(key, () => {
    const source = reportId && batchCandidates().find(entry => entry.id === reportId);
    let stored = false;
    try { stored = localStorage.getItem(key) !== null; } catch { /* A session-only intake can still be recorded. */ }
    if ((reportId && !source) || stored || temporaryRecords.has(key)) {
      renderTracker("batch");
      document.querySelector("#batch-dialog .tool-status").textContent = "This intake already exists. Choose another source.";
      return;
    }
    const saved = saveToolRecord("batch", { reportId, date: new Date().toISOString(), material: source ? source.material : material,
      weight: source?.weight ?? weight, step: 0 }, key, sessionEntries.some(entry => entry.id === reportId));
    if (saved) {
      intake.reset();
      syncBatchFields();
      refreshBatchSources(batchCandidates());
      byId("batch-intake").open = false;
    }
  });
  button.disabled = false;
});
document.getElementById("collection-form").addEventListener("submit", event => {
  event.preventDefault();
  const saved = saveToolRecord("collection", { site: byId("bin-site").value.trim(), details: byId("complaint").value.trim(), step: 0, date: new Date().toISOString() });
  if (saved) event.currentTarget.reset();
});
window.addEventListener("storage", event => {
  if (event.key && !event.key.startsWith(entryPrefix) && !event.key.startsWith(toolPrefix) && !event.key.startsWith(locationPrefix) &&
      !event.key.startsWith(DemoAccounts.prefix) && event.key !== DemoAccounts.sessionKey) return;
  renderDashboard();
});

function workspaceSummary(label, info) {
  const row = document.createElement("div");
  row.className = "tool-record";
  row.append(element("strong", label), element("p", info));
  return row;
}

function renderWorkspace(reports, total, recovered, requests, journeys, pickupCounts, batches) {
  const profile = DemoAccounts.current();
  const panel = document.querySelector(".role-workspace");
  const link = byId("account-link");
  const identity = profile ? profile.email + "/" + profile.role : "";
  if (panel.dataset.identity !== identity) {
    panel.dataset.identity = identity;
    byId("role-editor").reset();
    byId("location-editor").reset();
    byId("admin-feedback").textContent = "";
    byId("pickup-feedback").textContent = "";
    for (const openTool of document.querySelectorAll("dialog[open]")) openTool.close();
  }
  panel.hidden = !profile;
  byId("collector-panel").hidden = profile?.role !== "collector";
  link.textContent = profile ? "My dashboard" : "Log in";
  byId("public-dashboard-label").textContent = profile ? "Public reports" : "Dashboard";
  link.href = profile ? "#workspace-" + profile.role : "account.html#login";
  if (!profile) {
    panel.removeAttribute("id");
    byId("workspace-list").replaceChildren();
    routeWorkspace();
    return;
  }
  panel.id = "workspace-" + profile.role;
  byId("workspace-heading").textContent = DemoAccounts.roles[profile.role] + " dashboard";
  byId("sidebar-role").textContent = DemoAccounts.roles[profile.role];
  byId("workspace-account").textContent = DemoAccounts.displayName(profile) + " · " + profile.email;
  for (const action of panel.querySelectorAll("[data-for]")) {
    action.hidden = !action.dataset.for.split(" ").includes(profile.role);
  }
  let title;
  let empty;
  let rows;
  switch (profile.role) {
    case "citizen":
      title = "Recent waste reports";
      empty = "Reports you submit while signed in will appear here.";
      rows = journeys.filter(({ report }) => report?.owner === profile.email).slice(0, 5).map(({ report, stage }) => {
        const row = workspaceSummary(report.id + " · " + report.material, [report.site || "Location unrecorded", reportQuantity(report.weight)].join(" · "));
        row.append(statusBadge(report.step), element("p", "Demo pickup estimate · " + pickupEstimate(report.step)),
          element("small", submittedFormat.format(new Date(report.date)) + " · " + journeyStages[stage][0]));
        return row;
      });
      break;
    case "collector": {
      title = "Your assigned pickups";
      empty = "No pickups assigned yet. Choose a pending request above to simulate an assignment.";
      const select = byId("claim-request");
      const selectedKey = select.value;
      const available = [...requests].filter(([, record]) => record.step === 0);
      byId("claim-heading").textContent = "Pending pickups (" + available.length + ") · Assign yourself a request";
      select.replaceChildren(new Option(available.length ? "Choose a pending request" : "No pending requests", ""));
      for (const [key, record] of available) {
        select.add(new Option([record.site, record.material || "Bin overflow", reportQuantity(record.weight),
          record.reportId || key.slice(requestKey("").length)].join(" · "), key));
      }
      if (available.some(([key]) => key === selectedKey)) select.value = selectedKey;
      select.disabled = !available.length;
      byId("claim-form").querySelector("button").disabled = !available.length;
      rows = [...requests].filter(([, record]) => record.worker === profile.email)
        .map(([key, record]) => trackerRow("collection", key, record, true));
      break;
    }
    case "facility":
      title = "Incoming materials";
      empty = "Collected reports ready for a recycling batch will appear here.";
      rows = batchCandidates(reports, batches).map(report => workspaceSummary(report.id, report.material + " · " + reportQuantity(report.weight)));
      break;
    case "administrator": {
      title = "Platform overview";
      const completed = [...requests.values()].filter(record => record.step === 3).length;
      rows = [
        workspaceSummary("Material recovery", weightFormat.format(recovered) + " kg recovered from " + weightFormat.format(total) + " kg recorded"),
        workspaceSummary("Reports and collections", reports.length + " reports · " + (requests.size - completed) + " open pickups · " + completed + " completed")
      ];
      break;
    }
  }
  byId("workspace-list-title").textContent = title;
  byId("workspace-list").replaceChildren(...(rows.length ? rows : [element("p", empty)]));
  renderRoleViews(profile, reports, requests, journeys, pickupCounts);
  routeWorkspace();
}

byId("claim-form").addEventListener("submit", event => {
  event.preventDefault();
  const collector = DemoAccounts.current();
  const key = byId("claim-request").value;
  if (collector?.role === "collector" && key) updatePickup(key, 0, { worker: collector.email }, true);
});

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
window.addEventListener("hashchange", () => routeWorkspace(true));
initRoleDashboard();
renderDashboard();
routeWorkspace(true);
