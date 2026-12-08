// ============================================================================
// FS25 Field Ledger — data layer
// Built-in reference data: liters and seed rates per hectare for every crop,
// and catalog sell prices (€/1000L at Easy difficulty) for crops and
// finished goods. Every farm can override these prices for itself by
// uploading its own economy.xml (see js/economy.js) — this file is just the
// shared fallback used wherever a farm hasn't (or a crop/product isn't
// covered by the uploaded file).
// ============================================================================

// ---------- Crops ----------
// The yield boost (%) the liters-per-hectare figures below were recorded at.
// The optional per-field yield boost (see app.js) is worked out against a
// 0%-boost baseline:
//   base yield  = liters / (1 + CATALOG_YIELD_BOOST)
//   field yield = base yield x (1 + the field's yield boost)
// If the figures below turn out to be recorded at a different boost, change
// this one number and everything follows.
const CATALOG_YIELD_BOOST = 100;

// price is null where no catalog sell price is available for the raw crop.
const CROPS = [
  { name: "Barley",           color: "#D2A736", liters: 19200,  seeds: 265,   price: 1146 },
  { name: "Canola",           color: "#C9D24A", liters: 11600,  seeds: 7,     price: 2190 },
  { name: "Carrots",          color: "#E07B2B", liters: 154000, seeds: 10,    price: 450 },
  { name: "Corn",             color: "#E8B923", liters: 18400,  seeds: 53,    price: 1515 },
  { name: "Cotton",           color: "#DCD3B8", liters: 9940,   seeds: 50,    price: 4212 },
  { name: "Graps",            color: "#6B3FA0", liters: 18400,  seeds: null,  price: null },
  { name: "Grass",            color: "#7C9A54", liters: 87400,  seeds: 160,   price: 147 },
  { name: "Green beans",      color: "#4F7A3D", liters: 13950,  seeds: 280,   price: 2232 },
  { name: "Long Grain Rice",  color: "#C7B682", liters: 18000,  seeds: 500,   price: 1668 },
  { name: "Oats",             color: "#BFA46F", liters: 11400,  seeds: 340,   price: 1917 },
  { name: "Oilseed Radish",   color: "#9B6B9E", liters: 9000,   seeds: 340,   price: null },
  { name: "Olives",           color: "#6E7F3D", liters: 18400,  seeds: null,  price: 2195 },
  { name: "Onion",            color: "#B5502D", liters: 70000,  seeds: 5,     price: null },
  { name: "Parsnips",         color: "#E4D9B8", liters: 139000, seeds: 10,    price: 453 },
  { name: "Peas",             color: "#5B8C3A", liters: 9600,   seeds: 250,   price: 3447 },
  { name: "Potato",           color: "#8B6239", liters: 82600,  seeds: 3733,  price: 762 },
  { name: "Red beet",         color: "#8B1E3F", liters: 115600, seeds: 40,    price: 420 },
  { name: "Rice",             color: "#E8E1CF", liters: 13200,  seeds: 156,   price: 3474 },
  { name: "Sorghum",          color: "#A0522D", liters: 16400,  seeds: 35,    price: 1593 },
  { name: "Soybeans",         color: "#C2B280", liters: 9000,   seeds: 214,   price: 3335 },
  { name: "Spinach",          color: "#2E5930", liters: 46200,  seeds: 10,    price: 690 },
  { name: "Sugar beet",       color: "#7A2E4A", liters: 115600, seeds: 34,    price: 588 },
  { name: "Sugarcane",        color: "#9BC53D", liters: 226800, seeds: 12000, price: 375 },
  { name: "Sunflowers",       color: "#E8A93B", liters: 10400,  seeds: 143,   price: 2427 },
  { name: "Wheat",            color: "#D9A441", liters: 17800,  seeds: 308,   price: 1227 },
];

function cropByName(name) {
  return CROPS.find(c => c.name === name) || null;
}

// ---------- Finished-goods prices ----------
// Catalog price is €/1000L at Easy difficulty.
const PRODUCT_PRICES = {
  "Barrel": 5382, "Bathtub": 5172, "Bread": 5611, "Bucket": 3912, "Buffalo Milk": 11109,
  "Buffalo Milk (bottled)": 8178, "Buffalo Mozzarella": 24551, "Butter": 3699, "Cake": 10710,
  "Canned Peas": 7872, "Canola Oil": 5994, "Carrot Soup": 2715, "Carton Roll": 8862,
  "Cement Brick": 4881, "Cement Bag": 3171, "Cereal": 12777, "Cheese": 5904, "Chili Pepper": 1533,
  "Chocolate": 6564, "Clothes": 33057, "Eggs": 4188, "Enoki": 1422, "Fabric": 16086, "Flour": 2340,
  "Furniture": 6375, "Garic": 1521, "Goat Milk": 9369, "Goat Milk (bottled)": 6792,
  "Goat Cheese": 5748, "Grape Juice": 5520, "Hay": 186, "Hay pellets": 837, "Honey": 3369,
  "Jarred Green Bean": 5712, "Kimchi": 1977, "Lettuce": 3303, "Manure": 111, "Milk": 2349,
  "Milk (bottled)": 1908, "Napa Cabbage": 1173, "Noodle Soup": 4701, "Olive Oil": 8751,
  "Oyster Mushroom": 2901, "Paper Roll": 9780, "Parsip Soup": 2671, "Planks": 4329,
  "Planks Long": 5895, "Potato Chips": 4563, "Potato Soup": 3798, "Prefab Wall": 15477,
  "Preserved Food Beetroot": 1689, "Preserved Food Carrots": 1770, "Preserved Food Parsnip": 1737,
  "Raisins": 5439, "Red Beet Soup": 2586, "Rice Bag": 4473, "Rice Box": 8226, "Rice Flour": 3110,
  "Rice Oil": 6420, "Rice Rolls": 4734, "Rice Saplings": 10041, "Roof Plate": 4905, "Rope": 15963,
  "Silage": 369, "Slurry": 111, "Spinach Bag": 2331, "Spring Onion": 1539, "Stones": 156,
  "Straw Pellets": 630, "Strawberries": 1515, "Sugar": 1578, "Sugar Beet Cut": 774,
  "Sunflower Oil": 6480, "Tomatoes": 1716, "Total Mixed Ration": 378, "Triple Soup": 2838,
  "Wood": 2937, "Wood Beam": 8871, "Wood Chips": 1608, "Wool": 2142,
};

function productPriceFor(name) {
  return Object.prototype.hasOwnProperty.call(PRODUCT_PRICES, name) ? PRODUCT_PRICES[name] : null;
}

// ---------- Difficulty ----------
// Normal sells at 60% and Hard at a third of the Easy catalog price, same
// as the in-game difficulty settings.
const DIFFICULTY_MULTIPLIERS = {
  easy:   { label: "Easy",   mult: 1 },
  normal: { label: "Normal", mult: 0.6 },
  hard:   { label: "Hard",   mult: 1 / 3 },
};

// ---------- Owned fields ----------
// Starting point for a brand-new farm — the person builds their own roster
// on the Field Ledger page. Every farm gets its own copy of this.
const DEFAULT_FIELDS = [];

// ---------- Productions (recipe chains) ----------
// Extensibility point: add another object to BUILTIN_PRODUCTIONS to wire in a
// new recipe. Nothing else in the codebase needs to change.
//
// Schema:
// {
//   id: unique string,
//   name: display name,
//   description: short blurb,
//   stages: [
//     {
//       id: unique-within-production stage id,
//       label: display label for this stage,
//       outputName: name of the good this stage produces (the LAST stage's
//                   outputName is looked up in PRODUCT_PRICES to price the sale),
//       recipes: [
//         { source: { type: "crop", name: "Barley" }, ratioIn: 30, ratioOut: 22 },
//         { source: { type: "stage", ref: "flour" },  ratioIn: 90, ratioOut: 45 },
//       ],
//       extraLabel: label for an editable "already produced / in storage" bonus amount
//     },
//   ],
// }
// Multiple recipes within one stage are summed (four grains all becoming flour).
// A stage's source is either a raw crop (pulled from the shared field roster)
// or a previous stage's output (multi-step chains like Flour -> Bread).
// Any two productions that end in the same outputName are automatically
// compared against each other on the Productions page.
//
// Starts empty per farm — build recipes with the in-page "Add a custom
// production" tool, or add entries here directly to ship them for every farm.
const BUILTIN_PRODUCTIONS = [];
