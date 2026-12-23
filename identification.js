"use strict";

// Sample predictions rotate independently of the file. Keys match the existing report schema.
(() => {
  const categories = {
    Plastic: {
      icon: "♻️", segregation: "Empty containers and separate film from rigid plastics.",
      recycling: "Check which containers and films your local collection accepts.",
      handling: "Keep lightweight packaging contained so it cannot blow into drains."
    },
    Paper: {
      icon: "📄", segregation: "Keep dry paper and cardboard apart from greasy or wet pieces.",
      recycling: "Flatten clean boxes and place accepted paper in the paper collection.",
      handling: "Store paper under cover until collection to keep the fibres usable."
    },
    Metal: {
      icon: "🥫", segregation: "Keep empty food and drink cans separate from electronics and other scrap.",
      recycling: "Use the local can collection or a scrap-metal drop-off that accepts the item.",
      handling: "Keep loose lids contained and leave pressurised containers intact."
    },
    Glass: {
      icon: "🫙", segregation: "Separate bottles and jars from ceramics, mirrors and drinking glasses.",
      recycling: "Return refillable bottles or use an approved glass collection point.",
      handling: "Keep glass in a stable container. Check local collection instructions for broken glass."
    },
    "Organic waste": {
      icon: "🍃", segregation: "Separate food scraps and garden material from wrappers and labels.",
      recycling: "Use a compost bin or organics collection that accepts those scraps.",
      handling: "Keep the container covered and empty it regularly."
    },
    "E-waste": {
      icon: "🔌", segregation: "Set electronics aside from household waste and mixed recycling.",
      recycling: "Use a local electronics take-back programme or e-waste collection centre.",
      handling: "Keep devices dry and intact and follow the collection centre’s battery instructions."
    },
    "Mixed waste": {
      icon: "🗑️", segregation: "Separate identifiable, clean materials where practical.",
      recycling: "Send each accepted material to its own stream and check local residual-waste rules for the rest.",
      handling: "Keep the remaining waste contained and set electronics aside for separate collection."
    }
  };
  const materialNames = Object.keys(categories);
  const displayNames = { "Organic waste": "Organic", "Mixed waste": "Mixed Waste" };
  const label = name => displayNames[name] || name;
  const modal = byId("identify-dialog");
  const input = byId("waste-photo");
  const preview = byId("photo-preview");
  const drop = byId("photo-drop");
  const browse = byId("browse-photo");
  const remove = byId("remove-waste-photo");
  const identify = byId("identify-waste");
  const form = byId("identity-form");
  const category = byId("photo-category");
  const status = byId("photo-status");
  const feedback = byId("identify-feedback");
  const submit = form.querySelector('button[type="submit"]');
  let version = 0;
  let nextSample = 0;
  let thumbnail = "";
  let prediction = "";
  for (const name of materialNames) category.add(new Option(label(name), name));

  function resetPrediction() {
    prediction = "";
    form.hidden = true;
    byId("result-empty").hidden = false;
    feedback.textContent = "";
  }

  function clearImage() {
    version++;
    thumbnail = "";
    input.value = "";
    preview.hidden = true;
    preview.removeAttribute("src");
    browse.textContent = "Browse image";
    remove.hidden = true;
    drop.classList.remove("has-image", "drag-active");
    identify.disabled = true;
    submit.disabled = false;
    form.reset();
    resetPrediction();
    status.textContent = "";
  }

  async function readUpload(files) {
    const current = ++version;
    const file = files[0];
    input.value = "";
    drop.classList.remove("drag-active");
    identify.disabled = true;
    submit.disabled = true;
    status.textContent = "Preparing preview…";
    try {
      if (files.length !== 1 || !file) {
        status.textContent = "Choose one image at a time.";
        return;
      }
      if (!file.size || file.size > 5 * 1024 * 1024) {
        status.textContent = "Choose a non-empty image of 5 MB or less.";
        return;
      }
      const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
      if (current !== version) return;
      const jpeg = [255, 216, 255].every((n, i) => bytes[i] === n);
      const png = [137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => bytes[i] === n);
      if ((!jpeg && !png) || (file.type && file.type !== (jpeg ? "image/jpeg" : "image/png"))) {
        status.textContent = "Choose a JPG, JPEG or PNG image.";
        return;
      }
      const photo = await preparePhoto(file, 384);
      if (current !== version) return;
      if (!photo.startsWith("data:image/jpeg;base64,")) throw new Error("Preview unavailable");
      resetPrediction();
      thumbnail = photo;
      preview.src = photo;
      preview.hidden = false;
      drop.classList.add("has-image");
      remove.hidden = false;
      browse.textContent = "Replace image";
      status.textContent = file.name + " is ready.";
    } catch {
      if (current === version) status.textContent = "This image could not be read. Try another JPG or PNG.";
    } finally {
      if (current === version) {
        identify.disabled = !thumbnail || Boolean(prediction);
        submit.disabled = false;
      }
    }
  }

  browse.addEventListener("click", () => input.click());
  input.addEventListener("change", () => {
    if (input.files.length) readUpload(Array.from(input.files));
  });
  drop.addEventListener("dragover", event => {
    event.preventDefault();
    drop.classList.add("drag-active");
  });
  drop.addEventListener("dragleave", event => {
    if (!drop.contains(event.relatedTarget)) drop.classList.remove("drag-active");
  });
  drop.addEventListener("drop", event => {
    event.preventDefault();
    readUpload(Array.from(event.dataTransfer.files));
  });
  remove.addEventListener("click", () => {
    clearImage();
    status.textContent = "Image removed.";
    browse.focus();
  });
  modal.addEventListener("close", clearImage);

  function updateGuidance() {
    const item = categories[category.value];
    byId("material-icon").textContent = item.icon;
    byId("guidance-heading").textContent = label(category.value) + " guidance";
    for (const field of ["segregation", "recycling", "handling"]) byId(field).textContent = item[field];
  }
  category.addEventListener("change", updateGuidance);
  identify.addEventListener("click", () => {
    if (!thumbnail || prediction) return;
    prediction = materialNames[nextSample];
    nextSample = (nextSample + 1) % materialNames.length;
    byId("prediction").textContent = categories[prediction].icon + " " + label(prediction);
    category.value = prediction;
    updateGuidance();
    identify.disabled = true;
    byId("result-empty").hidden = true;
    form.hidden = false;
    status.textContent = "Sample prediction ready. Review the category before submitting.";
    category.focus();
  });

  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!modal.open || submit.disabled || !thumbnail || !prediction) return;
    // Limit the encoded preview to 64 KiB of characters before attempting a storage write.
    const entry = createReport({
      source: "identification-demo", predictedMaterial: prediction, material: category.value, outcome: "reported",
      site: byId("identify-site").value.trim(), weight: byId("identify-weight").valueAsNumber,
      photo: thumbnail.length <= 65536 ? thumbnail : ""
    });
    if (!Number.isFinite(entry.weight)) entry.weight = null;
    try {
      try {
        persistReport(entry);
      } catch (error) {
        if (error.name !== "QuotaExceededError" || !entry.photo) throw error;
        entry.photo = "";
        persistReport(entry);
      }
    } catch {
      feedback.textContent = "The report could not be saved. Allow browser storage or free space, then submit again.";
      return;
    }
    modal.close();
    showSubmittedReport(entry.id + " submitted and saved on this device." +
      (entry.photo ? "" : " The image was omitted to fit browser storage limits."));
  });
})();
