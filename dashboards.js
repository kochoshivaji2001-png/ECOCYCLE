"use strict";

const recordViews = {
  citizen: "My reports", collector: "Completed pickups",
  facility: "Processing register", administrator: "Platform reports"
};
const homeTitle = document.title;

function routeWorkspace(scroll = false) {
  const panel = document.querySelector(".role-workspace");
  const isRoute = location.hash.startsWith("#workspace-");
  const wasOpen = document.body.classList.contains("workspace-mode");
  document.body.classList.toggle("workspace-mode", isRoute);
  if (!isRoute) document.title = homeTitle;
  const profile = DemoAccounts.current();
  panel.hidden = !isRoute || !profile;
  if (!profile) {
    if (isRoute) location.replace("account.html#login");
    return;
  }
  const base = "#workspace-" + profile.role;
  const [path, requested] = location.hash.split("/");
  const tabs = panel.querySelectorAll("[data-view]");
  const allowed = Array.from(tabs).filter(tab => !tab.hidden).map(tab => tab.dataset.view);
  const view = path === base && allowed.includes(requested) ? requested : "overview";
  const href = name => base + (name === "overview" ? "" : "/" + name);
  if (isRoute && location.hash !== href(view)) history.replaceState(null, "", href(view));
  for (const tab of tabs) {
    tab.href = href(tab.dataset.view);
    if (tab.dataset.view === view) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }
  panel.querySelector('[data-view="records"]').textContent = recordViews[profile.role];
  for (const section of panel.querySelectorAll("[data-pane]")) section.hidden = section.dataset.pane !== view;
  if (isRoute) document.title = panel.querySelector('[aria-current="page"]').textContent + " · " + DemoAccounts.roles[profile.role] + " · ECOCYCLE";
  if (scroll) {
    byId("workspace-menu").setAttribute("aria-expanded", "false");
    if (isRoute) {
      const heading = view === "overview" ? byId("workspace-heading") : panel.querySelector('[data-pane="' + view + '"] h3');
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
      panel.scrollIntoView({ behavior: "instant" });
    }
    else if (wasOpen) byId(location.hash.slice(1))?.scrollIntoView({ behavior: "instant" });
  }
  updateNavigation();
}

function dashboardTable(title, headings, rows, empty, hostId = "role-table") {
  const host = byId(hostId);
  byId(host.dataset.heading).textContent = title;
  if (!rows.length) {
    host.replaceChildren(element("p", empty));
    return;
  }
  const table = document.createElement("table");
  table.setAttribute("aria-labelledby", host.dataset.heading);
  const head = table.createTHead().insertRow();
  for (const name of headings) {
    const th = element("th", name);
    th.scope = "col";
    head.append(th);
  }
  const body = table.createTBody();
  for (const values of rows) {
    const row = body.insertRow();
    values.forEach((value, i) => {
      const cell = row.insertCell();
      cell.dataset.label = headings[i];
      cell.append(value);
    });
  }
  host.replaceChildren(table);
}

function renderFacts(id, pairs) {
  byId(id).replaceChildren(...pairs.map(([label, value]) => {
    const pair = document.createElement("div");
    pair.append(element("dt", label), element("dd", value));
    return pair;
  }));
}

function receivedWeight(journeys) {
  return journeys.reduce((sum, { batch }) => sum + (batch?.weight ?? 0), 0);
}

function renderMaterials(journeys) {
  const byMaterial = new Map();
  for (const journey of journeys) {
    if (journey.stage < 1) continue;
    const material = journey.batch?.material || journey.report.material;
    if (!byMaterial.has(material)) byMaterial.set(material, []);
    byMaterial.get(material).push(journey);
  }
  const rows = Array.from(byMaterial.keys()).sort().map(material => {
    const group = byMaterial.get(material);
    const totals = recoveryTotals(group, new Map());
    return [material, ...[receivedWeight(group), totals.segregated, totals.recycling, totals.recovered].map(reportQuantity)];
  });
  dashboardTable("Material breakdown", ["Material", "Received at facility", "Segregated", "Sent for recycling", "Recovered"],
    rows, "Materials appear here after collection or a recorded intake.", "material-breakdown");
}

function renderActivity(id, events, limit) {
  const rows = events.slice(0, limit).map(item => {
    const row = document.createElement("li");
    const time = Number.isFinite(Date.parse(item.date)) ? submittedFormat.format(new Date(item.date)) : "Date unrecorded";
    row.append(element("strong", item.text), element("small", time));
    return row;
  });
  byId(id).replaceChildren(...(rows.length ? rows : [element("li", "No activity recorded yet.")]));
}

function renderRoleViews(profile, reports, requests, journeys, pickupCounts) {
  const { role, email } = profile;
  renderFacts("profile-facts", [["Demo name", DemoAccounts.displayName(profile)], ["Demo email", email], ["Role", DemoAccounts.roles[role]]]);
  const pickups = [...requests.values()].filter(r => role !== "collector" || r.worker === email);
  const own = journeys.filter(j => role !== "citizen" || j.report?.owner === email);
  const activity = [];
  const reportIds = new Set();
  for (const { report, batch, key } of own) {
    if (report) {
      reportIds.add(report.id);
      if (role === "citizen" || role === "administrator") {
        activity.push({ date: report.date, text: report.id + " · Reported " + report.material });
      }
    }
    if (batch && role !== "collector") {
      const id = batch.reportId || key.slice((toolPrefix + "batch.").length);
      for (const event of batch.history) activity.push({
        date: event.date, text: id + " · " + (event.step === 0 ? "Intake recorded" : stages.batch[event.step]) + " · " + batch.material
      });
    }
  }
  for (const pickup of pickups) {
    if (role === "citizen" && !reportIds.has(pickup.reportId)) continue;
    for (const event of pickup.history) {
      if (role === "facility" && event.step !== 3) continue;
      activity.push({ date: event.date, text: (pickup.reportId || pickup.site) + " · " + pickupStates[event.step] });
    }
  }
  let stats;
  if (role === "collector") {
    const done = pickups.filter(r => r.step === 3);
    stats = [["Assigned", pickups.filter(r => r.step === 1).length], ["In progress", pickups.filter(r => r.step === 2).length],
      ["Completed", done.length], ["Recorded pickup weight", reportQuantity(done.reduce((sum, r) => sum + (r.collectedKg ?? 0), 0))]];
    dashboardTable(recordViews[role], ["Request", "Category", "Location", "Collected quantity", "Status"],
      done.map(r => [r.reportId || "Bin overflow", r.material || "Bin overflow", r.site, reportQuantity(r.collectedKg), statusBadge(r.step)]),
      "Completed pickups assigned to you will appear here.");
  } else if (role === "facility") {
    const totals = recoveryTotals(journeys, requests);
    renderMaterials(journeys);
    stats = [["Received at facility", reportQuantity(receivedWeight(journeys))], ["Segregated", reportQuantity(totals.segregated)],
      ["Sent for recycling", reportQuantity(totals.recycling)], ["Recovered", reportQuantity(totals.recovered)]];
    dashboardTable(recordViews[role], ["Report or batch", "Category", "Intake quantity", "Processing stage", "Recovered resource"],
      journeys.filter(j => j.stage >= 1).map(({ report, batch, key, stage }) => [report?.id || batch.reportId || key.slice((toolPrefix + "batch.").length),
        report?.material || batch.material, reportQuantity(batch?.weight ?? report?.collectedKg ?? report?.weight),
        journeyStages[stage][0], batch?.step === 3 ? reportQuantity(batch.yieldKg) + " · " + resources[batch.material] :
          stage === 4 ? reportQuantity(report.weight) + " · Type unrecorded" : "Awaiting recovery"]), "Collected materials will appear here.");
  } else {
    const records = own.filter(j => j.report);
    if (role === "administrator") {
      const profiles = DemoAccounts.profiles();
      const totals = recoveryTotals(journeys, requests);
      renderFacts("collection-breakdown", pickupStates.map((state, index) => [state, pickupCounts[index]]));
      renderFacts("recycling-breakdown", [["Received at facility", reportQuantity(receivedWeight(journeys))],
        ["Segregated", reportQuantity(totals.segregated)], ["Sent for recycling", reportQuantity(totals.recycling)],
        ["Recovered resources", reportQuantity(totals.recovered)]]);
      stats = [["Registered demo users", profiles.length], ["Waste reports", reports.length], ["Collection requests", requests.size],
        ["Resources recovered", reportQuantity(totals.recovered)]];
      renderAdminEditors(profiles, reports);
    } else {
      const identified = records.filter(({ report }) => report.source === "identification-demo");
      dashboardTable("Identification history", ["Report", "Submitted", "Demo prediction", "Submitted category", "Collection"],
        identified.map(({ report }) => [reportDetails(report), submittedFormat.format(new Date(report.date)),
          report.predictedMaterial || "Unrecorded", report.material, statusBadge(report.step)]),
        "No saved identifications yet. Use Identify an image on your overview, then submit the result.", "identification-history");
      stats = [["My reports", records.length], ["Awaiting pickup", records.filter(j => j.report.step < 3).length],
        ["Collected", records.filter(j => j.report.step === 3).length], ["Recovered", reportQuantity(recoveryTotals(records, new Map()).recovered)]];
    }
    dashboardTable(recordViews[role], ["Report", "Category", "Location", "Quantity", "Collection", "Waste journey"],
      records.map(({ report, stage }) => [reportDetails(report), report.material, report.site || "Unrecorded", reportQuantity(report.weight),
        statusBadge(report.step), journeyStages[stage][0]]), "No reports to display yet.");
  }
  renderFacts("workspace-metrics", stats);
  activity.sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0));
  const label = { citizen: "My activity", collector: "Collection activity", facility: "Processing activity",
    administrator: "Platform activity" }[role];
  byId("activity-heading").textContent = label;
  document.querySelector('[data-view="activity"]').textContent = label;
  renderActivity("role-activity", activity, 10);
  if (role === "facility" || role === "administrator") {
    byId("activity-preview-heading").textContent = "Recent " + label.toLowerCase();
    renderActivity("activity-preview", activity, 3);
  }
}

function editorOptions(select, choices, prompt) {
  const previous = select.value;
  select.replaceChildren(new Option(prompt, ""), ...choices.map(([value, name]) => new Option(name, value)));
  select.value = choices.some(([value]) => value === previous) ? previous : "";
}

function renderAdminEditors(profiles, reports) {
  editorOptions(byId("edit-account"), profiles.map(p => [p.email, DemoAccounts.displayName(p) + " · " + p.email + " · " + DemoAccounts.roles[p.role]]), "Choose an account");
  editorOptions(byId("edit-report"), reports.map(r => [r.id, r.id + " · " + r.material]), "Choose a report");
}

function initRoleDashboard() {
  document.querySelector(".skip-link").addEventListener("click", event => {
    if (document.body.classList.contains("workspace-mode")) {
      event.preventDefault();
      byId("workspace-heading").focus();
    }
  });
  const toggle = byId("workspace-menu");
  toggle.addEventListener("click", () => toggle.setAttribute("aria-expanded", String(toggle.getAttribute("aria-expanded") !== "true")));
  byId("workspace-links").addEventListener("click", () => toggle.setAttribute("aria-expanded", "false"));
  toggle.closest("aside").addEventListener("keydown", event => {
    if (event.key === "Escape" && toggle.getAttribute("aria-expanded") === "true") {
      toggle.setAttribute("aria-expanded", "false");
      toggle.focus();
    }
  });
  editorOptions(byId("edit-role"), Object.entries(DemoAccounts.roles), "Choose a role");
  byId("edit-account").addEventListener("change", event => {
    byId("edit-role").value = event.target.value ? DemoAccounts.find(event.target.value)?.role || "" : "";
  });
  byId("edit-report").addEventListener("change", event => {
    byId("edit-site").value = readEntries().find(r => r.id === event.target.value)?.site || "";
  });
  for (const id of ["role-editor", "location-editor"]) {
    byId(id).addEventListener("submit", async event => {
      event.preventDefault();
      const feedback = byId("admin-feedback");
      try {
        if (DemoAccounts.current()?.role !== "administrator") throw new Error("Sign in as a demo administrator to edit records.");
        let message;
        if (id === "role-editor") {
          const email = byId("edit-account").value;
          const role = byId("edit-role").value;
          if (!await confirmAction("Change dashboard role?", email + " will use the " + DemoAccounts.roles[role] + " dashboard.", "Save role")) return;
          DemoAccounts.setRole(email, role);
          message = email + " now has the " + DemoAccounts.roles[role] + " role.";
        } else {
          const reportId = byId("edit-report").value;
          const site = byId("edit-site").value.trim();
          if (!site || !readEntries().some(r => r.id === reportId)) throw new Error("Choose an existing report and enter a location.");
          const sessionReport = sessionEntries.find(r => r.id === reportId);
          if (sessionReport) sessionReport.site = site;
          else localStorage.setItem(locationPrefix + reportId, site);
          message = reportId + " location updated" + (sessionReport ? " for this visit." : ".");
        }
        renderDashboard();
        feedback.textContent = message;
      } catch (error) {
        feedback.textContent = error instanceof DOMException ? "Could not save. Check browser storage and try again." : error.message;
      }
    });
  }
}
