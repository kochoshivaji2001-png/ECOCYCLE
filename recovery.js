"use strict";

const journeyStages = [
  ["Waste Reported", "grid"], ["Waste Collected", "box"], ["Waste Segregated", "layers"],
  ["Sent for Recycling", "cycle"], ["Resource Recovered", "chart"]
];

// A linked batch extends its report. Unlinked material intakes keep their own journey.
function wasteJourneys(reports, batches) {
  const journeys = new Map(reports.map(report => [report.id, { report }]));
  for (const [key, batch] of batches) {
    const id = batch.reportId || key;
    const journey = journeys.get(id) || {};
    if (!journey.batch || batch.step > journey.batch.step) {
      Object.assign(journey, { batch, key });
      journeys.set(id, journey);
    }
  }
  return Array.from(journeys.values(), journey => {
    const { report, batch } = journey;
    let stage = report?.step === 3 ? 1 : 0;
    if (report?.outcome === "recovered") stage = 4;
    if (batch) stage = batch.step + 1;
    return { ...journey, stage };
  });
}

function recoveryTotals(journeys, requests) {
  const totals = { collected: 0, segregated: 0, recycling: 0, recovered: 0 };
  for (const { report, batch, stage } of journeys) {
    if (stage >= 1) totals.collected += report?.collectedKg ?? batch?.weight ?? report?.weight ?? 0;
    if (batch?.step >= 1) totals.segregated += batch.weight;
    if (batch?.step >= 2) totals.recycling += batch.weight;
    if (stage === 4) totals.recovered += batch?.yieldKg ?? report?.weight ?? 0;
  }
  for (const pickup of requests.values()) {
    if (!pickup.reportId && pickup.step === 3 && Number.isFinite(pickup.collectedKg)) totals.collected += pickup.collectedKg;
  }
  return totals;
}

function journeyTimeline(stage, report, batch) {
  const timeline = element("ol", "");
  timeline.className = "journey-line";
  timeline.setAttribute("aria-label", "Processing stages");
  journeyStages.forEach(([name, symbol], index) => {
    const item = element("li", "");
    const missing = (!report && index === 0) || (!batch && stage === 4 && (index === 2 || index === 3));
    let state = "Upcoming";
    if (missing) state = "Unrecorded";
    else if (index === stage) {
      state = "Current";
      item.setAttribute("aria-current", "step");
    } else if (index < stage) state = "Complete";
    item.className = "journey-" + state.toLowerCase();
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("class", "icon");
    icon.setAttribute("aria-hidden", "true");
    const use = document.createElementNS(icon.namespaceURI, "use");
    use.setAttribute("href", "#" + symbol);
    icon.append(use);
    item.append(icon, element("strong", name), element("small", state));
    timeline.append(item);
  });
  return timeline;
}

function journeyCard({ report, batch, key, stage }, readOnly = false) {
  const card = element("article", "");
  card.className = "journey-card";
  const material = report?.material || batch.material;
  const id = report?.id || batch.reportId || "Batch " + key.slice(toolPrefix.length + "batch.".length);
  const header = element("header", "");
  const title = element("div", "");
  title.append(element("small", id), element("h4", material));
  const pickup = element("div", "Collection ");
  pickup.className = "journey-pickup";
  pickup.append(statusBadge(report?.step ?? 3));
  header.append(title, pickup);
  card.append(header);
  const details = element("dl", "");
  details.className = "journey-facts";
  let recovery = "Awaiting processing";
  if (batch && stage < 4) recovery = "Processing batch";
  if (stage === 4) {
    recovery = batch ? reportQuantity(batch.yieldKg) + " · " + resources[batch.material]
      : "Reported as recovered · " + reportQuantity(report.weight);
  }
  const facts = [
    [report ? "Reported quantity" : "Intake quantity", reportQuantity(report ? report.weight : batch.weight)],
    ["Processing stage", journeyStages[stage][0]], ["Recovery status", recovery]
  ];
  if (report && (batch || Number.isFinite(report.collectedKg))) {
    facts.push(["Collected quantity", reportQuantity(report.collectedKg ?? batch.weight)]);
  }
  for (const [name, value] of facts) {
    const pair = element("div", "");
    pair.append(element("dt", name), element("dd", value));
    details.append(pair);
  }
  card.append(details, journeyTimeline(stage, report, batch));
  if (readOnly) return card;
  if (batch && batch.step < 3) {
    card.append(progressForm("batch", key, batch, false));
  } else if (!batch && stage === 1) {
    const button = element("button", "Start processing");
    button.type = "button";
    button.className = "button secondary";
    button.addEventListener("click", () => {
      byId("batch-intake").open = true;
      byId("batch-source").value = report.id;
      syncBatchFields();
      byId("batch-form").querySelector("button").focus();
      if (!byId("batch-weight").value) byId("batch-weight").focus();
    });
    card.append(button);
  }
  return card;
}
