// ============================================================================
// FS25 Field Ledger — farmland field sizes (map .i3d + farmland .grle import)
// ============================================================================
// Works out, for every farmland on a Farming Simulator map, how much field
// lies inside it, so the ledger can be filled with real sizes. Farmlands that
// contain no field are left out.
//
// Two files from the map are needed, because the information is split:
//   1. The map's main .i3d      — holds every field's boundary (corner points).
//   2. infoLayer_farmlands.grle — an image where each pixel's value is the ID
//                                 of the farmland covering that spot of the map
//                                 (255 = not buyable).
//
// How it works
//   - Field area is the polygon area of its boundary on the ground plane (x/z,
//     meters) / 10 000 = hectares. Rectangular fields (fieldDimensions) too.
//   - Each field's boundary is laid over the farmland image to see which
//     farmland(s) it covers. A field that straddles two farmlands is split
//     between them in proportion to the ground it covers in each.
//   - A farmland's size here is the sum of the field area inside it — NOT the
//     size of the farmland itself.
//   - The image doesn't say how big the map is, so the map size is found by
//     trying common sizes and keeping the one where fields fall cleanly inside
//     single farmlands. If nothing lines up, the import stops with an error
//     rather than guessing.
//
// Privacy / performance
//   Both files are read locally in the browser and never uploaded. Only the
//   "fields" section of the (30+ MB) .i3d is parsed as XML; the rest is skipped
//   by plain string search. Only the resulting farmland list is stored (per
//   farm, in localStorage), not the files.
//
// Depends on: storage.js (readJSON, writeJSON, scopedKey, getActiveFarmId).

const MAP_FIELDS_MAX_BYTES = 400 * 1024 * 1024;
const GRLE_MAX_PIXELS = 1 << 28;
const MAP_SIZE_CANDIDATES = [512, 1024, 2048, 4096, 8192, 16384];
const MIN_ALIGNMENT_SCORE = 0.9;   // avg share of a field inside its main farmland
const MIN_FARMLAND_SHARE = 0.05;   // ignore slivers (edge noise) below 5% of a field
const NOT_BUYABLE = 255;

// Display preference (global, not per farm): show which field(s) sit in each farmland.
const KEY_SHOW_FIELD_NUMBERS = `${LS_NS}_show_field_numbers_v1`;

// ---------- .i3d: field boundaries ----------

// Returns the markup of the <TransformGroup name="fields"> element (and
// everything inside it) without parsing the whole document.
function extractFieldsSection(text) {
  const open = /<TransformGroup\s+name="fields"[^>]*>/.exec(text);
  if (!open) {
    throw new Error(
      "No \"fields\" group was found in the .i3d. Make sure it's the map's main .i3d (named after the map, e.g. mapXX.i3d), not a different scene file."
    );
  }

  const tagRe = /<(\/?)TransformGroup\b[^>]*>/g;
  tagRe.lastIndex = open.index;
  let depth = 0;
  let end = -1;
  let m;
  while ((m = tagRe.exec(text))) {
    if (m[1]) depth--;
    else if (!m[0].endsWith("/>")) depth++;
    if (depth === 0) { end = tagRe.lastIndex; break; }
  }
  if (end === -1) throw new Error("The \"fields\" group in the .i3d is incomplete — the file may be truncated or damaged.");
  return text.slice(open.index, end);
}

function elementChildren(node) {
  const out = [];
  for (let n = node.firstChild; n; n = n.nextSibling) if (n.nodeType === 1) out.push(n);
  return out;
}

function childByName(node, name) {
  return elementChildren(node).find(c => c.getAttribute("name") === name) || null;
}

function parseVec(str, fallback) {
  if (!str) return fallback.slice();
  const parts = str.trim().split(/\s+/).map(Number);
  return parts.length >= 3 && parts.every(isFinite) ? parts : fallback.slice();
}

// Ground-plane transform of one node: scale, then rotation about the vertical
// axis, then translation — the part of an i3d transform that matters for
// where a point lands on the map.
function groundTransform(node) {
  const t = parseVec(node.getAttribute("translation"), [0, 0, 0]);
  const s = parseVec(node.getAttribute("scale"), [1, 1, 1]);
  const r = parseVec(node.getAttribute("rotation"), [0, 0, 0]);
  const a = (r[1] * Math.PI) / 180;
  return { tx: t[0], tz: t[2], sx: s[0], sz: s[2], cos: Math.cos(a), sin: Math.sin(a) };
}

function applyGround(tf, x, z) {
  const sx = x * tf.sx;
  const sz = z * tf.sz;
  return [sx * tf.cos + sz * tf.sin + tf.tx, -sx * tf.sin + sz * tf.cos + tf.tz];
}

function polygonAreaM2(pts) {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, z1] = pts[i];
    const [x2, z2] = pts[(i + 1) % pts.length];
    sum += x1 * z2 - x2 * z1;
  }
  return Math.abs(sum) / 2;
}

// World-space ground polygon for one field node, or null if it has no usable
// boundary. polygonPoints is the normal case; fieldDimensions is the
// rectangular fallback (4 corners, or the 3-point start/width/height form).
function fieldGeometry(fieldNode, groupTf) {
  const fieldTf = groundTransform(fieldNode);
  const toWorld = (group) => {
    const groupLocal = groundTransform(group);
    return elementChildren(group).map(p => {
      const pt = parseVec(p.getAttribute("translation"), [0, 0, 0]);
      let [x, z] = applyGround(groupLocal, pt[0], pt[2]);
      [x, z] = applyGround(fieldTf, x, z);
      return applyGround(groupTf, x, z);
    });
  };

  const poly = childByName(fieldNode, "polygonPoints");
  if (poly) {
    const pts = toWorld(poly);
    if (pts.length >= 3) return { points: pts, source: "boundary" };
  }

  const dims = childByName(fieldNode, "fieldDimensions");
  if (dims) {
    const pts = toWorld(dims);
    if (pts.length >= 4) return { points: pts, source: "rectangle" };
    if (pts.length === 3) {
      const [a, b, c] = pts;
      return { points: [a, b, [b[0] + c[0] - a[0], b[1] + c[1] - a[1]], c], source: "rectangle" };
    }
  }
  return null;
}

// "field12" -> "Field 12"; anything unusual keeps its original name.
function mapFieldLabel(name) {
  const m = /^field\s*0*(\d+)$/i.exec(name);
  return m ? `Field ${m[1]}` : name;
}

// text: the full contents of a map .i3d. Returns
//   { mapName, fields: [{ name, label, hectare, points }], skipped }
function parseFieldBoundariesI3d(text, fileName) {
  if (typeof text !== "string" || !/<i3D\b/i.test(text.slice(0, 4000))) {
    throw new Error("The first file doesn't look like a map .i3d.");
  }

  const section = extractFieldsSection(text);
  const doc = new DOMParser().parseFromString(section, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) {
    throw new Error("The \"fields\" section of the .i3d couldn't be read as XML.");
  }

  const groupTf = groundTransform(doc.documentElement);
  const fields = [];
  let skipped = 0;
  elementChildren(doc.documentElement).forEach(node => {
    if (node.tagName !== "TransformGroup") return;
    const name = node.getAttribute("name") || "";
    const geo = fieldGeometry(node, groupTf);
    const hectare = geo ? polygonAreaM2(geo.points) / 10000 : 0;
    if (!geo || !(hectare > 0)) { skipped++; return; }
    fields.push({ name, label: mapFieldLabel(name), hectare, points: geo.points });
  });

  if (!fields.length) throw new Error("The map has a \"fields\" group, but none of its fields have a usable boundary.");

  const nameMatch = /<i3D\b[^>]*?\bname="([^"]*)"/i.exec(text.slice(0, 4000));
  return { mapName: (nameMatch && nameMatch[1]) || fileName || "Map", fields, skipped };
}

// ---------- .grle: farmland image ----------

// GRLE layout (little-endian): "GRLE", version u8 (=1), width u32, height u32,
// u32 (=1, one byte per pixel), data length u32, then run-length data: a byte
// that is NOT followed by an equal byte is one pixel; two equal bytes are a run
// of that value, followed by extra-length bytes added together (a 255 means
// "keep adding", anything lower ends the count). Run length = 2 + extras.
function decodeGrle(buffer) {
  const bytes = new Uint8Array(buffer);
  const HEADER = 21;
  const bad = () => new Error("That file couldn't be read as a farmland layer — it may be damaged or a different kind of .grle.");

  if (bytes.length < HEADER || String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== "GRLE") {
    throw new Error("The second file isn't a .grle file.");
  }
  const dv = new DataView(buffer);
  if (bytes[4] !== 1 || dv.getUint32(13, true) !== 1) {
    throw new Error("That .grle uses a version or pixel format this tool doesn't support (only single-byte layers like the farmland layer).");
  }
  const width = dv.getUint32(5, true);
  const height = dv.getUint32(9, true);
  const size = dv.getUint32(17, true);
  if (!width || !height || width * height > GRLE_MAX_PIXELS) throw bad();
  const end = HEADER + size;
  if (end > bytes.length) throw bad();

  const data = new Uint8Array(width * height);
  let pos = 0;
  let i = HEADER;
  while (i < end) {
    const v = bytes[i++];
    if (i < end && bytes[i] === v) {
      i++;
      let extra = 0;
      let b;
      do {
        if (i >= end) throw bad();
        b = bytes[i++];
        extra += b;
      } while (b === 255);
      const run = 2 + extra;
      if (pos + run > data.length) throw bad();
      data.fill(v, pos, pos + run);
      pos += run;
    } else {
      if (pos >= data.length) throw bad();
      data[pos++] = v;
    }
  }
  if (pos !== data.length) throw bad();
  return { width, height, data };
}

// ---------- Placing fields on farmlands ----------

function pointInPolygon(pts, x, z) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i];
    const [xj, zj] = pts[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

// Counts how many of the field's ground pixels fall on each farmland ID, for a
// map that is `mapSize` meters wide. Pixel (0,0) is the map's -x/-z corner.
function farmlandPixelCounts(field, grid, mapSize) {
  const { width, height, data } = grid;
  const xs = field.points.map(p => p[0]);
  const zs = field.points.map(p => p[1]);
  const toPx = (v, n) => ((v + mapSize / 2) / mapSize) * n;
  const x0 = Math.max(0, Math.floor(toPx(Math.min(...xs), width)));
  const x1 = Math.min(width - 1, Math.ceil(toPx(Math.max(...xs), width)));
  const z0 = Math.max(0, Math.floor(toPx(Math.min(...zs), height)));
  const z1 = Math.min(height - 1, Math.ceil(toPx(Math.max(...zs), height)));

  const counts = new Map();
  let total = 0;
  for (let pz = z0; pz <= z1; pz++) {
    const wz = ((pz + 0.5) / height) * mapSize - mapSize / 2;
    for (let px = x0; px <= x1; px++) {
      const wx = ((px + 0.5) / width) * mapSize - mapSize / 2;
      if (!pointInPolygon(field.points, wx, wz)) continue;
      const id = data[pz * width + px];
      counts.set(id, (counts.get(id) || 0) + 1);
      total++;
    }
  }
  if (!total) {
    // Field smaller than one pixel: use the pixel under its middle.
    const cx = xs.reduce((a, b) => a + b, 0) / xs.length;
    const cz = zs.reduce((a, b) => a + b, 0) / zs.length;
    const px = Math.min(width - 1, Math.max(0, Math.floor(toPx(cx, width))));
    const pz = Math.min(height - 1, Math.max(0, Math.floor(toPx(cz, height))));
    counts.set(data[pz * width + px], 1);
    total = 1;
  }
  return { counts, total };
}

// How cleanly fields fall inside a single farmland for a given map size (0–1).
function alignmentScore(fields, grid, mapSize) {
  let sum = 0;
  fields.forEach(f => {
    const { counts, total } = farmlandPixelCounts(f, grid, mapSize);
    let best = 0;
    counts.forEach((n, id) => { if (id !== 0 && id !== NOT_BUYABLE && n > best) best = n; });
    sum += best / total;
  });
  return sum / fields.length;
}

function findMapSize(fields, grid) {
  let best = { size: 0, score: -1 };
  MAP_SIZE_CANDIDATES.forEach(size => {
    const score = alignmentScore(fields, grid, size);
    if (score > best.score) best = { size, score };
  });
  if (best.score < MIN_ALIGNMENT_SCORE) {
    throw new Error(
      "The fields in the .i3d don't line up with that farmland layer, so no sizes were imported. Check both files come from the same map."
    );
  }
  return best.size;
}

// Builds the farmland list: for each farmland, the field area inside it.
function buildFarmlands(fields, grid, mapSize) {
  const byFarmland = new Map();
  const unplaced = [];

  fields.forEach(f => {
    const { counts, total } = farmlandPixelCounts(f, grid, mapSize);
    const kept = [];
    counts.forEach((n, id) => {
      if (id !== 0 && id !== NOT_BUYABLE && n / total >= MIN_FARMLAND_SHARE) kept.push([id, n]);
    });
    const keptTotal = kept.reduce((a, [, n]) => a + n, 0);
    if (!keptTotal || keptTotal / total < 0.5) { unplaced.push(f.label); return; }

    // The field's whole area is shared out between the farmlands it covers.
    kept.forEach(([id, n]) => {
      const part = f.hectare * (n / keptTotal);
      if (!byFarmland.has(id)) byFarmland.set(id, []);
      byFarmland.get(id).push({ name: f.name, label: f.label, hectare: part, partial: kept.length > 1 });
    });
  });

  const farmlands = Array.from(byFarmland.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([id, parts]) => ({
      id,
      label: `Farmland ${id}`,
      hectare: Math.round(parts.reduce((a, p) => a + p.hectare, 0) * 100) / 100,
      fields: parts.map(p => ({ label: p.label, hectare: Math.round(p.hectare * 100) / 100, partial: p.partial })),
    }));

  const idsInImage = new Set();
  for (let i = 0; i < grid.data.length; i++) idsInImage.add(grid.data[i]);
  idsInImage.delete(0);
  idsInImage.delete(NOT_BUYABLE);

  return { farmlands, totalFarmlands: idsInImage.size, unplaced };
}

// Pure function (no storage): both files' contents in, farmland list out.
function computeFarmlandFieldSizes(i3dText, i3dName, grleBuffer) {
  const parsed = parseFieldBoundariesI3d(i3dText, i3dName);
  const grid = decodeGrle(grleBuffer);
  const mapSize = findMapSize(parsed.fields, grid);
  const built = buildFarmlands(parsed.fields, grid, mapSize);
  if (!built.farmlands.length) throw new Error("None of the map's fields were found inside a farmland.");
  return {
    mapName: parsed.mapName,
    mapSize,
    farmlands: built.farmlands,
    totalFarmlands: built.totalFarmlands,
    skippedFields: parsed.skipped,
    unplacedFields: built.unplaced.length,
  };
}

// Reads, computes, and saves both Files for the active farm. Resolves with the
// saved record; rejects with a person-readable Error.
async function importMapFiles(i3dFile, grleFile) {
  if (!getActiveFarmId()) throw new Error("Create a farm first, then upload its map.");
  if (i3dFile.size > MAP_FIELDS_MAX_BYTES) throw new Error("The first file is too large to be a map .i3d.");
  const [text, buffer] = await Promise.all([i3dFile.text(), grleFile.arrayBuffer()]);
  const result = computeFarmlandFieldSizes(text, i3dFile.name, buffer);
  const record = { ...result, fileName: i3dFile.name, layerFileName: grleFile.name, importedAt: Date.now() };
  if (!saveFarmMapFields(record)) {
    throw new Error("The farmlands were worked out, but this browser couldn't store them (storage may be full or disabled).");
  }
  return record;
}

// ---------- Savegame ownership (farmland.xml) ----------
// A savegame's farmland.xml lists every farmland as <farmland id=".." farmId=".."/>.
// farmId 0 means nobody owns it; any other value is the owning farm (1 is the
// first farm, i.e. the player's in single player). Returns
//   { owners: [{ farmId, farmlandIds: [..] }] }   (farms that own something, by farmId)
// Used only to pre-tick farmlands in the picker; nothing from it is stored.
function parseOwnedFarmlandsXml(text) {
  const doc = new DOMParser().parseFromString(String(text).replace(/^\uFEFF/, ""), "application/xml");
  if (doc.getElementsByTagName("parsererror").length) {
    throw new Error("That file couldn't be read as XML.");
  }
  const nodes = Array.from(doc.getElementsByTagName("farmland"));
  if (!nodes.length) {
    throw new Error("That doesn't look like a savegame farmland.xml — no farmlands were found in it.");
  }
  const byFarm = new Map();
  nodes.forEach(n => {
    const id = parseInt(n.getAttribute("id"), 10);
    const farmId = parseInt(n.getAttribute("farmId"), 10);
    if (!isFinite(id) || !isFinite(farmId) || farmId <= 0) return;
    if (!byFarm.has(farmId)) byFarm.set(farmId, []);
    byFarm.get(farmId).push(id);
  });
  const owners = Array.from(byFarm.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([farmId, ids]) => ({ farmId, farmlandIds: ids.sort((a, b) => a - b) }));
  return { owners };
}

// ---------- Per-farm storage ----------
// Scoped to the active farm exactly like fields / economy (see storage.js).
function loadFarmMapFields() {
  const farmId = getActiveFarmId();
  if (!farmId) return null;
  const data = readJSON(scopedKey("mapfields", farmId), null);
  return data && Array.isArray(data.farmlands) && data.farmlands.length ? data : null;
}

function saveFarmMapFields(data) {
  const farmId = getActiveFarmId();
  if (!farmId) return false;
  return writeJSON(scopedKey("mapfields", farmId), data);
}

function clearFarmMapFields() {
  const farmId = getActiveFarmId();
  if (!farmId) return;
  localStorage.removeItem(scopedKey("mapfields", farmId));
}
