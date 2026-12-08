// ============================================================================
// FS25 Field Ledger — shared app logic (formatting, editable tables,
// aggregation, and the production compute engine). Farm-aware persistence
// lives in storage.js; sidebar rendering lives in navigation.js.
// ============================================================================

// ---------- Formatting ----------
// "." is always the decimal separator. Thousands are grouped with a space
// (not a comma) so large numbers stay readable without ever using ",".
function fmt(n, decimals = 0) {
  if (n === null || n === undefined || isNaN(n)) return "—";
  return Number(n)
    .toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
    .replace(/,/g, " ");
}

function euro(n) {
  if (n === null || n === undefined || isNaN(n)) return "—";
  return "€" + fmt(n, 0);
}

function uid() {
  return "f" + Math.random().toString(36).slice(2, 10);
}

// ---------- Escaping ----------
// escapeAttr: safe inside a "double-quoted" HTML attribute.
// escapeHtml: safe as HTML text content. Both are needed anywhere user-typed
// text (owned field names, farm names, custom recipe names) gets
// interpolated into innerHTML.
function escapeAttr(s) {
  return String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}

function escapeHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// Ensure every field has a stable id (older/seeded records may not have one).
function ensureIds(fields) {
  let changed = false;
  fields.forEach(f => { if (!f.id) { f.id = uid(); changed = true; } });
  if (changed) saveFields(fields);
  return fields;
}

// ---------- Custom productions (user-defined recipes) ----------
// Stored in the exact same shape the engine already understands
// (stages -> recipes[] -> source), so a custom production is just a
// production — no special-casing needed anywhere else. Each stage may
// carry an optional priceOverride (number); if absent, the engine looks
// the stage's outputName up in PRODUCT_PRICES like any built-in stage does.
//
// A recipe line's source can be:
//   { type: "crop",   name: "Sugar beet" }   — pulled from the field roster
//   { type: "stage",  ref: <stageId> }       — a previous stage in this same production
//   { type: "manual", name: "Milk" }         — an amount you enter by hand (not tracked
//                                              anywhere else, e.g. livestock products)

// Describes a production's recipe chain as plain text, e.g.
// "Sugar beet → Sugar  ·  Sugar + Milk → Chocolate"
function describeProductionRecipe(production) {
  return production.stages.map(stage => {
    const joiner = stage.recipes.length > 1 && stage.recipeMode === "sum" ? " or " : " + ";
    const inputs = stage.recipes.map(r => {
      if (r.source.type === "crop") {
        const restricted = Array.isArray(r.source.fieldIds) && r.source.fieldIds.length > 0;
        return restricted ? `${r.source.name} (specific fields)` : r.source.name;
      }
      if (r.source.type === "manual") return r.source.name;
      if (r.source.type === "stage") {
        const s = production.stages.find(s2 => s2.id === r.source.ref);
        return s ? s.outputName : "?";
      }
      return "?";
    }).join(joiner);
    return `${inputs} → ${stage.outputName}`;
  }).join("  ·  ");
}

// Turns a saved custom-production record into the same shape as BUILTIN_PRODUCTIONS.
function customToProduction(rec) {
  const stages = rec.stages.map(s => ({
    id: s.id,
    label: s.outputName,
    outputName: s.outputName,
    recipes: s.recipes,
    recipeMode: s.recipeMode === "sum" ? "sum" : "combine",
    extraLabel: `Stored ${s.outputName}`,
    priceOverride: typeof s.priceOverride === "number" ? s.priceOverride : null,
  }));
  const production = {
    id: rec.id,
    name: rec.name && rec.name.trim() ? rec.name.trim() : stages.map(s => s.outputName).join(" → "),
    custom: true,
    stages,
  };
  production.description = `Custom recipe · ${describeProductionRecipe(production)}`;
  return production;
}

function allProductions() {
  return [...BUILTIN_PRODUCTIONS, ...loadCustomProductions().map(customToProduction)];
}

// "3.4 months", "1 month", "under a month (0.4)"; null in, empty text out.
function formatMonths(months) {
  if (months === null || months === undefined) return "";
  if (months === 0) return "0 months";
  if (months < 1) return `under a month (${fmt(months, 1)})`;
  const rounded = Math.round(months * 10) / 10;
  return `${fmt(rounded, rounded % 1 ? 1 : 0)} ${rounded === 1 ? "month" : "months"}`;
}

// ---------- Field yield boost (optional) ----------
// Every crop's liters-per-hectare in data.js was recorded at
// CATALOG_YIELD_BOOST. A field can optionally carry its own yield boost
// This is opt-in: the "Adjust yield per field" switch is a browser-wide
// display preference, and while it's off every field simply uses the catalog
// liters. Boosts already entered are kept and apply again when it's turned
// back on.
const KEY_YIELD_ADJUST = `${LS_NS}_yield_adjust_v1`;
const YIELD_PERCENT_MIN = 0;
const YIELD_PERCENT_MAX = 100;
const YIELD_PRESETS = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100];

function yieldAdjustEnabled() {
  return readJSON(KEY_YIELD_ADJUST, false) === true;
}

// The boost saved on the field, in percent (100 when none, or when unusable).
function storedYieldPercent(f) {
  const v = parseFloat(f.yieldPct);
  if (!isFinite(v)) return 100;
  return Math.min(YIELD_PERCENT_MAX, Math.max(YIELD_PERCENT_MIN, v));
}

// Liters per hectare for this field's crop (null if the crop is unknown).
function fieldLitersPerHa(f) {
  const c = cropByName(f.crop);
  if (!c) return null;
  if (!yieldAdjustEnabled()) return c.liters;
  const baseYield = c.liters / (1 + CATALOG_YIELD_BOOST / 100);   // 0%-boost baseline
  return baseYield * (1 + storedYieldPercent(f) / 100);
}

// Total liters this field produces: liters/ha at its yield × hectares.
function fieldCropLiters(f) {
  const perHa = fieldLitersPerHa(f);
  return perHa === null ? 0 : perHa * (parseFloat(f.hectare) || 0);
}

// ---------- Crop chip ----------
function cropChip(name) {
  const c = cropByName(name);
  const color = c ? c.color : "#8a8672";
  return `<span class="crop-chip"><span class="crop-dot" aria-hidden="true" style="background:${color}"></span>${escapeHtml(name)}</span>`;
}

function cropOptions(selected) {
  return CROPS.map(c => `<option value="${c.name}" ${c.name === selected ? "selected" : ""}>${c.name}</option>`).join("");
}

// ---------- Editable field table (shared across Ledger / Income / Seeds pages) ----------
// extraCols: array of { header, render(field) -> html string } appended after Crop type
// options.yieldColumn: offer the optional "Adjust yield per field" switch and
// its Yield boost % column (Ledger and Income only — seed needs don't depend on yield).
function renderFieldTable(mountId, fields, extraCols, onChange, options) {
  const mount = document.getElementById(mountId);
  const withYield = !!(options && options.yieldColumn);
  const yieldOn = withYield && yieldAdjustEnabled();
  const rows = fields.map(f => `
    <tr data-id="${f.id}">
      <td class="col-owned"><input type="text" class="cell-input" value="${escapeAttr(f.owned)}" data-field="owned" aria-label="Owned field name" /></td>
      <td class="col-hectare num"><input type="number" step="0.01" min="0" class="cell-input num" value="${f.hectare}" data-field="hectare" aria-label="Hectares" /></td>
      <td class="col-crop">
        <label class="sr-only" for="crop-${f.id}">Crop type</label>
        <select id="crop-${f.id}" class="cell-select" data-field="crop">${cropOptions(f.crop)}</select>
      </td>
      ${yieldOn ? `<td class="col-yield num"><input type="number" step="0.1" min="${YIELD_PERCENT_MIN}" max="${YIELD_PERCENT_MAX}" class="cell-input num" value="${storedYieldPercent(f)}" list="yield-presets" inputmode="decimal" data-field="yieldPct" aria-label="Yield boost percent for ${escapeAttr(f.owned)}" /></td>` : ""}
      ${extraCols.map(c => `<td class="num muted">${c.render(f)}</td>`).join("")}
      <td class="col-remove"><button class="row-remove" type="button" title="Remove field" aria-label="Remove this field" data-remove="${f.id}">✕</button></td>
    </tr>
  `).join("");

  const ignoredYields = withYield && !yieldOn ? fields.filter(f => storedYieldPercent(f) !== 100).length : 0;
  const yieldControls = withYield ? `
    <div class="yield-option">
      <label class="map-option"><input type="checkbox" id="yield-adjust-toggle" ${yieldOn ? "checked" : ""} /> Adjust yield per field</label>
      <p class="panel-desc yield-hint">${yieldOn
        ? `Enter each field's yield boost (0–100%, decimals allowed, e.g. 77.5).`
        : "Off — every field uses the standard liters per hectare."}${ignoredYields ? ` Saved yield boosts on ${ignoredYields} field${ignoredYields === 1 ? "" : "s"} are ignored while this is off.` : ""}</p>
      <datalist id="yield-presets">${YIELD_PRESETS.map(v => `<option value="${v}"></option>`).join("")}</datalist>
    </div>` : "";

  mount.innerHTML = `
    ${yieldControls}
    <table class="ledger-table">
      <thead>
        <tr>
          <th>Owned field</th>
          <th class="num">Hectare</th>
          <th>Crop type</th>
          ${yieldOn ? `<th class="num col-yield">Yield boost %</th>` : ""}
          ${extraCols.map(c => `<th class="num">${c.header}</th>`).join("")}
          <th class="col-remove"><span class="sr-only">Remove</span></th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
    <div id="add-field-panel"></div>
  `;

  mount.querySelectorAll(".cell-input, .cell-select").forEach(el => {
    el.addEventListener("change", (e) => {
      const tr = e.target.closest("tr");
      const id = tr.getAttribute("data-id");
      const field = fields.find(f => f.id === id);
      if (!field) return;
      const key = e.target.getAttribute("data-field");
      if (key === "hectare") field[key] = Math.max(0, parseFloat(e.target.value) || 0);
      else if (key === "yieldPct") field[key] = storedYieldPercent({ yieldPct: e.target.value === "" ? 100 : e.target.value });
      else field[key] = e.target.value;
      saveFields(fields);
      onChange();
    });
  });

  mount.querySelectorAll("[data-remove]").forEach(btn => {
    btn.addEventListener("click", (e) => {
      const id = e.currentTarget.getAttribute("data-remove");
      const idx = fields.findIndex(f => f.id === id);
      if (idx >= 0) fields.splice(idx, 1);
      saveFields(fields);
      onChange();
    });
  });

  const yieldToggle = document.getElementById("yield-adjust-toggle");
  if (yieldToggle) {
    yieldToggle.addEventListener("change", () => {
      writeJSON(KEY_YIELD_ADJUST, yieldToggle.checked);
      onChange();
      const again = document.getElementById("yield-adjust-toggle");
      if (again) again.focus();   // the page re-renders; keep keyboard users where they were
    });
  }

  // ---------- Add a field: type the area in, or calculate it from a pass ----------
  // Area (ha) = speed (km/h) × width (m) × time (h) / 10 — the standard
  // "one pass at a steady speed and width" coverage formula. Inputs can be
  // given in km/h or mph, meters or feet, and hours plus minutes; everything
  // is converted to km/h, meters, and hours before that formula runs.
  function addField(hectare) {
    fields.push({ id: uid(), owned: "New field", hectare: Math.max(0, hectare || 0), crop: CROPS[0].name });
    saveFields(fields);
    onChange();
  }

  // Adds one ledger row per picked farmland, sized by the field area inside
  // it. mapField remembers which farmland a row came from so the picker can
  // mark it as already added.
  function addMapFarmlands(picked, withFieldNumbers) {
    picked.forEach(fl => {
      const owned = withFieldNumbers ? `${fl.label} (${fl.fields.map(f => f.label).join(" + ")})` : fl.label;
      fields.push({ id: uid(), owned, hectare: fl.hectare, crop: CROPS[0].name, mapField: `farmland:${fl.id}` });
    });
    saveFields(fields);
    onChange();
  }

  // ---------- Add from the map: upload the map's files, then pick farmlands ----------
  // Sizes come from js/mapfields.js: the field area inside each farmland, for
  // farmlands that contain a field. The result is stored per farm, so the files
  // only need uploading once per farm (or when the map changes).
  // Shown in both the upload and the list view of the map picker.
  function mapNoteHtml() {
    return `
      <div class="map-note" role="note">
        <p><strong>Standard fields only.</strong> The map files describe the fields the map shipped with.
        If a field has been changed — resized, merged, split, or added by a mod or editor — its size here
        won't match the game.</p>
        <p>For those fields, use Courseplay to get the field's work speed, work width and time, then enter
        them under <button type="button" class="link-btn" id="map-note-calc">Calculate it — from work speed, width &amp; time</button>.</p>
      </div>`;
  }

  function bindMapNote() {
    const btn = document.getElementById("map-note-calc");
    if (btn) btn.addEventListener("click", () => renderAddFieldPanel("calculator"));
  }

  function farmlandDetail(fl) {
    return fl.fields.map(f => f.partial ? `part of ${f.label} (${fmt(f.hectare, 2)} ha)` : f.label).join(" + ");
  }

  function renderMapPicker(forceUpload) {
    const panel = document.getElementById("add-field-panel");
    if (!panel) return;
    const data = loadFarmMapFields();

    if (!data || forceUpload) {
      panel.innerHTML = `
        <div class="mode-toggle-wrap">
          <div class="mode-toggle-label">Get field sizes per farmland from your map</div>
          <p class="panel-desc" style="margin:0 0 12px;">
            Lists each farmland that has a field in it, with the size of the field inside the
            farmland — not the size of the farmland itself. Farmlands without a field aren't listed.
            It needs two files from the map:
          </p>
          ${mapNoteHtml()}
          <div class="form-row map-files">
            <label>1. Map .i3d
              <input type="file" id="map-i3d-input" class="cell-input" accept=".i3d,.xml,application/xml,text/xml" />
            </label>
            <label>2. Farmland layer .grle
              <input type="file" id="map-grle-input" class="cell-input" accept=".grle" />
            </label>
          </div>
          <p class="panel-desc" style="margin:10px 0 0;">
            The .i3d is the large file named after the map. The layer is <code>infoLayer_farmlands.grle</code>
            in the same map's <code>data</code> folder.
          </p>
          <p class="panel-desc" style="margin:6px 0 12px;">
            Both files are read in your browser and never uploaded; only the resulting farmland list
            is kept, for this farm. Large maps (30 MB or more) can take a few seconds.
          </p>
          <div class="backup-actions">
            <button type="button" id="map-read-btn" class="add-row-btn" disabled>Read farmlands</button>
            <button type="button" id="map-back-btn" class="reset-btn" style="margin-top:0;">← ${data ? "Back to list" : "Back"}</button>
          </div>
          <p id="map-status" class="map-status" role="status" aria-live="polite"></p>
        </div>
      `;

      bindMapNote();
      const i3dInput = document.getElementById("map-i3d-input");
      const grleInput = document.getElementById("map-grle-input");
      const readBtn = document.getElementById("map-read-btn");
      const status = document.getElementById("map-status");
      const updateReadBtn = () => { readBtn.disabled = !(i3dInput.files[0] && grleInput.files[0]); };
      i3dInput.addEventListener("change", updateReadBtn);
      grleInput.addEventListener("change", updateReadBtn);

      document.getElementById("map-back-btn").addEventListener("click", () => {
        if (data) renderMapPicker(false); else renderAddFieldPanel("choice");
      });

      readBtn.addEventListener("click", async () => {
        status.className = "map-status";
        status.textContent = "Reading the map files… large maps can take a few seconds.";
        readBtn.disabled = true;
        i3dInput.disabled = true;
        grleInput.disabled = true;
        try {
          // Let the "Reading…" message paint before the heavy work starts.
          await new Promise(r => setTimeout(r, 30));
          await importMapFiles(i3dInput.files[0], grleInput.files[0]);
          renderMapPicker(false);
          const done = document.getElementById("map-status");
          if (done) done.textContent = "Map loaded. Select the farmlands you own.";
        } catch (err) {
          status.className = "map-status is-error";
          status.textContent = "Couldn't use those files: " + err.message;
          i3dInput.disabled = false;
          grleInput.disabled = false;
          updateReadBtn();
        }
      });
      return;
    }

    const showFieldNumbers = readJSON(KEY_SHOW_FIELD_NUMBERS, false) === true;
    const addedNames = new Set(fields.map(f => f.mapField).filter(Boolean));
    const empty = data.totalFarmlands - data.farmlands.length;
    const rows = data.farmlands.map((fl, i) => {
      const added = addedNames.has(`farmland:${fl.id}`);
      return `
        <li class="map-pick-item" data-id="${fl.id}" data-label="${escapeAttr(fl.label.toLowerCase())}" data-fields="${escapeAttr(fl.fields.map(f => f.label).join(" ").toLowerCase())}">
          <label class="map-pick-row ${added ? "is-added" : ""}">
            <input type="checkbox" value="${i}" ${added ? "disabled" : ""} />
            <span class="map-pick-name">${escapeHtml(fl.label)}
              <span class="map-pick-detail">${escapeHtml(farmlandDetail(fl))}</span>
            </span>
            ${added ? `<span class="map-pick-flag">In ledger</span>` : ""}
            <span class="map-pick-ha">${fmt(fl.hectare, 2)} ha</span>
          </label>
        </li>`;
    }).join("");

    panel.innerHTML = `
      <div class="mode-toggle-wrap">
        <div class="mode-toggle-label">Pick farmlands from ${escapeHtml(data.mapName)}</div>
        <p class="panel-desc" style="margin:0 0 10px;">
          ${fmt(data.farmlands.length)} farmlands have a field in them${data.totalFarmlands ? ` (${fmt(empty)} of the map's ${fmt(data.totalFarmlands)} farmlands have none and aren't listed)` : ""}.
          Each size is the field area inside that farmland, calculated from the field boundaries, so it
          can differ slightly from the in-game numbers. You can still edit any hectare value after adding.
          ${data.unplacedFields ? ` ${fmt(data.unplacedFields)} field${data.unplacedFields === 1 ? " couldn't" : "s couldn't"} be placed on a farmland and ${data.unplacedFields === 1 ? "is" : "are"} not included.` : ""}
        </p>
        ${mapNoteHtml()}
        <div class="map-owned">
          <label class="map-owned-label" for="map-owned-input">Savegame farmland.xml <span class="muted">(optional — ticks the farmlands you own)</span></label>
          <input type="file" id="map-owned-input" class="cell-input" accept=".xml,application/xml,text/xml" />
          <div class="map-owned-farm" id="map-owned-farm" hidden>
            <label for="map-owned-farm-select">Which farm is yours?</label>
            <select id="map-owned-farm-select" class="cell-select"></select>
          </div>
          <label class="map-option" id="map-owned-only-wrap" hidden><input type="checkbox" id="map-owned-only" checked /> Only show farmlands I own</label>
          <p id="map-owned-status" class="map-status" role="status" aria-live="polite"></p>
        </div>
        <label class="sr-only" for="map-filter">Filter farmlands by number</label>
        <input type="search" id="map-filter" class="cell-input map-filter" placeholder="Filter by farmland number, e.g. 12" autocomplete="off" />
        <label class="map-option"><input type="checkbox" id="map-show-fields" ${showFieldNumbers ? "checked" : ""} /> Show field numbers</label>
        <ul class="map-pick-list ${showFieldNumbers ? "show-fields" : ""}" id="map-pick-list">${rows}</ul>
        <p id="map-pick-empty" class="panel-desc" hidden>No farmlands match that filter.</p>
        <div class="backup-actions" style="margin-top:12px;">
          <button type="button" id="map-add-btn" class="add-row-btn" disabled>+ Add selected farmlands</button>
          <button type="button" id="map-back-btn" class="reset-btn" style="margin-top:0;">← Back</button>
          <button type="button" id="map-replace-btn" class="reset-btn" style="margin-top:0;">Replace map files</button>
          <button type="button" id="map-clear-btn" class="reset-btn" style="margin-top:0;">Remove map data</button>
        </div>
        <p id="map-status" class="map-status" role="status" aria-live="polite"></p>
      </div>
    `;

    bindMapNote();
    const list = document.getElementById("map-pick-list");
    const addBtn = document.getElementById("map-add-btn");
    const filter = document.getElementById("map-filter");

    function checkedBoxes() { return Array.from(list.querySelectorAll("input[type=checkbox]:checked")); }
    function updateAddButton() {
      const n = checkedBoxes().length;
      addBtn.disabled = n === 0;
      addBtn.textContent = n ? `+ Add ${n} selected farmland${n === 1 ? "" : "s"}` : "+ Add selected farmlands";
    }
    list.addEventListener("change", updateAddButton);

    const showToggle = document.getElementById("map-show-fields");
    const ownedOnly = document.getElementById("map-owned-only");
    let ownedIds = null;   // Set of farmland ids owned by the chosen farm, once a farmland.xml is read
    function applyFilter() {
      const q = filter.value.trim().toLowerCase();
      const withFields = showToggle.checked;
      let visible = 0;
      list.querySelectorAll(".map-pick-item").forEach(li => {
        const textMatch = !q || li.getAttribute("data-label").includes(q) || (withFields && li.getAttribute("data-fields").includes(q));
        const ownedMatch = !(ownedOnly.checked && ownedIds) || li.getAttribute("data-owned") === "1";
        const match = textMatch && ownedMatch;
        li.hidden = !match;
        if (match) visible++;
      });
      document.getElementById("map-pick-empty").hidden = visible > 0;
    }
    filter.addEventListener("input", applyFilter);
    showToggle.addEventListener("change", () => {
      writeJSON(KEY_SHOW_FIELD_NUMBERS, showToggle.checked);
      list.classList.toggle("show-fields", showToggle.checked);
      filter.placeholder = showToggle.checked ? "Filter by farmland or field number, e.g. 12" : "Filter by farmland number, e.g. 12";
      applyFilter();
    });
    if (showFieldNumbers) filter.placeholder = "Filter by farmland or field number, e.g. 12";

    // ---------- Optional: tick the farmlands you own from a savegame farmland.xml ----------
    const ownedInput = document.getElementById("map-owned-input");
    const ownedStatus = document.getElementById("map-owned-status");
    const farmWrap = document.getElementById("map-owned-farm");
    const farmSelect = document.getElementById("map-owned-farm-select");
    let owners = [];

    function listNumbers(ids) {
      return ids.length === 1 ? `${ids[0]}` : `${ids.slice(0, -1).join(", ")} and ${ids[ids.length - 1]}`;
    }

    function applyOwnership() {
      const farm = owners.find(o => String(o.farmId) === farmSelect.value) || owners[0];
      ownedIds = new Set(farm.farmlandIds);
      let ticked = 0;
      let inLedger = 0;
      list.querySelectorAll(".map-pick-item").forEach(li => {
        const owned = ownedIds.has(parseInt(li.getAttribute("data-id"), 10));
        li.setAttribute("data-owned", owned ? "1" : "0");
        const cb = li.querySelector("input[type=checkbox]");
        if (cb.disabled) { if (owned) inLedger++; return; }   // already in the ledger
        cb.checked = owned;
        if (owned) ticked++;
      });
      const listed = new Set(data.farmlands.map(f => f.id));
      const noField = farm.farmlandIds.filter(id => !listed.has(id));

      ownedOnly.checked = true;
      document.getElementById("map-owned-only-wrap").hidden = false;
      ownedStatus.className = "map-status";
      ownedStatus.textContent =
        `Farm ${farm.farmId} owns ${fmt(farm.farmlandIds.length)} farmland${farm.farmlandIds.length === 1 ? "" : "s"}. ` +
        (ticked ? `${fmt(ticked)} ticked below` : "Nothing new to add") +
        (inLedger ? `${ticked ? ", " : " — "}${fmt(inLedger)} already in your ledger` : "") + "." +
        (noField.length ? ` Farmland ${listNumbers(noField)} ${noField.length === 1 ? "has" : "have"} no field on this map, so ${noField.length === 1 ? "it isn't" : "they aren't"} listed.` : "");
      applyFilter();
      updateAddButton();
      list.scrollTop = 0;
    }

    ownedInput.addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        const parsed = parseOwnedFarmlandsXml(await file.text());
        if (!parsed.owners.length) {
          ownedIds = null;
          owners = [];
          farmWrap.hidden = true;
          document.getElementById("map-owned-only-wrap").hidden = true;
          ownedStatus.className = "map-status";
          ownedStatus.textContent = "No farmland is owned by any farm in that file yet, so your selection was left as it is.";
          applyFilter();
          return;
        }
        owners = parsed.owners;
        farmSelect.innerHTML = owners.map(o => `<option value="${o.farmId}">Farm ${o.farmId} (${fmt(o.farmlandIds.length)} farmland${o.farmlandIds.length === 1 ? "" : "s"})</option>`).join("");
        farmWrap.hidden = owners.length < 2;   // single player: only one owner, no choice to make
        applyOwnership();
      } catch (err) {
        ownedStatus.className = "map-status is-error";
        ownedStatus.textContent = "Couldn't use that file: " + err.message;
      }
    });
    farmSelect.addEventListener("change", applyOwnership);
    ownedOnly.addEventListener("change", applyFilter);

    addBtn.addEventListener("click", () => {
      const picked = checkedBoxes().map(cb => data.farmlands[parseInt(cb.value, 10)]).filter(Boolean);
      if (picked.length) addMapFarmlands(picked, showToggle.checked);
    });

    document.getElementById("map-back-btn").addEventListener("click", () => renderAddFieldPanel("choice"));
    document.getElementById("map-replace-btn").addEventListener("click", () => renderMapPicker(true));
    document.getElementById("map-clear-btn").addEventListener("click", () => {
      if (!window.confirm("Remove the stored farmland list for this farm? Rows already in your ledger keep their sizes.")) return;
      clearFarmMapFields();
      renderMapPicker(false);
    });
  }

  function renderAddFieldPanel(mode) {
    const panel = document.getElementById("add-field-panel");
    if (!panel) return;

    if (mode === "choice") {
      panel.innerHTML = `
        <div class="mode-toggle-wrap">
          <div class="mode-toggle-label">How do you want to set this field's area?</div>
          <div class="mode-toggle">
            <button type="button" class="mode-btn" id="add-field-manual">✍️ Type it in — I know the hectares</button>
            <button type="button" class="mode-btn" id="add-field-calc">🧮 Calculate it — from work speed, width &amp; time</button>
            ${typeof loadFarmMapFields === "function" ? `<button type="button" class="mode-btn mode-btn-wide" id="add-field-map">🗺️ Pick from your map — farmlands with the size of the field inside each</button>` : ""}
          </div>
          <button type="button" id="add-field-cancel" class="reset-btn" style="margin-top:10px;">Cancel</button>
        </div>
      `;
      document.getElementById("add-field-manual").addEventListener("click", () => addField(1));
      document.getElementById("add-field-calc").addEventListener("click", () => renderAddFieldPanel("calculator"));
      document.getElementById("add-field-cancel").addEventListener("click", () => renderAddFieldPanel("closed"));
      const mapBtn = document.getElementById("add-field-map");
      if (mapBtn) mapBtn.addEventListener("click", () => renderAddFieldPanel("map"));
      return;
    }

    if (mode === "map") {
      renderMapPicker();
      return;
    }

    if (mode === "calculator") {
      panel.innerHTML = `
        <div class="mode-toggle-wrap">
          <div class="mode-toggle-label">Calculate area from a pass</div>
          <p class="panel-desc" style="margin:0 0 14px;">Area = speed × width × time — the same math as covering the field once at a steady speed and width.</p>
          <div class="form-row calc-row">
            <label>Work speed
              <span class="calc-inline">
                <input type="number" id="calc-speed" min="0" step="any" value="12" aria-label="Work speed" />
                <select id="calc-speed-unit" aria-label="Speed unit">
                  <option value="kmh">km/h</option>
                  <option value="mph">mph</option>
                </select>
              </span>
            </label>
            <label>Work width
              <span class="calc-inline">
                <input type="number" id="calc-width" min="0" step="any" value="6" aria-label="Work width" />
                <select id="calc-width-unit" aria-label="Width unit">
                  <option value="m">meters</option>
                  <option value="ft">feet</option>
                </select>
              </span>
            </label>
            <label>Work time
              <span class="calc-inline">
                <input type="number" id="calc-time-hr" min="0" step="any" value="0" aria-label="Work time, hours" />
                <span class="calc-unit">hr</span>
                <input type="number" id="calc-time-min" min="0" step="any" value="30" aria-label="Work time, minutes" />
                <span class="calc-unit">min</span>
              </span>
            </label>
          </div>
          <div class="extra-row" style="border-top:none; padding:12px 0 0;">
            <span class="muted">Calculated area</span>
            <span class="stage-total" id="calc-result">— ha</span>
          </div>
          <div style="display:flex; gap:10px; margin-top:10px; flex-wrap:wrap;">
            <button type="button" id="calc-add-btn" class="add-row-btn">+ Add field with this area</button>
            <button type="button" id="calc-back-btn" class="reset-btn" style="margin-top:0;">← Back</button>
          </div>
        </div>
      `;

      function computeHa() {
        const speed = parseFloat(document.getElementById("calc-speed").value) || 0;
        const speedUnit = document.getElementById("calc-speed-unit").value;
        const width = parseFloat(document.getElementById("calc-width").value) || 0;
        const widthUnit = document.getElementById("calc-width-unit").value;
        const timeHrPart = parseFloat(document.getElementById("calc-time-hr").value) || 0;
        const timeMinPart = parseFloat(document.getElementById("calc-time-min").value) || 0;

        const speedKmh = speedUnit === "mph" ? speed * 1.60934 : speed;
        const widthM = widthUnit === "ft" ? width * 0.3048 : width;
        const timeHr = timeHrPart + timeMinPart / 60;

        return (speedKmh * widthM * timeHr) / 10;
      }

      function updatePreview() {
        const ha = computeHa();
        document.getElementById("calc-result").textContent = ha > 0 ? `${fmt(ha, 2)} ha` : "— ha";
      }

      ["calc-speed", "calc-speed-unit", "calc-width", "calc-width-unit", "calc-time-hr", "calc-time-min"].forEach(id => {
        const el = document.getElementById(id);
        el.addEventListener("input", updatePreview);
        el.addEventListener("change", updatePreview);
      });
      updatePreview();

      document.getElementById("calc-add-btn").addEventListener("click", () => {
        const ha = computeHa();
        if (!(ha > 0)) {
          alert("Enter a speed, width, and time greater than zero first.");
          return;
        }
        addField(Math.round(ha * 100) / 100);
      });
      document.getElementById("calc-back-btn").addEventListener("click", () => renderAddFieldPanel("choice"));
      return;
    }

    // "closed" (default): just the button that starts the flow.
    panel.innerHTML = `<button id="add-row" class="add-row-btn" type="button">+ Add field</button>`;
    document.getElementById("add-row").addEventListener("click", () => renderAddFieldPanel("choice"));
  }

  renderAddFieldPanel("closed");
}

// ---------- Stat cards ----------
// cards: array of { value, label }
function renderStatCards(mountId, cards) {
  const mount = document.getElementById(mountId);
  mount.style.gridTemplateColumns = `repeat(${cards.length}, 1fr)`;
  mount.innerHTML = cards.map(c => `
    <div class="stat-card"><div class="stat-value">${c.value}</div><div class="stat-label">${c.label}</div></div>
  `).join("");
}

// ---------- "No farms yet" empty state ----------
// A brand new install starts with zero farms (see storage.js), and the
// person can delete their way back down to zero later too, so every page
// that needs an active farm before it has anything to show renders this
// instead of its normal panels. Wires its own "+ Create a farm" button;
// the caller just needs to call its page's onDataChanged() afterward,
// which every page already defines to re-render from scratch.
function renderNoFarmState(mountId, message) {
  const mount = document.getElementById(mountId);
  mount.innerHTML = `
    <div class="panel no-farm-panel">
      <h2 class="panel-title">No farms yet</h2>
      <p class="panel-desc">
        ${message || "Create a farm to get started — every field, price, and recipe you add belongs to one."}
      </p>
      <button type="button" id="no-farm-add-btn" class="add-row-btn">+ Create a farm</button>
    </div>
  `;
  document.getElementById("no-farm-add-btn").addEventListener("click", () => {
    const name = window.prompt("Name your farm (e.g. your save-game name):", "Farm 1");
    if (name === null) return;
    addFarm(name);
    if (typeof onDataChanged === "function") onDataChanged();
  });
}

// ---------- Aggregation helpers ----------
function sumByCrop(fields, valueFn) {
  const map = new Map();
  fields.forEach(f => {
    const v = valueFn(f);
    map.set(f.crop, (map.get(f.crop) || 0) + v);
  });
  return Array.from(map.entries()).map(([crop, total]) => ({ crop, total }));
}

// fieldIds (optional): restrict the total to just these owned fields (by id) —
// e.g. "Field 19's Barley is earmarked for Beer." Omit/empty = every field
// growing that crop, same as before.
function cropTotalLiters(fields, cropName, fieldIds) {
  const c = cropByName(cropName);
  if (!c) return 0;
  const restrict = Array.isArray(fieldIds) && fieldIds.length > 0;
  return fields
    .filter(f => f.crop === cropName && (!restrict || fieldIds.includes(f.id)))
    .reduce((sum, f) => sum + fieldCropLiters(f), 0);
}

// ---------- Generic production compute engine ----------
// Runs every stage of a production in order, resolving crop and cross-stage
// inputs. Every stage's output gets its own price lookup (if that good has a
// price) — a farmer can always choose to sell at an earlier stage instead of
// processing further, so every stage is a real "sell now" option, not just
// the last one.
function computeProduction(production, fields, extras) {
  const stageResults = {};
  const stagesOut = [];
  const diffMult = DIFFICULTY_MULTIPLIERS[loadDifficulty()].mult;

  production.stages.forEach((stage, idx) => {
    const isFinal = idx === production.stages.length - 1;

    const lineResults = stage.recipes.map((recipe, ri) => {
      let available = 0;
      let sourceLabel = "";
      let fieldNote = null;
      let manualKey = null;
      if (recipe.source.type === "crop") {
        available = cropTotalLiters(fields, recipe.source.name, recipe.source.fieldIds);
        sourceLabel = recipe.source.name;
        const restricted = Array.isArray(recipe.source.fieldIds) && recipe.source.fieldIds.length > 0;
        if (restricted) {
          const names = fields.filter(f => recipe.source.fieldIds.includes(f.id)).map(f => f.owned);
          fieldNote = names.length ? names.join(", ") : "selected fields";
        }
      } else if (recipe.source.type === "stage") {
        available = (stageResults[recipe.source.ref] && stageResults[recipe.source.ref].total) || 0;
        const refStage = production.stages.find(s => s.id === recipe.source.ref);
        sourceLabel = refStage ? refStage.outputName : recipe.source.ref;
      } else if (recipe.source.type === "manual") {
        manualKey = `${production.id}:${stage.id}:manual:${ri}`;
        available = Math.max(0, parseFloat(extras[manualKey]) || 0);
        sourceLabel = recipe.source.name;
      }
      const converted = Math.floor(available * (recipe.ratioOut / recipe.ratioIn));
      // One cycle uses the recipe's "amount in", so this input alone keeps the
      // stage running for available / ratioIn cycles.
      const cycles = recipe.ratioIn > 0 ? available / recipe.ratioIn : 0;
      return { sourceLabel, fieldNote, available, ratioIn: recipe.ratioIn, ratioOut: recipe.ratioOut, converted, manualKey, cycles };
    });

    const extraKey = `${production.id}:${stage.id}`;
    const extraAmount = Math.max(0, parseFloat(extras[extraKey]) || 0);

    // "combine" = a real recipe: every line is required together, so output
    // is capped by whichever ingredient runs out first (the bottleneck).
    // "sum" (default) = interchangeable inputs that all add to one pool
    // (e.g. any of several grains becoming flour).
    const isCombine = stage.recipeMode === "combine" && lineResults.length > 1;
    const converted = isCombine
      ? Math.min(...lineResults.map(l => l.converted))
      : lineResults.reduce((s, l) => s + l.converted, 0);
    const total = converted + extraAmount;

    // How long the stage takes: cycles needed ÷ cycles per month (entered by
    // the person — it's a property of their production point, not something
    // the app can know). Combine = every input is used in each cycle, so the
    // scarcest input sets the cycle count; either/or = each input is its own
    // run, so the cycles add up. A part-cycle still takes a whole cycle.
    const cycleCounts = lineResults.map(l => l.cycles);
    const cyclesNeeded = Math.ceil((isCombine ? Math.min(...cycleCounts) : cycleCounts.reduce((s, c) => s + c, 0)) - 1e-9);
    const cyclesKey = `cpm:${production.id}:${stage.id}`;
    const cyclesPerMonth = Math.max(0, parseFloat(extras[cyclesKey]) || 0);
    const months = cyclesPerMonth > 0 ? cyclesNeeded / cyclesPerMonth : null;
    // Every line tied at the minimum is genuinely limiting — not just the first one found.
    const bottleneckIndices = isCombine
      ? lineResults.reduce((acc, l, i) => (l.converted === converted ? [...acc, i] : acc), [])
      : [];

    let price, priceSource, priceBasis = "avg", priceMonth = "";
    if (typeof stage.priceOverride === "number") {
      price = Math.round(stage.priceOverride * diffMult);
      priceSource = "override";
    } else {
      const resolved = applyAutoPriceBasis(resolveProductPrice(stage.outputName));
      price = resolved.price;
      priceSource = resolved.source;
      priceBasis = resolved.basis;
      priceMonth = resolved.peakMonth;
    }
    const lots = Math.floor(total / 1000);
    const income = price === null ? null : lots * price;

    stageResults[stage.id] = { total };
    stagesOut.push({
      id: stage.id,
      label: stage.label,
      outputName: stage.outputName,
      lines: lineResults,
      recipeMode: isCombine ? "combine" : "sum",
      bottleneckIndices,
      extraLabel: stage.extraLabel,
      extraKey,
      extraAmount,
      cyclesNeeded,
      cyclesKey,
      cyclesPerMonth,
      months,
      converted,
      total,
      isFinal,
      price,
      priceSource,
      priceBasis,
      priceMonth,
      lots,
      income,
      sellable: price !== null,
    });
  });

  // The "best" sell point is whichever stage nets the most income. Falls
  // back to the final stage (unpriced) if nothing in the chain is sellable.
  const sellable = stagesOut.filter(s => s.sellable);
  const best = sellable.length
    ? sellable.reduce((a, b) => (b.income > a.income ? b : a))
    : stagesOut[stagesOut.length - 1];

  return {
    production,
    stages: stagesOut,
    best,
    // legacy top-level fields mirror the best sell point
    productName: best ? best.outputName : "",
    productTotal: best ? best.total : 0,
    lots: best ? best.lots : 0,
    price: best ? best.price : null,
    income: best ? best.income : null,
  };
}

// ---------- Per-crop sell routes (Total Sell page) ----------
// For one crop, lists every way its harvest could be turned into money:
// selling it raw (if it has a crop price) and, for every production whose
// recipe starts with this crop, following that crop's own contribution
// forward through the chain. Simple pass-through stages (this crop's own
// isolated ratio math) are traced directly. Once the path hits a "combine"
// stage — a real recipe where every ingredient is required together — the
// crop's own harvest is no longer the only constraint, so from that point
// on this uses the production's actual, bottleneck-aware computed totals
// instead of a naive multiply (never overstates what a scarce co-ingredient,
// like Milk, actually allows). "Extra in storage" amounts are ignored here
// since they aren't tied to a specific crop's harvest.
function sellRoutesForCrop(cropName, fields, extras) {
  const crop = cropByName(cropName);
  if (!crop) return [];
  const cropTotal = cropTotalLiters(fields, cropName);
  const options = [];

  function priceIncome(stage, total) {
    const price = typeof stage.priceOverride === "number"
      ? Math.round(stage.priceOverride * DIFFICULTY_MULTIPLIERS[loadDifficulty()].mult)
      : applyAutoPriceBasis(resolveProductPrice(stage.outputName)).price;
    if (price === null) return null;
    const lots = Math.floor(total / 1000);
    return { price, lots, income: lots * price };
  }

  const rawSell = applyAutoPriceBasis(resolveCropPrice(cropName));
  if (rawSell.price !== null) {
    const lots = Math.floor(cropTotal / 1000);
    options.push({ label: "Sell raw", outputName: cropName, total: cropTotal, price: rawSell.price, lots, income: lots * rawSell.price });
  }

  allProductions().forEach(production => {
    let actual = null; // lazily computed only if a combine stage is hit
    const actualTotalFor = stageId => {
      if (!actual) actual = computeProduction(production, fields, extras || {});
      const s = actual.stages.find(st => st.id === stageId);
      return s ? s.total : 0;
    };

    production.stages.forEach((stage, stageIdx) => {
      stage.recipes.forEach(recipe => {
        if (recipe.source.type !== "crop" || recipe.source.name !== cropName) return;

        const restricted = Array.isArray(recipe.source.fieldIds) && recipe.source.fieldIds.length > 0;
        const sourceTotal = restricted ? cropTotalLiters(fields, cropName, recipe.source.fieldIds) : cropTotal;
        const fieldTag = restricted ? " (specific fields only)" : "";

        let amount = Math.floor(sourceTotal * (recipe.ratioOut / recipe.ratioIn));
        let curIdx = stageIdx;
        let shared = false;
        const path = [cropName + fieldTag];

        while (curIdx < production.stages.length) {
          const curStage = production.stages[curIdx];
          path.push(curStage.outputName);

          if (!shared && curStage.recipeMode === "combine" && curStage.recipes.length > 1) shared = true;
          if (shared) amount = actualTotalFor(curStage.id);

          const pi = priceIncome(curStage, amount);
          if (pi) {
            options.push({
              label: path.join(" → ") + (shared ? " (shared recipe)" : ""),
              outputName: curStage.outputName,
              total: amount,
              ...pi,
            });
          }
          const nextStage = production.stages[curIdx + 1];
          if (!nextStage) break;
          // Only follow a simple linear chain: the next stage must take this
          // stage's output as a source to trace this crop's path any further.
          const chainLine = nextStage.recipes.find(r => r.source.type === "stage" && r.source.ref === curStage.id);
          if (!chainLine) break;
          if (!shared) amount = Math.floor(amount * (chainLine.ratioOut / chainLine.ratioIn));
          curIdx += 1;
        }
      });
    });
  });

  return options;
}

function bestSellRoute(cropName, fields, extras) {
  const options = sellRoutesForCrop(cropName, fields, extras);
  if (!options.length) return null;
  return options.reduce((a, b) => (b.income > a.income ? b : a));
}
