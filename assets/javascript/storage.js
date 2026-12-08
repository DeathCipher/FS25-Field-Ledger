// ============================================================================
// FS25 Field Ledger — storage layer (multi-farm aware)
// ============================================================================
// Every save game the person plays ("farm") gets its own slice of
// localStorage: its own owned-field roster, difficulty setting, custom
// production recipes, and in-progress "extra in storage" amounts.
//
// A brand new install starts with zero farms — nothing is created
// automatically. The person adds their first farm explicitly (see
// "+ New farm" in the sidebar, or "+ Add farm" on the Overview page), and
// every farm-scoped load*/save* function below simply no-ops or returns an
// empty value until an active farm actually exists.
//
// Everything else in the app — app.js, navigation.js, and every page's
// inline script — keeps calling loadFields()/saveFields()/loadDifficulty()/
// saveDifficulty()/loadCustomProductions()/saveCustomProductions()/
// loadProductionExtras()/saveProductionExtras() exactly as before. Those
// functions now silently read/write whichever farm is currently active, so
// no other module needs to know farms exist at all.

const LS_NS = "fs25_ledger";
const KEY_FARMS = `${LS_NS}_farms_v1`;
const KEY_ACTIVE_FARM = `${LS_NS}_active_farm_v1`;

function scopedKey(name, farmId) {
  return `${LS_NS}_${name}_v1::${farmId}`;
}

function farmUid() {
  return "farm_" + Math.random().toString(36).slice(2, 10);
}

function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (e) {
    return fallback;
  }
}

function writeJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (e) {
    // Storage unavailable or full (e.g. private browsing quota) — the app
    // keeps working for this session, it just won't persist the change.
    return false;
  }
}

// ---------- Farms registry ----------
function loadFarms() {
  const farms = readJSON(KEY_FARMS, []);
  return Array.isArray(farms) ? farms : [];
}

function saveFarms(list) {
  writeJSON(KEY_FARMS, list);
}

function getActiveFarmId() {
  const farms = loadFarms();
  if (!farms.length) return null;
  const stored = localStorage.getItem(KEY_ACTIVE_FARM);
  if (stored && farms.some(f => f.id === stored)) return stored;
  // Stored pointer is missing/stale (e.g. that farm was deleted elsewhere) —
  // fall back to the first farm and persist the correction.
  localStorage.setItem(KEY_ACTIVE_FARM, farms[0].id);
  return farms[0].id;
}

function setActiveFarmId(id) {
  localStorage.setItem(KEY_ACTIVE_FARM, id);
}

function activeFarm() {
  const id = getActiveFarmId();
  return loadFarms().find(f => f.id === id) || null;
}

function addFarm(name) {
  const farms = loadFarms();
  const farm = { id: farmUid(), name: (name || "").trim() || `Farm ${farms.length + 1}`, createdAt: Date.now() };
  farms.push(farm);
  saveFarms(farms);
  writeJSON(scopedKey("fields", farm.id), []);
  localStorage.setItem(scopedKey("difficulty", farm.id), "easy");
  writeJSON(scopedKey("custom_productions", farm.id), []);
  writeJSON(scopedKey("production_extras", farm.id), {});
  setActiveFarmId(farm.id);
  return farm;
}

function renameFarm(id, name) {
  const farms = loadFarms();
  const farm = farms.find(f => f.id === id);
  if (!farm) return;
  const trimmed = (name || "").trim();
  if (trimmed) farm.name = trimmed;
  saveFarms(farms);
}

// Removes a farm and every piece of data scoped to it. The person can
// delete their way down to zero farms if they want — an empty farm list is
// a fully supported state (see the "no farms yet" empty state on every
// farm-scoped page), not just an initial-only condition. Returns true if a
// farm with that id existed and was removed.
function deleteFarm(id) {
  let farms = loadFarms();
  if (!farms.some(f => f.id === id)) return false;
  const wasActive = getActiveFarmId() === id;
  farms = farms.filter(f => f.id !== id);
  saveFarms(farms);
  ["fields", "difficulty", "custom_productions", "production_extras", "economy", "mapfields"].forEach(name =>
    localStorage.removeItem(scopedKey(name, id))
  );
  if (wasActive) {
    if (farms.length) setActiveFarmId(farms[0].id);
    else localStorage.removeItem(KEY_ACTIVE_FARM);
  }
  return true;
}

// Read-only snapshot of another farm's fields, without switching to it.
// Used by the farm management table on the Overview page.
function farmFieldsSnapshot(farmId) {
  return readJSON(scopedKey("fields", farmId), []);
}

// ---------- Per-farm data (always scoped to whichever farm is active) ----------
function loadFields() {
  const farmId = getActiveFarmId();
  if (!farmId) return [];
  const existing = readJSON(scopedKey("fields", farmId), null);
  if (existing) return existing;
  const seed = DEFAULT_FIELDS.map(f => ({ ...f }));
  writeJSON(scopedKey("fields", farmId), seed);
  return seed;
}

function saveFields(fields) {
  const farmId = getActiveFarmId();
  if (!farmId) return;
  writeJSON(scopedKey("fields", farmId), fields);
}

function loadDifficulty() {
  const farmId = getActiveFarmId();
  const v = farmId ? localStorage.getItem(scopedKey("difficulty", farmId)) : null;
  return DIFFICULTY_MULTIPLIERS[v] ? v : "easy";
}

function saveDifficulty(v) {
  const farmId = getActiveFarmId();
  if (!farmId) return;
  localStorage.setItem(scopedKey("difficulty", farmId), v);
}

function loadCustomProductions() {
  const farmId = getActiveFarmId();
  if (!farmId) return [];
  return readJSON(scopedKey("custom_productions", farmId), []);
}

function saveCustomProductions(list) {
  const farmId = getActiveFarmId();
  if (!farmId) return;
  writeJSON(scopedKey("custom_productions", farmId), list);
}

function loadProductionExtras() {
  const farmId = getActiveFarmId();
  if (!farmId) return {};
  return readJSON(scopedKey("production_extras", farmId), {});
}

function saveProductionExtras(obj) {
  const farmId = getActiveFarmId();
  if (!farmId) return;
  writeJSON(scopedKey("production_extras", farmId), obj);
}

// ---------- Backup / restore (every farm at once) ----------
// Everything lives only in this browser's localStorage, so it's one
// "clear site data" click away from being gone. Exporting bundles every
// farm into one plain JSON file the person can keep as a backup or move to
// another browser/computer; importing replaces everything currently stored.
function exportAllFarmsData() {
  const farms = loadFarms();
  return {
    format: "fs25-field-ledger-backup",
    version: 1,
    exportedAt: new Date().toISOString(),
    activeFarmId: getActiveFarmId(),
    farms: farms.map(f => ({
      id: f.id,
      name: f.name,
      createdAt: f.createdAt,
      fields: readJSON(scopedKey("fields", f.id), []),
      difficulty: localStorage.getItem(scopedKey("difficulty", f.id)) || "easy",
      customProductions: readJSON(scopedKey("custom_productions", f.id), []),
      productionExtras: readJSON(scopedKey("production_extras", f.id), {}),
      economy: readJSON(scopedKey("economy", f.id), null),
      mapFields: readJSON(scopedKey("mapfields", f.id), null),
    })),
  };
}

// Throws with a user-readable message if the payload doesn't look like a
// backup this app produced. Otherwise wipes every farm currently stored and
// replaces it with the payload's farms.
function importAllFarmsData(payload) {
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.farms) || !payload.farms.length) {
    throw new Error("That file doesn't look like a Field Ledger backup.");
  }

  loadFarms().forEach(f => {
    ["fields", "difficulty", "custom_productions", "production_extras", "economy", "mapfields"].forEach(name =>
      localStorage.removeItem(scopedKey(name, f.id))
    );
  });

  const farms = payload.farms.map((f, i) => ({
    id: (typeof f.id === "string" && f.id) || farmUid(),
    name: (typeof f.name === "string" && f.name.trim()) || `Farm ${i + 1}`,
    createdAt: typeof f.createdAt === "number" ? f.createdAt : Date.now(),
  }));
  saveFarms(farms);

  payload.farms.forEach((f, i) => {
    const id = farms[i].id;
    writeJSON(scopedKey("fields", id), Array.isArray(f.fields) ? f.fields : []);
    localStorage.setItem(scopedKey("difficulty", id), DIFFICULTY_MULTIPLIERS[f.difficulty] ? f.difficulty : "easy");
    writeJSON(scopedKey("custom_productions", id), Array.isArray(f.customProductions) ? f.customProductions : []);
    writeJSON(scopedKey("production_extras", id), (f.productionExtras && typeof f.productionExtras === "object") ? f.productionExtras : {});
    if (f.economy && typeof f.economy === "object") {
      writeJSON(scopedKey("economy", id), f.economy);
    }
    if (f.mapFields && typeof f.mapFields === "object" && Array.isArray(f.mapFields.farmlands)) {
      writeJSON(scopedKey("mapfields", id), f.mapFields);
    }
  });

  const activeId = farms.some(f => f.id === payload.activeFarmId) ? payload.activeFarmId : farms[0].id;
  setActiveFarmId(activeId);
}
