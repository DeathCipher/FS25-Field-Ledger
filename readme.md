# Disclamier

FS25 Field Ledger is an independent, fan-made companion application for Farming Simulator 25.

It is not affiliated with, endorsed by, or sponsored by GIANTS Software GmbH.

Farming Simulator and Farming Simulator 25 are trademarks of GIANTS Software GmbH. All respective intellectual property rights remain with their owners.

# FS25 Field Ledger

A small, static, client-side calculator for Farming Simulator 25: track owned
fields, projected sell income, seed needs, and multi-stage production
recipes — across as many separate farms (save games) as you like.

No backend, no build step, no accounts. Everything runs from static HTML/CSS/
JS files and persists in the browser's `localStorage`.

## Look & theme

- **Light/dark toggle** — the sun/moon button next to the logo in the sidebar switches between a warm parchment "ledger" light theme and the original dark theme. Your choice is remembered (`localStorage`, applies across every farm) and — until you touch the toggle for the first time — the site instead follows your OS's light/dark setting automatically.
- Colors, hover states, and focus outlines are defined as theme tokens in `assets/css/style.css`, so both themes stay in sync with any future palette tweaks; text/accent colors were checked to meet WCAG AA contrast (4.5:1) against their backgrounds in both themes.

## Real prices from your save (economy.xml)

Every FS25 save game has its own `economy.xml` with that farm's actual sell-price history — it drifts from the static Easy-difficulty catalog because of the save's real difficulty setting, the economy simulation, and "great demand" events. Upload it on the **Crop Reference** page (`pages/reference.html`) and every price shown anywhere in the app — Sell Price, Productions, Total Sell, and Crop Reference itself — uses it wherever it covers a crop or product, falling back to the catalog (scaled for the sidebar's difficulty) for anything the file doesn't cover.

- **Per farm** — the upload is scoped to whichever farm is active, same as fields and recipes. Switch farms in the sidebar before uploading a different save's file.
- **What it computes** — for each fill type, the file's `<history>` lists its price across the last 12 in-game periods; the app averages those 12 for the price used everywhere, and shows the min–max range alongside it on Crop Reference. There's no reliable way to know from the file alone which one period is "right now," so an average is the honest, representative choice.
- **Difficulty-aware** — FS25 always logs economy.xml's price history at the Hard difficulty baseline, no matter which difficulty the save is actually played on (the difficulty multiplier is only applied at the point of sale). So every imported price is automatically converted from Hard to whichever difficulty the sidebar's "Sell-price difficulty" is set to — there's nothing to configure at upload time, and Easy is always the highest price, Hard always the lowest. The static catalog is scaled from its own Easy baseline the same way.
- **Name matching** — FS25's internal fill-type names (e.g. `MAIZE`, `BEETROOT`) don't always match this app's crop/product names (`Corn`, `Red beet`); `assets/javascript/economy.js` maps the two, and Crop Reference reports how many crop types and products matched after each upload. A few products this app tracks (Hay, Hay pellets, Straw Pellets, Total Mixed Ration, Planks Long) don't have a confident match in FS25's economy data and always use the catalog.
- **Backups** — imported economy data is included in the Overview page's backup/restore export, so restoring a backup brings it back too.

## Adding a field: type the area, calculate it, or pick it from your map

The "+ Add field" button on Field Ledger, Sell Price, and Seed Needs asks how you want to set the new field's area:

- **Type it in** — adds the field at a default 1 ha, same as before; edit the hectare cell directly.
- **Calculate it** — enter a work speed (km/h or mph), work width (meters or feet), and work time as hours plus minutes (they add together, not an either/or choice) for a single pass over the field, and it computes the area for you: `hectares = speed × width × time ÷ 10` (speed in km/h, width in meters, time in hours — other units, including minutes, are converted and combined automatically). A live preview updates as you type; the field is added once you confirm.
- **Pick from your map** — upload two files from the map and choose farmlands from a list, each with the size of the field inside it. See below.

This is the shared `renderFieldTable()` in `assets/javascript/app.js`, so all three pages get it automatically.

### Farmlands and their field sizes, from the map files

The list shows **farmlands** (the parcels you buy), but each size is the **field area inside that farmland**, not the farmland's own size. **Farmlands with no field in them are not listed.** If a farmland holds several fields, their sizes are added together. If one field straddles two farmlands, it is split between them by how much ground it covers in each.

- **Two files, uploaded once per farm.** The map's main `.i3d` (the large file named after the map) holds every field's boundary. `infoLayer_farmlands.grle`, in the same map's `data` folder, says which farmland covers each spot of the map. Choose both, then "Read farmlands".
- **Standard fields only.** The map files describe the fields the map shipped with. A field that has been changed (resized, merged, split, or added by a mod or editor) won't match, and the picker says so. For those, use Courseplay to get the work speed, work width and time, and enter them under "Calculate it — from work speed, width & time" (the note in the picker links straight to it).
- **Private.** Both files are read in your browser and never uploaded. Only the resulting farmland list is stored for the active farm (so each save game can use a different map), included in Backup & restore. The files themselves are not kept.
- **Field numbers are optional.** By default only the farmland is shown. Tick "Show field numbers" to also see which field(s) sit in each farmland, make the filter match them, and put them in the new row's name, e.g. "Farmland 15 (Field 37)". The choice is remembered (across farms) in this browser.
- **Tick the farmlands you own (optional).** In the picker, choose your savegame's `farmland.xml` (in the save's folder, e.g. `savegame1`) and the farmlands your farm owns are ticked for you and the list narrows to them ("Only show farmlands I own" turns that off). In `farmland.xml` each farmland carries a `farmId`: `0` means nobody owns it, anything else is the owning farm. If more than one farm owns land (multiplayer), a "Which farm is yours?" choice appears. Owned farmlands that have no field on the map are not listed, and the message under the file box says which. Nothing is added until you press "Add selected", and re-reading a newer `farmland.xml` after buying land ticks only the new farmlands because ones already in your ledger are marked and skipped. The file is read in your browser and not stored.
- **Pick several at once.** Tick farmlands (optionally filtering by farmland or field number) and add them in one go. Each becomes a ledger row named "Farmland N" with its hectares filled in; crop type defaults like any new field. Farmlands already added are marked "In ledger".
- **Replace or remove.** "Replace map files" re-reads a new or updated map; "Remove map data" forgets the list for this farm (ledger rows you already added keep their sizes).
- **How it's calculated.** `assets/javascript/mapfields.js` takes each field's boundary points from the `.i3d` (polygon area on the ground plane ÷ 10 000 = hectares; rectangular fields too), lays them over the `.grle` image (a small run-length-encoded picture where each pixel's value is a farmland ID, 255 = not buyable), and totals the field area per farmland. The image doesn't state the map's size, so common sizes are tried and the one where fields fall cleanly inside single farmlands is used; if none line up, nothing is imported and you get an error instead of a guess. Only the `fields` section of the `.i3d` is parsed as XML, so a 30 MB+ map takes well under a second.
- **Accuracy.** Sizes come from the field boundaries the map's author drew, so they can differ slightly from in-game numbers. Every hectare cell stays editable.
- **Tested with** the stock US map (2048 m; 93 farmlands, 77 with a field). Maps that keep fields or farmlands somewhere else, or farmland layers in other formats (e.g. `.png`), show a clear error instead of importing.

## Optional field yield boost

A field's yield can be set as a **yield boost** (0–100%). Liters are worked out against a 0%-boost baseline:

```
base yield  = standard liters per hectare ÷ (1 + standard boost)
field yield = base yield × (1 + field's boost)
```

The standard liters per hectare in `assets/javascript/data.js` are assumed to have been recorded at **100% boost** (`CATALOG_YIELD_BOOST` in `assets/javascript/data.js`). If they were recorded at a different boost, change that one number. With the default, a field at 100% boost gives the standard liters, 50% gives 75% of them, and 0% gives half. Example for Wheat (17 800 L/ha): base = 17 800 ÷ 2 = 8 900; at 85% boost → 8 900 × 1.85 = 16 465 L/ha.

**Checked against in-game Wheat values** (17 800 L/ha standard):

| Boost | In game | This app |
|---|---|---|
| 50% | 13 351 | 13 350 |
| 77.5% | 15 798 | 15 798 |
| 95% | 17 356 | 17 355 |

The 50% and 95% results are 1 L apart because the standard figure itself is rounded. The in-game 15 798 corresponds to a boost of 77.5%, not a whole 77% (77% gives 15 753), so the game seems to round the boost it displays — enter the decimal if you know it. These readings also confirm the standard liters were recorded at 100% boost.

The Field Ledger and Income pages have an **Adjust yield per field** switch above the field table.

- **Off by default.** Every field uses the standard liters, exactly as before, and the table has no extra column.
- **On:** a **Yield boost %** column appears (0–100, decimals allowed such as 77.5; the dropdown offers 0–100% in steps of 10, or type any value). Blank means 100%.
- **What it changes:** the Liters / hectare and Total crop liters columns, the crop totals, projected income, and every production calculation. Seed needs are unaffected because seed rates depend on area, not yield.
- **Turning it off keeps your numbers.** While off, fields use the standard liters and a note says how many saved boosts are being ignored; switching back on restores them.
- **Storage.** The boost is saved on the field as `yieldPct` (per farm, included in Backup & restore). The switch itself is a browser-wide preference, so it applies to all farms.

## Productions: auto prices at average or maximum

A production stage with no price override is priced automatically: from your uploaded `economy.xml` where it covers that good, from the catalog otherwise. The **Auto prices use** box at the top of the Productions page picks which value:

- **Average price (default)** — the average of the save's price history, as before.
- **Maximum price** — the highest price in that history.
- **Only where a maximum exists.** The maximum comes from your `economy.xml`. The built-in catalog holds a single price per good, so goods the file doesn't cover keep their catalog price, and the stage is tagged "catalog · no max". Stages with a price override always use the override.
- **What it affects.** Stage prices and income on the Productions page, the "Sell raw" and processed routes on the Sell Price page (which shows a note while Maximum is on, so the routes stay comparable), and the override box's placeholder text. The Crop Reference and Income pages keep showing the average. Tags next to prices say "your save · max" when the maximum was used.
- **Peak month.** Wherever the price comes from your `economy.xml`, the stage also says which month that good's price peaks in, e.g. "peaks in December", whichever of Average or Maximum is chosen. `economy.xml` labels each of a good's 12 prices with a period, in calendar order, and each period is one month: `EARLY_SPRING` = March, `MID_SPRING` = April, `LATE_SPRING` = May, `EARLY_SUMMER` = June, `MID_SUMMER` = July, `LATE_SUMMER` = August, `EARLY_AUTUMN` = September, `MID_AUTUMN` = October, `LATE_AUTUMN` = November, `EARLY_WINTER` = December, `MID_WINTER` = January, `LATE_WINTER` = February. If two months tie for the highest price, both are named ("March / June"). Catalog prices have no history, so they show no month.
- **Re-upload once.** Economy data imported before this was added doesn't include the periods, so the Productions page says so and no months appear until you upload `economy.xml` again on the Crop Reference page.
- **Storage.** A browser-wide preference (not per farm), saved as `fs25_ledger_auto_price_basis_v1`.

## Productions: how many months a stage takes

Each stage on the Productions page has a **Cycles per month** box. Enter how many cycles that production runs per month and the stage shows `cycles needed ÷ cycles per month = months`. It stays blank until you enter a number, because cycles per month belongs to your production point and the app can't know it.

- **Cycles needed.** A recipe line's *amount in* is what one cycle uses, so an input with `available` liters keeps the stage running for `available ÷ amount in` cycles. In **Recipe** mode (every input needed together) the scarcest input sets the cycle count; in **Either/or** mode each input is its own run, so their cycles add up. A part-cycle counts as a whole cycle.
- **Assumption.** This relies on the recipe's "amount in → amount out" being the amounts for **one cycle**, as in the game's production recipes. If you entered ratios as a simple proportion (say 1 → 1) instead, the cycle count, and so the months, will be off.
- **Storage.** Saved per farm with the other production inputs (`cpm:<production>:<stage>`), so it's included in Backup & restore.

## Multi-farm support

Every save game gets its own **farm**: its own owned-field roster, sell-price
difficulty, custom production recipes, and "extra in storage" amounts. Only
one farm is "active" at a time — every page (Field Ledger, Sell Price, Seed
Needs, Productions, Total Sell) always reads and writes the active farm's
data, so nothing on those pages needed to change to support this.

- **Switch farms** any time from the sidebar's "Farm (save game)" dropdown —
  available on every page.
- **A brand new install starts completely empty** — no farms are created
  automatically. Every farm-scoped page (Field Ledger, Sell Price, Seed
  Needs, Productions, Total Sell, and the economy.xml upload on Crop
  Reference) shows a "No farms yet — create one" prompt instead of an
  editable table until at least one farm exists.
- **Add, rename, or delete farms** from the "Your farms" panel on the
  Overview page (`index.html`), or the sidebar's "+ New farm" button. You
  can delete your way back down to zero farms if you want — an empty farm
  list is a fully supported state, not just a starting condition.
- **Crop Reference** data (`assets/javascript/data.js`) is shared by every farm; it isn't
  farm-specific, since it reflects the game itself rather than a save game.

### A note on where the data lives

`localStorage` is per browser, per device. Farms created here won't show up
in a different browser, a different computer, or after clearing this site's
browsing data. Use **Backup & restore** on the Overview page to download a
JSON file with every farm before doing any of that, and to restore it
later (restoring replaces everything currently stored, so it will ask you to
confirm first).

## Folder structure

```
fs25-field-ledger/
├── index.html                Overview: farm switcher/manager, backup & restore
├── pages/
│   ├── income.html           Sell Price — income if sold directly, by difficulty
│   ├── ledger.html           Field Ledger — owned fields, hectares, crop types
│   ├── productions.html      Productions — recipe chains + custom recipe builder
│   ├── reference.html        Crop Reference — the static source tables
│   ├── seeds.html            Seed Needs — seed liters per field/crop type
│   └── totals.html           Total Sell — best route (raw vs. processed) per crop
├── assets/
│   ├── css/
│   │   ├── components.css    Sidebar, theme toggle, panels, tables, chips, forms, builder UI
│   │   ├── norrvik.css
│   │   ├── responsive.css    Mobile sidebar collapse, breakpoints, reduced motion
│   │   └── style.css         Design tokens (light/dark theme pairs), resets, typography
│   ├── javascript/
│   │   ├── app.js            Formatting, editable tables, and the production engine
│   │   ├── data.js           Static crop yields, seed rates, and catalog prices
│   │   ├── economy.js        Per-farm economy.xml import, name mapping, price resolution
│   │   ├── mapfields.js      Map import (.i3d + farmland .grle): field area per farmland, per-farm storage
│   │   ├── navigation.js     Sidebar: farm switcher, theme toggle, nav, difficulty control
│   │   └── storage.js        Farm registry + per-farm localStorage + backup/restore
│   └── images/
│       └── icons/
│           └── favicon.svg
└── README.md
```

## Running it

This is fully static — no server or build step is required:

1. Open `index.html` directly in a modern browser (Chrome, Firefox, Safari,
   Edge), **or**
2. Serve the folder with any static file server (e.g. `npx serve .`) if your
   browser restricts `localStorage` for `file://` pages.

## Extending the data

- **Crop yields, seed rates, sell prices, or finished-goods prices**: edit
  the tables at the top of `assets/javascript/data.js`. Every page reads from there.
- **A recipe you want available on every farm from the start**: add an entry
  to `BUILTIN_PRODUCTIONS` in `assets/javascript/data.js`, following the schema documented
  in that file's comments. Recipes added through the in-page "Add a custom
  production" builder are saved per-farm instead, in `localStorage`.

## Known limitations

- Data is local to one browser on one device (see "A note on where the data
  lives" above) — there's no sync or multi-device account system, by design,
  to keep this a simple static site with no backend.
- Map import needs the map's `.i3d` plus its `infoLayer_farmlands.grle`; it has only been tested against the stock US map, and other formats or layouts are rejected with an error rather than guessed at.
- A handful of crops and products don't have a recorded sell price in the
  built-in catalog (shown as "—" or "no price data" rather than €0), since
  that number wasn't fabricated for this project.
- A handful of products (Hay, Hay pellets, Straw Pellets, Total Mixed
  Ration, Planks Long) don't have a confident match to an FS25 economy.xml
  fill type, so they always use the catalog price even after an upload.
