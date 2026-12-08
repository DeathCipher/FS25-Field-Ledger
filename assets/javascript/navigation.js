// ============================================================================
// FS25 Field Ledger — sidebar: branding, farm switcher, primary nav,
// difficulty control. Rendered fresh into #nav-mount on every page.
// ============================================================================

// `file` is the page's filename; `root: true` marks the one page (Overview)
// that lives at the project root instead of inside /pages/. Every other
// page lives together in /pages/, so links between them never need a
// directory prefix — only links to/from the root page do.
const NAV_ITEMS = [
  { file: "index.html", root: true, label: "Overview", icon: "◆" },
  { file: "ledger.html", label: "Field Ledger", sub: "Liters of crops per field", icon: "▤" },
  { file: "income.html", label: "Sell Price", sub: "Income if sold directly", icon: "€" },
  { file: "seeds.html", label: "Seed Needs", sub: "Liters of seeds per field", icon: "✦" },
  { file: "productions.html", label: "Productions", sub: "Recipes: crops → goods", icon: "⚙" },
  { file: "totals.html", label: "Total Sell", sub: "Best route per crop", icon: "Σ" },
  { file: "reference.html", label: "Crop Reference", sub: "Liters per hectare", icon: "▦" },
];

function navHref(item, isRootPage) {
  if (item.root) return isRootPage ? item.file : `../${item.file}`;
  return isRootPage ? `pages/${item.file}` : item.file;
}

// Kept open/closed across re-renders within one page view (only resets on
// an actual page navigation), so editing a field on mobile doesn't slam the
// menu shut if the person had it open.
let navMenuOpen = false;

// ---------- Theme (light/dark) ----------
// This is a display preference, not farm data, so it lives in its own
// localStorage key rather than inside any farm's scope, and applies across
// every farm. If the person has never touched the toggle, no explicit value
// is stored and the page follows the OS light/dark setting instead (see the
// prefers-color-scheme rule in style.css); the FOUC-prevention snippet in
// each page's <head> applies a stored choice before the stylesheet paints.
const THEME_KEY = "fs25_ledger_theme_v1";
const THEME_COLOR = { light: "#F6F1E4", dark: "#14150F" };

function getStoredTheme() {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === "light" || v === "dark" ? v : null;
  } catch (e) {
    return null;
  }
}

function getEffectiveTheme() {
  const stored = getStoredTheme();
  if (stored) return stored;
  return (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) ? "dark" : "light";
}

function applyThemeColorMeta(theme) {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", THEME_COLOR[theme]);
}

function setTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  applyThemeColorMeta(theme);
  try { localStorage.setItem(THEME_KEY, theme); } catch (e) { /* ignore */ }
}

// activeFile: this page's own filename, e.g. "ledger.html" or "index.html".
// isRootPage: true only for the Overview page at the project root.
function renderNav(activeFile, isRootPage) {
  const mount = document.getElementById("nav-mount");
  if (!mount) return;

  const farms = loadFarms();
  const activeFarmId = getActiveFarmId();
  const diff = loadDifficulty();
  const fields = loadFields();
  const totalHa = fields.reduce((s, f) => s + (parseFloat(f.hectare) || 0), 0);

  const currentTheme = getEffectiveTheme();
  applyThemeColorMeta(currentTheme);

  mount.innerHTML = `
    <div class="brand">
      <div class="brand-inner">
        <span class="brand-mark" aria-hidden="true">FS</span>
        <div class="brand-text">
          <div class="brand-title">Field Ledger</div>
          <div class="brand-sub">FS25 harvest accounts</div>
        </div>
      </div>
      <button class="theme-toggle" id="theme-toggle-btn" type="button" role="switch" aria-checked="${currentTheme === "dark"}" aria-label="Switch to ${currentTheme === "dark" ? "light" : "dark"} theme" title="Switch to ${currentTheme === "dark" ? "light" : "dark"} theme">
        <span aria-hidden="true">${currentTheme === "dark" ? "☀" : "🌙"}</span>
      </button>
    </div>

    <button class="nav-toggle" id="nav-toggle-btn" type="button" aria-expanded="${navMenuOpen}" aria-controls="nav-collapsible">
      <span aria-hidden="true">☰</span> Menu
    </button>

    <div class="nav-collapsible" id="nav-collapsible">
      <div class="farm-switcher">
        ${farms.length ? `
          <label class="diff-label" for="farm-select">Farm (save game)</label>
          <select id="farm-select" class="diff-select">
            ${farms.map(f => `<option value="${escapeAttr(f.id)}" ${f.id === activeFarmId ? "selected" : ""}>${escapeHtml(f.name)}</option>`).join("")}
          </select>
          <button id="new-farm-btn" class="reset-btn" type="button">+ New farm</button>
        ` : `
          <p class="nav-sub" style="margin:0 0 2px;">No farms yet</p>
          <button id="new-farm-btn" class="reset-btn" type="button" style="margin-top:0;">+ Create your first farm</button>
        `}
      </div>

      <nav class="nav-list" aria-label="Primary">
        ${NAV_ITEMS.map(item => {
          const href = navHref(item, isRootPage);
          const isActive = item.file === activeFile;
          return `
          <a class="nav-item ${isActive ? "active" : ""}" href="${href}" ${isActive ? 'aria-current="page"' : ""}>
            <span class="nav-icon" aria-hidden="true">${item.icon}</span>
            <span class="nav-labels">
              <span class="nav-label">${item.label}</span>
              ${item.sub ? `<span class="nav-sub">${item.sub}</span>` : ""}
            </span>
          </a>
        `;
        }).join("")}
      </nav>

      ${activeFarmId ? `
        <div class="nav-footer">
          <div class="nav-stat">
            <span class="nav-stat-value">${fmt(totalHa, 1)}</span>
            <span class="nav-stat-label">hectares tallied · this farm</span>
          </div>
          <label class="diff-label" for="difficulty-select">Sell-price difficulty</label>
          <select id="difficulty-select" class="diff-select">
            ${Object.entries(DIFFICULTY_MULTIPLIERS).map(([key, d]) =>
              `<option value="${key}" ${key === diff ? "selected" : ""}>${d.label}</option>`).join("")}
          </select>
          <button id="reset-data" class="reset-btn" type="button">Clear this farm's fields</button>
        </div>
      ` : ""}
    </div>
  `;

  mount.classList.toggle("nav-open", navMenuOpen);

  document.getElementById("theme-toggle-btn").addEventListener("click", () => {
    setTheme(getEffectiveTheme() === "dark" ? "light" : "dark");
    renderNav(activeFile, isRootPage);
  });

  document.getElementById("nav-toggle-btn").addEventListener("click", () => {
    navMenuOpen = !navMenuOpen;
    mount.classList.toggle("nav-open", navMenuOpen);
    document.getElementById("nav-toggle-btn").setAttribute("aria-expanded", String(navMenuOpen));
  });

  const farmSelect = document.getElementById("farm-select");
  if (farmSelect) {
    farmSelect.addEventListener("change", (e) => {
      setActiveFarmId(e.target.value);
      renderNav(activeFile, isRootPage);
      if (typeof onDataChanged === "function") onDataChanged();
    });
  }

  document.getElementById("new-farm-btn").addEventListener("click", () => {
    const suggested = `Farm ${loadFarms().length + 1}`;
    const name = window.prompt("Name this farm (e.g. your save-game name):", suggested);
    if (name === null) return; // cancelled
    addFarm(name);
    renderNav(activeFile, isRootPage);
    if (typeof onDataChanged === "function") onDataChanged();
  });

  const diffSelect = document.getElementById("difficulty-select");
  if (diffSelect) {
    diffSelect.addEventListener("change", (e) => {
      saveDifficulty(e.target.value);
      if (typeof onDataChanged === "function") onDataChanged();
    });
  }

  const resetBtn = document.getElementById("reset-data");
  if (resetBtn) {
    resetBtn.addEventListener("click", () => {
      const farm = activeFarm();
      const label = farm ? `"${farm.name}"` : "this farm";
      if (confirm(`Remove every owned field from ${label}? This can't be undone.`)) {
        saveFields([]);
        if (typeof onDataChanged === "function") onDataChanged();
        renderNav(activeFile, isRootPage);
      }
    });
  }
}
