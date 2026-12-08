// ============================================================================
// FS25 Field Ledger — economy.xml import (per farm)
// ============================================================================
// Every save game keeps its own economy.xml, and it holds that farm's real
// sell-price history — which drifts from the static Easy-difficulty numbers
// in data.js because of the in-game economy simulation and "great demand"
// events. Uploading it (on the Crop Reference page) lets every price shown
// anywhere in the app use the active farm's real numbers wherever the file
// covers that crop/product, falling back to the static catalog (scaled for
// the chosen difficulty) otherwise.
//
// economy.xml's <period> price history is always logged at the game's Hard
// difficulty baseline (factor 1.0) — GIANTS applies the Easy/Normal/Hard
// multiplier only at the actual point of sale, not when recording price
// history. That's true no matter which difficulty the save is actually
// played on. So every imported number is scaled from Hard to whichever
// difficulty the sidebar's "Sell-price difficulty" is set to — there's
// nothing to ask the person at upload time, and nothing that can drift out
// of sync, since the source side of that scale is a fixed constant, not a
// per-farm setting.
const ECONOMY_XML_BASE_DIFFICULTY = "hard";

// ---------- FS25 fillType name mapping ----------
// Our crop/product names (data.js) mostly match FS25's internal ALL_CAPS
// fillType identifiers once normalized (uppercase, spaces/hyphens ->
// underscores) — e.g. "Barley" -> "BARLEY", "Canola Oil" -> "CANOLA_OIL".
// The override tables below only need the exceptions, where FS25's actual
// identifier doesn't match that pattern (like "Corn" being fillType
// "MAIZE", or compound names FS25 runs together without an underscore).
function normalizeToFillType(name) {
  return name.trim().toUpperCase().replace(/[\s-]+/g, "_");
}

const CROP_FILLTYPE_OVERRIDES = {
  "Carrots": "CARROT",
  "Corn": "MAIZE",
  "Graps": "GRAPE",
  "Green beans": "GREENBEAN",
  "Long Grain Rice": "RICELONGGRAIN",
  "Oats": "OAT",
  "Oilseed Radish": "OILSEEDRADISH",
  "Olives": "OLIVE",
  "Parsnips": "PARSNIP",
  "Peas": "PEA",
  "Red beet": "BEETROOT",
  "Soybeans": "SOYBEAN",
  "Sugar beet": "SUGARBEET",
  "Sunflowers": "SUNFLOWER",
};

const PRODUCT_FILLTYPE_OVERRIDES = {
  "Buffalo Milk": "BUFFALOMILK",
  "Buffalo Milk (bottled)": "BUFFALOMILK_BOTTLED",
  "Buffalo Mozzarella": "BUFFALOMOZZARELLA",
  "Carrot Soup": "SOUPCANSCARROTS",
  "Carton Roll": "CARTONROLL",
  "Cement Brick": "CEMENTBRICKS",
  "Cement Bag": "CEMENT",
  "Chili Pepper": "CHILLI",
  "Eggs": "EGG",
  "Garic": "GARLIC",
  "Goat Milk": "GOATMILK",
  "Goat Milk (bottled)": "GOATMILK_BOTTLED",
  "Goat Cheese": "GOATCHEESE",
  "Grape Juice": "GRAPEJUICE",
  "Jarred Green Bean": "JARRED_GREENBEAN",
  "Kimchi": "FERMENTEDNAPACABBAGE",
  "Milk (bottled)": "MILK_BOTTLED",
  "Napa Cabbage": "NAPACABBAGE",
  "Noodle Soup": "NOODLESOUP",
  "Oyster Mushroom": "OYSTER",
  "Paper Roll": "PAPERROLL",
  "Parsip Soup": "SOUPCANSPARSNIP",
  "Potato Chips": "POTATOCHIPS",
  "Potato Soup": "SOUPCANSPOTATO",
  "Prefab Wall": "PREFABWALL",
  "Preserved Food Beetroot": "PRESERVEDBEETROOT",
  "Preserved Food Carrots": "PRESERVEDCARROTS",
  "Preserved Food Parsnip": "PRESERVEDPARSNIP",
  "Red Beet Soup": "SOUPCANSBEETROOT",
  "Rice Bag": "RICE_BAGS",
  "Rice Box": "RICE_BOXES",
  "Rice Flour": "RICEFLOUR",
  "Rice Rolls": "RICEROLLS",
  "Rice Saplings": "RICESAPLINGS",
  "Roof Plate": "ROOFPLATES",
  "Slurry": "LIQUIDMANURE",
  "Spinach Bag": "SPINACH_BAGS",
  "Stones": "STONE",
  "Strawberries": "STRAWBERRY",
  "Sugar Beet Cut": "SUGARBEET_CUT",
  "Tomatoes": "TOMATO",
  "Triple Soup": "SOUPCANSMIXED",
  "Wood Beam": "WOODBEAM",
  "Wood Chips": "WOODCHIPS",
};

// ---------- Price periods -> months ----------
// economy.xml labels each of a good's 12 prices with a period, in calendar
// order from early spring (March) to late winter (February). Each period is
// one month, so the month a price peaks in can be named directly.
const ECONOMY_PERIOD_ORDER = [
  "EARLY_SPRING", "MID_SPRING", "LATE_SPRING",
  "EARLY_SUMMER", "MID_SUMMER", "LATE_SUMMER",
  "EARLY_AUTUMN", "MID_AUTUMN", "LATE_AUTUMN",
  "EARLY_WINTER", "MID_WINTER", "LATE_WINTER",
];
const ECONOMY_PERIOD_MONTHS = [
  "March", "April", "May", "June", "July", "August",
  "September", "October", "November", "December", "January", "February",
];

// ["EARLY_WINTER"] -> "December"; ties join with " / " ("March / June").
// Returns "" when there's nothing to name.
function peakMonthsLabel(periods) {
  if (!Array.isArray(periods) || !periods.length) return "";
  return periods
    .map(p => ECONOMY_PERIOD_MONTHS[ECONOMY_PERIOD_ORDER.indexOf(p)])
    .filter(Boolean)
    .join(" / ");
}

// ---------- Parsing ----------
// Returns { crops, products, fillTypeCount, matchedCropCount,
// matchedProductCount }, where crops/products are keyed by our own
// name (e.g. "Wheat", "Bread") with { avg, min, max } across whatever
// <period> entries that fillType's <history> has (FS25 tracks the last 12).
// avg is what every price display in the app uses; min/max are shown
// alongside it as the year's range, since a single average can hide how
// much a price swings. Throws a user-readable Error on malformed input.
function parseEconomyXml(xmlText) {
  const cleaned = xmlText.replace(/^\uFEFF/, ""); // strip a leading BOM if present
  let doc;
  try {
    doc = new DOMParser().parseFromString(cleaned, "application/xml");
  } catch (e) {
    throw new Error("Couldn't parse that file as XML.");
  }
  if (!doc || doc.getElementsByTagName("parsererror").length) {
    throw new Error("That file doesn't look like valid XML.");
  }
  const fillTypeEls = Array.from(doc.getElementsByTagName("fillType"));
  if (!fillTypeEls.length) {
    throw new Error("That doesn't look like an FS25 economy.xml file — no <economy><fillTypes> section found.");
  }

  const byFillType = {};
  fillTypeEls.forEach(el => {
    const name = el.getAttribute("fillType");
    if (!name) return;
    const periods = Array.from(el.getElementsByTagName("period"));
    if (!periods.length) return;
    // Each price keeps the period it belongs to: the period="" label when the
    // file has one, otherwise its position in the calendar-ordered list.
    const entries = periods
      .map((p, i) => ({ value: parseFloat(p.textContent), period: p.getAttribute("period") || ECONOMY_PERIOD_ORDER[i] || null }))
      .filter(x => !isNaN(x.value));
    if (!entries.length) return;
    const values = entries.map(x => x.value);
    const sum = values.reduce((a, b) => a + b, 0);
    const maxValue = Math.max(...values);
    byFillType[name] = {
      avg: Math.round(sum / values.length),
      min: Math.round(Math.min(...values)),
      max: Math.round(maxValue),
      // Every period that reaches the maximum (usually one).
      maxPeriods: entries.filter(x => x.value === maxValue && x.period).map(x => x.period),
    };
  });

  const crops = {};
  let matchedCropCount = 0;
  CROPS.forEach(c => {
    const fillType = CROP_FILLTYPE_OVERRIDES[c.name] || normalizeToFillType(c.name);
    if (byFillType[fillType]) {
      crops[c.name] = byFillType[fillType];
      matchedCropCount++;
    }
  });

  const products = {};
  let matchedProductCount = 0;
  Object.keys(PRODUCT_PRICES).forEach(name => {
    const fillType = PRODUCT_FILLTYPE_OVERRIDES[name] || normalizeToFillType(name);
    if (byFillType[fillType]) {
      products[name] = byFillType[fillType];
      matchedProductCount++;
    }
  });

  return {
    crops,
    products,
    fillTypeCount: Object.keys(byFillType).length,
    matchedCropCount,
    matchedProductCount,
  };
}

// ---------- Per-farm storage ----------
// Scoped the same way fields/difficulty/etc. are (see storage.js) — always
// the active farm, so switching farms in the sidebar switches which
// economy data (if any) prices are resolved against.
function loadFarmEconomy() {
  const farmId = getActiveFarmId();
  if (!farmId) return null;
  return readJSON(scopedKey("economy", farmId), null);
}

function saveFarmEconomy(data) {
  const farmId = getActiveFarmId();
  if (!farmId) return;
  writeJSON(scopedKey("economy", farmId), data);
}

function clearFarmEconomy() {
  const farmId = getActiveFarmId();
  if (!farmId) return;
  localStorage.removeItem(scopedKey("economy", farmId));
}

// ---------- Price resolution ----------
// Every price shown anywhere in the app should go through one of these two
// functions rather than reading CROPS/PRODUCT_PRICES directly, so uploading
// economy.xml automatically takes effect everywhere at once.
// Returns { price, source, min?, max? } where source is "economy" (from
// the uploaded file, scaled from the difficulty it was recorded at to
// whichever difficulty is currently selected — see scaleFromEconomyDifficulty
// below), "catalog" (the static reference table, scaled the same way from
// its Easy baseline), or null (no price available from either).
// economy.xml's price history is always recorded at the Hard baseline (see
// ECONOMY_XML_BASE_DIFFICULTY above) — this scales it from there to
// whichever difficulty is currently selected, the same way the catalog
// already scales its own Easy-baseline numbers.
function scaleFromEconomyDifficulty(value, economyDifficulty, targetDifficulty) {
  const fromMult = DIFFICULTY_MULTIPLIERS[economyDifficulty] ? DIFFICULTY_MULTIPLIERS[economyDifficulty].mult : 1;
  const toMult = DIFFICULTY_MULTIPLIERS[targetDifficulty] ? DIFFICULTY_MULTIPLIERS[targetDifficulty].mult : 1;
  return value * (toMult / fromMult);
}

// ---------- Auto-price basis for productions (optional) ----------
// When a production stage's price is left on auto, it normally uses the
// average of the save's price history. This browser-wide preference lets the
// person value auto-priced goods at the history's maximum instead.
// Maximum only exists where an uploaded economy.xml covers the good — the
// static catalog holds a single price per good, so those keep that price.
const KEY_PRICE_BASIS = `${LS_NS}_auto_price_basis_v1`;   // "avg" (default) | "max"

function autoPriceBasis() {
  return readJSON(KEY_PRICE_BASIS, "avg") === "max" ? "max" : "avg";
}

function setAutoPriceBasis(basis) {
  writeJSON(KEY_PRICE_BASIS, basis === "max" ? "max" : "avg");
}

// Takes a resolveCropPrice/resolveProductPrice result and returns
// { price, source, basis } using the chosen basis. basis is "max" only when a
// maximum was actually used; "avg" otherwise (including catalog prices, which
// have no maximum, and goods with no price at all).
function applyAutoPriceBasis(resolved) {
  // peakMonth names the month the price peaks in (from the save's history);
  // it's shown whichever basis is chosen. Empty for catalog prices.
  const peakMonth = resolved.source === "economy" ? peakMonthsLabel(resolved.maxPeriods) : "";
  if (autoPriceBasis() === "max" && resolved.source === "economy" && typeof resolved.max === "number") {
    return { price: resolved.max, source: resolved.source, basis: "max", peakMonth };
  }
  return { price: resolved.price, source: resolved.source, basis: "avg", peakMonth };
}

// Did the saved economy data come from an import that recorded peak months?
// true / false, or null when no economy.xml has been uploaded for this farm.
function economyHasPeakMonths() {
  const econ = loadFarmEconomy();
  if (!econ) return null;
  const all = Object.values(econ.crops || {}).concat(Object.values(econ.products || {}));
  return all.length ? all.every(x => Array.isArray(x.maxPeriods)) : null;
}

function resolveCropPrice(cropName) {
  const econ = loadFarmEconomy();
  const hit = econ && econ.crops ? econ.crops[cropName] : null;
  if (hit) {
    const diff = loadDifficulty();
    return {
      price: Math.round(scaleFromEconomyDifficulty(hit.avg, ECONOMY_XML_BASE_DIFFICULTY, diff)),
      source: "economy",
      min: Math.round(scaleFromEconomyDifficulty(hit.min, ECONOMY_XML_BASE_DIFFICULTY, diff)),
      max: Math.round(scaleFromEconomyDifficulty(hit.max, ECONOMY_XML_BASE_DIFFICULTY, diff)),
      maxPeriods: hit.maxPeriods,
    };
  }

  const c = cropByName(cropName);
  if (!c || c.price === null) return { price: null, source: null };
  const diff = loadDifficulty();
  return { price: Math.round(c.price * DIFFICULTY_MULTIPLIERS[diff].mult), source: "catalog" };
}

function resolveProductPrice(productName) {
  const econ = loadFarmEconomy();
  const hit = econ && econ.products ? econ.products[productName] : null;
  if (hit) {
    const diff = loadDifficulty();
    return {
      price: Math.round(scaleFromEconomyDifficulty(hit.avg, ECONOMY_XML_BASE_DIFFICULTY, diff)),
      source: "economy",
      min: Math.round(scaleFromEconomyDifficulty(hit.min, ECONOMY_XML_BASE_DIFFICULTY, diff)),
      max: Math.round(scaleFromEconomyDifficulty(hit.max, ECONOMY_XML_BASE_DIFFICULTY, diff)),
      maxPeriods: hit.maxPeriods,
    };
  }

  const base = productPriceFor(productName);
  if (base === null) return { price: null, source: null };
  const diff = loadDifficulty();
  return { price: Math.round(base * DIFFICULTY_MULTIPLIERS[diff].mult), source: "catalog" };
}
