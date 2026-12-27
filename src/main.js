import { searchAniList, fetchAniListByIds, fetchAniListDetails } from "./anilist.js";
import { activeStatus, isStale, nextPart, withProgress } from "./progress.js";
import { readStore, writeStore } from "./storage.js";

const app = document.getElementById("app");

const routes = {
  home: "index.html",
  library: "library.html",
  search: "discover.html",
  details: "details.html",
  settings: "settings.html",
};

const page = app?.dataset.page || document.body.dataset.page || inferPage();

const defaultState = {
  theme: "dark",
  user: null,
  activeTab: "library",
  selectedId: null,
  libraryFilter: "all",
  search: {
    query: "",
    category: "all",
    sort: "year-desc",
  },
  searchResults: [],
  searchStatus: "idle",
  searchError: null,
  library: {},
  detailCache: {},
  detailStatus: {},
};

// Request statuses never survive a page load, or an interrupted request would stay "loading" forever.
let state = normalizeState({ ...readStore("state", defaultState), searchStatus: "idle", searchError: null, detailStatus: {} });
let bootstrappedSearch = false;
let searchRequest = 0;
let refreshing = false;
let rendered = false;

// Most recently touched first, fixed for this page view so cards do not jump while progress is edited.
const recentOrder = Object.values(state.library)
  .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
  .map((entry) => entry.id);
const upNext = buildUpNext();
let focusedId = upNext[0] ?? null;

let stage = null;
let stageKey = "";

const urlSelectedId = new URLSearchParams(window.location.search).get("id");
if (page === "details" && urlSelectedId && state.selectedId !== urlSelectedId) {
  state = normalizeState({ ...state, selectedId: urlSelectedId, activeTab: "details" });
  writeStore("state", state);
}

function inferPage() {
  const file = window.location.pathname.split("/").pop() || "index.html";
  if (file === "library.html") return "library";
  if (file === "discover.html") return "search";
  if (file === "details.html") return "details";
  if (file === "settings.html") return "settings";
  return "home";
}

function normalizeState(value) {
  return {
    ...defaultState,
    ...value,
    search: { ...defaultState.search, ...(value?.search ?? {}) },
    library: value?.library ?? {},
    searchResults: value?.searchResults ?? [],
    detailCache: value?.detailCache ?? {},
    detailStatus: value?.detailStatus ?? {},
  };
}

function buildUpNext() {
  const active = libraryEntries("all").filter(({ entry, meta }) =>
    ["watching", "reading"].includes(entry.status) && !nextPart(entry, meta).finished);
  const isWaiting = ({ entry, meta }) => Number(nextPart(entry, meta).waiting);
  return active.sort((a, b) => isWaiting(a) - isWaiting(b)).slice(0, 9).map(({ entry }) => entry.id);
}

function pageTitle() {
  const titles = {
    home: "Otoko Tracker",
    library: "Library | Otoko Tracker",
    search: "Discover | Otoko Tracker",
    details: "Details | Otoko Tracker",
    settings: "Settings | Otoko Tracker",
  };
  return titles[page] || titles.home;
}

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
}

function setState(updates, options = {}) {
  const previousTheme = state.theme;
  state = normalizeState({ ...state, ...updates });
  if (state.theme !== previousTheme) {
    setTheme(state.theme);
  }
  writeStore("state", state);
  if (options.render !== false) {
    render();
  }
}

function resetAppData() {
  bootstrappedSearch = false;
  setState(defaultState, { render: false });
  goTo("home");
}

function escapeHTML(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function buildUrl(targetPage, params = {}) {
  const route = routes[targetPage] || routes.home;
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== null && value !== undefined && value !== "") {
      query.set(key, value);
    }
  });
  const queryString = query.toString();
  return queryString ? `${route}?${queryString}` : route;
}

function goTo(targetPage, params = {}) {
  window.location.href = buildUrl(targetPage, params);
}

function getMeta(id) {
  const libraryMeta = state.library[id]?.meta;
  const detailMeta = state.detailCache[id];
  const searchMeta = state.searchResults.find((item) => item.id === id);
  return detailMeta || libraryMeta || searchMeta || null;
}

function addOrUpdateLibrary(meta, updates = {}) {
  if (!meta) return;
  const existing = state.library[meta.id] ?? {
    id: meta.id,
    status: activeStatus(meta),
    progress: 0,
  };

  setState({
    library: {
      ...state.library,
      [meta.id]: {
        ...existing,
        ...updates,
        meta,
        updatedAt: Date.now(),
      },
    },
  });
}

function updateLibraryItem(id, updates) {
  const current = state.library[id];
  if (!current?.meta) return;
  const progress = "progress" in updates ? withProgress(current, current.meta, updates.progress) : {};
  addOrUpdateLibrary(current.meta, { ...updates, ...progress });
}

function markNext(id) {
  const current = state.library[id];
  if (!current) return;
  updateLibraryItem(id, { progress: (current.progress ?? 0) + 1 });
  app.querySelector(".hero-number strong")?.classList.add("advance");
  stage?.pulse();
}

function removeLibraryItem(id) {
  const next = { ...state.library };
  delete next[id];
  setState({ library: next });
}

function libraryEntries(filter = state.libraryFilter) {
  const rank = (entry) => recentOrder.indexOf(entry.id);
  return Object.values(state.library)
    .sort((a, b) => rank(a) - rank(b))
    .map((entry) => ({ entry, meta: entry.meta }))
    .filter(({ meta }) => {
      if (!meta) return false;
      if (filter === "anime") return meta.format === "anime";
      if (filter === "comic") return meta.format === "comic";
      return true;
    });
}

function getLibraryStats() {
  const entries = Object.values(state.library);
  const anime = entries.filter((entry) => entry.meta?.format === "anime").length;
  const comics = entries.filter((entry) => entry.meta?.format === "comic").length;
  const complete = entries.filter((entry) => entry.status === "complete").length;
  const active = entries.filter((entry) => ["watching", "reading"].includes(entry.status)).length;
  return { total: entries.length, anime, comics, complete, active };
}

function sortResults(results) {
  const { sort } = state.search;
  const yearSort = (a, b) => (b.year || 0) - (a.year || 0);
  if (sort === "year-desc") return [...results].sort(yearSort);
  if (sort === "year-asc") return [...results].sort((a, b) => (a.year || 0) - (b.year || 0));
  if (sort === "title") return [...results].sort((a, b) => a.title.localeCompare(b.title));
  return results;
}

function formatDate(timestamp) {
  if (!timestamp) return null;
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function mediaTypeLabel(meta) {
  if (!meta) return "Title";
  if (meta.category === "movie") return "Movie";
  if (meta.category === "manhwa") return "Manhwa";
  if (meta.category === "manga") return "Manga";
  return "Anime";
}

async function performSearch(nextSearch = state.search) {
  const sameQuery = nextSearch.query === state.search.query && nextSearch.category === state.search.category;
  if (bootstrappedSearch && sameQuery && state.searchStatus === "done") {
    setState({ search: nextSearch });
    return;
  }

  bootstrappedSearch = true;
  const request = ++searchRequest;
  setState({ search: nextSearch, activeTab: "search", searchStatus: "loading", searchError: null });

  try {
    const results = await searchAniList(nextSearch);
    if (request !== searchRequest) return;
    setState({ searchResults: results, searchStatus: "done", searchError: null });
  } catch (error) {
    if (request !== searchRequest) return;
    setState({ searchStatus: "error", searchError: error.message, searchResults: [] });
  }
}

async function loadDetails(id) {
  if (state.detailCache[id]) return state.detailCache[id];
  setState({ detailStatus: { ...state.detailStatus, [id]: "loading" } });
  try {
    const meta = await fetchAniListDetails(id);
    setState({
      detailCache: { ...state.detailCache, [id]: meta },
      detailStatus: { ...state.detailStatus, [id]: "done" },
    });
    return meta;
  } catch (error) {
    setState({ detailStatus: { ...state.detailStatus, [id]: "error" } });
    throw error;
  }
}

// Updates airing dates and episode counts of saved titles. Offline, the saved data simply stays.
async function refreshStaleTitles() {
  if (refreshing || !state.user || !["home", "library", "details"].includes(page)) return;
  const ids = new Set(Object.keys(state.library));
  if (page === "details" && state.selectedId && getMeta(state.selectedId)) ids.add(state.selectedId);
  const saved = (id) => [state.library[id]?.meta, state.detailCache[id] ?? (state.library[id] ? null : getMeta(id))];
  const stale = [...ids].filter((id) => saved(id).some((meta) => meta && isStale(meta)));

  refreshing = true;
  try {
    for (let start = 0; start < stale.length; start += 50) {
      const batch = stale.slice(start, start + 50);
      const fresh = new Map((await fetchAniListByIds(batch)).map((meta) => [meta.id, meta]));
      const library = { ...state.library };
      const detailCache = { ...state.detailCache };
      batch.forEach((id) => {
        // Titles AniList no longer lists keep their saved data and are asked for again tomorrow at the earliest.
        const known = fresh.get(id) ?? { ...getMeta(id), fetchedAt: Date.now() };
        if (library[id]) library[id] = { ...library[id], meta: known };
        if (detailCache[id] || !library[id]) detailCache[id] = known;
      });
      // Redrawing would interrupt someone using a slider or field. The new data shows on the next redraw.
      setState({ library, detailCache }, { render: !app.querySelector("input:focus, select:focus") });
    }
  } catch (error) {
    console.warn("Could not refresh saved titles", error);
  } finally {
    refreshing = false;
  }
}

function render() {
  if (!app) return;
  document.title = pageTitle();
  const focused = focusSelector(document.activeElement);

  app.innerHTML = `
    <a class="skip-link" href="#main">Skip to content</a>
    ${renderHeader()}
    ${state.user ? renderAuthedPage() : renderAuth()}
  `;

  // Entrance motion belongs to the first paint only, not to every progress change.
  app.classList.toggle("settled", rendered);
  rendered = true;

  wireEvents();
  app.querySelectorAll("[data-progress-id]").forEach(paintRange);
  if (focused) app.querySelector(focused)?.focus({ preventScroll: true });
  syncStage();
}

// Rendering replaces the DOM, so remember which control had keyboard focus.
function focusSelector(element) {
  if (!element || !app.contains(element)) return null;
  if (element.id) return `#${CSS.escape(element.id)}`;
  const data = [...element.attributes].find((attribute) => attribute.name.startsWith("data-"));
  if (data) return `${element.localName}[${data.name}="${CSS.escape(data.value)}"]`;
  return element.name ? `[name="${CSS.escape(element.name)}"]` : null;
}

function paintRange(field) {
  if (field.type !== "range") return;
  field.style.setProperty("--fill", `${(field.value / field.max) * 100}%`);
  const count = field.parentElement.querySelector("output");
  if (count) count.textContent = `${field.value} of ${field.max}`;
}

function focusTitle(id) {
  focusedId = id;
  render();
}

/* ---------- 3D stage ---------- */

const posters = Array.from({ length: 9 }, (_, poster) => ({ id: `poster-${poster}`, poster }));

function stageCovers() {
  if (!state.user) return posters;
  if (page === "home") {
    if (!upNext.length) return posters;
    return upNext.map((id) => state.library[id]).filter(Boolean).map(({ id, meta }) => ({ id, url: meta.coverImage }));
  }
  const meta = page === "details" && state.selectedId ? getMeta(state.selectedId) : null;
  return meta ? [{ id: meta.id, url: meta.coverImage, solo: true }] : [];
}

async function syncStage() {
  const covers = stageCovers();
  if (!covers.length || document.body.classList.contains("no-stage")) return;
  const key = `${state.theme}:${covers.map((cover) => cover.id).join()}`;

  if (key !== stageKey) {
    stageKey = key;
    try {
      const { createStage } = await import("./stage.js");
      if (!stage) {
        const canvas = document.createElement("canvas");
        canvas.className = "stage";
        canvas.setAttribute("aria-hidden", "true");
        document.body.prepend(canvas);
        stage = createStage(canvas, (id) => state.library[id] && focusTitle(id));
        requestAnimationFrame(() => canvas.classList.add("on"));
      }
      const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      const dark = state.theme === "dark";
      stage.update(covers, {
        base: token("--base"),
        raised: token("--raised"),
        accent: token("--accent"),
        halo: dark ? 0.62 : 0.5,
        pool: dark ? 0.5 : 0.55,
      });
    } catch (error) {
      // No WebGL: the hero falls back to a flat cover.
      console.warn("3D stage unavailable", error);
      document.querySelector(".stage")?.remove();
      document.body.classList.add("no-stage");
      return;
    }
  }
  if (page === "home" && focusedId) stage?.show(focusedId);
}

/* ---------- Shared pieces ---------- */

function renderHeader() {
  const tabs = [
    { id: "library", label: "Library", href: routes.library },
    { id: "search", label: "Discover", href: routes.search },
    { id: "details", label: "Details", href: buildUrl("details", { id: state.selectedId }) },
    { id: "settings", label: "Settings", href: routes.settings },
  ];

  return `
    <header class="app-header">
      <a class="brand" href="${routes.home}" aria-label="Otoko Tracker home">
        <svg viewBox="7 6 20 20" width="32" height="32" aria-hidden="true">
          <path d="M7 9l8-2v18l-8-2z" /><path d="M18 9.500l4-1v15l-4-1z" opacity=".55" /><path d="M24.500 10.500l2-.5v12l-2-.5z" opacity=".25" />
        </svg>
        <strong>Otoko Tracker</strong>
      </a>
      ${
        state.user
          ? `<nav class="top-nav glass" aria-label="Primary">
              ${tabs
                .map((tab) => `<a href="${tab.href}" ${tab.id === page ? `aria-current="page"` : ""}>${tab.label}</a>`)
                .join("")}
            </nav>`
          : ""
      }
      <div class="header-actions">
        <button id="theme-toggle" class="button quiet">${state.theme === "dark" ? "Light" : "Dark"} theme</button>
        ${state.user ? `<a class="button secondary" href="${routes.search}"><span aria-hidden="true">+</span> Add title</a>` : ""}
      </div>
    </header>
  `;
}

function renderHero({ label, number, total, heading, copy, actions = "", side = "", cover }) {
  return `
    <section class="hero">
      ${cover ? `<img class="hero-cover" src="${escapeHTML(cover)}" alt="" />` : ""}
      <div class="hero-lead reveal">
        <p class="hero-label">${escapeHTML(label)}</p>
        <p class="hero-number"><strong>${escapeHTML(number)}</strong>${total ? ` <span>of ${escapeHTML(total)}</span>` : ""}</p>
        <h1>${escapeHTML(heading)}</h1>
        ${copy ? `<p class="lead">${escapeHTML(copy)}</p>` : ""}
        ${actions ? `<div class="actions">${actions}</div>` : ""}
      </div>
      ${side ? `<aside class="hero-side glass reveal">${side}</aside>` : ""}
    </section>
  `;
}

function partLabel({ unit, finished }) {
  if (finished) return unit === "movie" ? "Watched" : `Finished, all ${unit}s`;
  return unit === "movie" ? "Up next, movie" : `Next ${unit}`;
}

function factLine(meta) {
  return [mediaTypeLabel(meta), meta.year, ...meta.tags.slice(0, 2)].filter(Boolean).join(", ");
}

function waitingCopy(next) {
  if (!next.waiting) return "";
  return next.airsAt ? `Airs ${formatDate(next.airsAt)}` : "Not released yet";
}

function renderMarkButton(id, next, kind = "") {
  if (next.finished) return "";
  if (next.waiting) return `<span class="waiting">${waitingCopy(next)}</span>`;
  const verb = next.unit === "chapter" ? "read" : "watched";
  const name = next.unit === "movie" ? "" : ` ${next.unit} ${next.number}`;
  return `<button class="button ${kind}" data-mark-id="${escapeHTML(id)}">Mark${name} ${verb}</button>`;
}

function renderProgressControls(entry, meta) {
  const progress = entry.progress || 0;
  const id = escapeHTML(entry.id);
  const title = escapeHTML(meta.title);
  const statuses = [...new Set([activeStatus(meta), entry.status, "complete", "on-hold"])];
  const labels = { watching: "Watching", reading: "Reading", complete: "Complete", "on-hold": "On hold" };

  return `
    <div class="progress-controls">
      ${
        meta.totalParts
          ? `<div class="range-field">
              <input type="range" min="0" max="${Math.max(meta.totalParts, progress)}" value="${progress}" data-progress-id="${id}" aria-label="Progress for ${title}" />
              <output></output>
            </div>`
          : `<label class="count-field">
              <span>${meta.format === "anime" ? "Episodes watched" : "Chapters read"}</span>
              <input type="number" min="0" inputmode="numeric" value="${progress}" data-progress-id="${id}" aria-label="Progress for ${title}" />
            </label>`
      }
      <select data-status-id="${id}" aria-label="Status for ${title}">
        ${statuses
          .map((status) => `<option value="${status}" ${status === entry.status ? "selected" : ""}>${labels[status] || status}</option>`)
          .join("")}
      </select>
    </div>
  `;
}

function renderCover(meta) {
  return `
    <div class="cover">
      ${meta.coverImage ? `<img src="${escapeHTML(meta.coverImage)}" alt="" loading="lazy" />` : `<span>No cover</span>`}
    </div>
  `;
}

function renderEmptyState(title, copy, action = "") {
  return `
    <div class="empty-state">
      <h2>${escapeHTML(title)}</h2>
      <p>${escapeHTML(copy)}</p>
      ${action}
    </div>
  `;
}

function renderError(title, copy) {
  return `
    <div class="notice" role="alert">
      <div>
        <strong>${escapeHTML(title)}</strong>
        <p>${escapeHTML(copy)}</p>
      </div>
      <button class="button secondary" data-retry>Try again</button>
    </div>
  `;
}

/* ---------- Pages ---------- */

function renderAuth() {
  return `
    <main id="main">
      ${renderHero({
        label: "Next episode",
        number: 1,
        heading: "Track the stories you keep returning to.",
        copy: "Search AniList, save titles, and always know which episode or chapter comes next.",
        side: `
          <form id="auth-form" class="form" aria-label="Start local session">
            <label class="field">
              <span>Email</span>
              <input type="email" name="email" placeholder="you@example.com" autocomplete="email" required />
            </label>
            <label class="field">
              <span>Display name (optional)</span>
              <input type="text" name="name" autocomplete="name" />
            </label>
            <button class="button" type="submit">Start tracking</button>
            <p class="note">No account is created. Your profile stays in this browser.</p>
          </form>
        `,
      })}
    </main>
  `;
}

function renderAuthedPage() {
  switch (page) {
    case "library":
      return renderLibrary();
    case "search":
      return renderSearch();
    case "details":
      return renderDetails();
    case "settings":
      return renderSettings();
    default:
      return renderHome();
  }
}

function renderHome() {
  const entries = libraryEntries("all");
  const current = state.library[focusedId];
  const stats = getLibraryStats();

  return `
    <main id="main">
      ${current?.meta ? renderUpNextHero(current) : renderStartHero(entries.length)}
      ${
        entries.length
          ? `<section class="section">
              <div class="section-header">
                <h2>Recently updated</h2>
                <a class="button secondary" href="${routes.library}">Open library</a>
              </div>
              <dl class="stats">
                ${renderStat("In progress", stats.active)}
                ${renderStat("Complete", stats.complete)}
                ${renderStat("Anime and movies", stats.anime)}
                ${renderStat("Manga and manhwa", stats.comics)}
              </dl>
              <div class="library-grid">
                ${entries.slice(0, 4).map(({ entry, meta }, index) => renderLibraryCard(entry, meta, index)).join("")}
              </div>
            </section>`
          : ""
      }
    </main>
  `;
}

function renderStartHero(saved) {
  return renderHero({
    label: "Next episode",
    number: 1,
    heading: saved ? "Nothing in progress. Start something new." : "Your first title goes here.",
    copy: saved
      ? "Every saved title is finished or on hold."
      : "Add an anime, movie, manga, or manhwa and its cover joins the queue.",
    actions: `<a class="button" href="${routes.search}">Discover titles</a>`,
  });
}

function renderUpNextHero(entry) {
  const { meta } = entry;
  const next = nextPart(entry, meta);
  const queue = upNext.map((id) => state.library[id]).filter((item) => item?.meta);

  return renderHero({
    label: partLabel(next),
    number: next.number,
    total: next.total,
    heading: meta.title,
    copy: factLine(meta),
    cover: meta.coverImage,
    actions: `
      ${renderMarkButton(entry.id, next)}
      <button class="button secondary" data-open-id="${escapeHTML(entry.id)}">Details</button>
    `,
    side: queue.length > 1
      ? `
        <h2 class="side-title">Up next</h2>
        <ul class="queue">
          ${queue
            .map((item) => {
              const part = nextPart(item, item.meta);
              return `
                <li>
                  <button data-focus-id="${escapeHTML(item.id)}" ${item.id === entry.id ? `aria-current="true"` : ""}>
                    <span class="queue-title">${escapeHTML(item.meta.title)}</span>
                    <span class="queue-part">${part.finished ? "Done" : part.waiting && part.airsAt ? formatDate(part.airsAt) : part.number}</span>
                  </button>
                </li>
              `;
            })
            .join("")}
        </ul>
      `
      : "",
  });
}

function renderStat(label, value) {
  return `<div><dt>${label}</dt><dd>${value}</dd></div>`;
}

function renderLibrary() {
  const entries = libraryEntries();
  const filters = [["all", "All"], ["anime", "Anime and movies"], ["comic", "Manga and manhwa"]];
  const empty = Object.keys(state.library).length === 0;

  return `
    <main id="main" class="page">
      <div class="page-header reveal">
        <p class="page-number">${entries.length}</p>
        <div>
          <h1>${entries.length === 1 ? "title" : "titles"} in your library</h1>
          <div class="segmented" role="group" aria-label="Library filter">
            ${filters
              .map(([value, label]) => `<button data-library-filter="${value}" aria-pressed="${state.libraryFilter === value}">${label}</button>`)
              .join("")}
          </div>
        </div>
      </div>
      ${
        entries.length
          ? `<div class="library-grid">${entries.map(({ entry, meta }, index) => renderLibraryCard(entry, meta, index)).join("")}</div>`
          : renderEmptyState(
              empty ? "Your library is empty" : "Nothing saved in this group",
              empty ? "Search AniList and add the next title you want to track." : "Choose another filter, or add a title.",
              `<a class="button" href="${routes.search}">Discover titles</a>`
            )
      }
    </main>
  `;
}

function renderLibraryCard(entry, meta, index = 0) {
  const next = nextPart(entry, meta);
  const id = escapeHTML(entry.id);
  return `
    <article class="library-card reveal" style="--stagger:${Math.min(index, 8)}">
      ${renderCover(meta)}
      <div class="card-body">
        <div>
          <h3><button class="card-link" data-open-id="${id}">${escapeHTML(meta.title)}</button></h3>
          <p class="note">${escapeHTML(factLine(meta))}</p>
        </div>
        ${renderProgressControls(entry, meta)}
        <div class="card-actions">
          ${renderMarkButton(entry.id, next, "secondary") || `<span class="waiting">Finished</span>`}
          <button class="button quiet" data-remove-id="${id}" aria-label="Remove ${escapeHTML(meta.title)}">Remove</button>
        </div>
      </div>
    </article>
  `;
}

function renderSearch() {
  const results = sortResults(state.searchResults);
  const loading = state.searchStatus === "loading";
  const errored = state.searchStatus === "error";
  const { query, category, sort } = state.search;
  const options = (items, selected) => items
    .map(([value, label]) => `<option value="${value}" ${value === selected ? "selected" : ""}>${label}</option>`)
    .join("");

  return `
    <main id="main" class="page">
      <h1 class="visually-hidden">Discover titles</h1>
      <form id="search-form" class="search-bar reveal">
        <input class="search-input" type="search" name="query" aria-label="Search AniList by title" placeholder="Search by title" value="${escapeHTML(query)}" />
        <button class="button" type="submit">Search</button>
        <div class="search-filters">
          <select name="category" aria-label="Category">
            ${options([["all", "All media"], ["anime", "Anime and movies"], ["manga", "Manga"], ["manhwa", "Manhwa"]], category)}
          </select>
          <select name="sort" aria-label="Sort order">
            ${options([["year-desc", "Newest first"], ["year-asc", "Oldest first"], ["title", "Title A to Z"]], sort)}
          </select>
          ${!loading && results.length ? `<p class="note">${results.length} ${results.length === 1 ? "title" : "titles"} from AniList</p>` : ""}
        </div>
      </form>
      ${loading ? renderLoadingState() : ""}
      ${errored ? renderError("AniList did not respond.", state.searchError || "Try again in a moment.") : ""}
      ${state.searchStatus === "done" && !results.length ? renderEmptyState("No titles found", "Check the spelling, or switch to another category.") : ""}
      ${!loading && results.length ? `<div class="poster-grid">${results.map(renderSearchCard).join("")}</div>` : ""}
    </main>
  `;
}

function renderLoadingState() {
  return `<div class="poster-grid" role="status" aria-label="Loading from AniList">${`<span class="skeleton"></span>`.repeat(12)}</div>`;
}

function renderSearchCard(item, index = 0) {
  const id = escapeHTML(item.id);
  const saved = Boolean(state.library[item.id]);
  const unit = item.format === "anime" ? "episode" : "chapter";
  const parts = item.totalParts ? `${item.totalParts} ${unit}${item.totalParts === 1 ? "" : "s"}` : "";
  return `
    <article class="poster-card reveal" style="--stagger:${Math.min(index, 8)}">
      ${renderCover(item)}
      <h2><button class="card-link" data-open-id="${id}">${escapeHTML(item.title)}</button></h2>
      <p class="note">${escapeHTML([mediaTypeLabel(item), item.year, parts].filter(Boolean).join(", "))}</p>
      ${
        saved
          ? `<span class="waiting">In your library</span>`
          : `<button class="button secondary" data-add-id="${id}" aria-label="Add ${escapeHTML(item.title)} to library">Add to library</button>`
      }
    </article>
  `;
}

function renderDetails() {
  const id = state.selectedId;
  const meta = id ? getMeta(id) : null;
  const status = id ? state.detailStatus[id] : null;
  const browse = `<a class="button" href="${routes.search}">Discover titles</a>`;

  if (!id) {
    return `
      <main id="main" class="page">
        ${renderEmptyState("No title selected", "Open a title from Discover or your library to see its details.", browse)}
      </main>
    `;
  }

  if (!meta) {
    if (status === "error" || status === "done") {
      return `
        <main id="main" class="page">
          ${renderError("This title could not be loaded.", "AniList did not return it. Check the link or try again.")}
        </main>
      `;
    }
    if (status !== "loading") queueMicrotask(() => loadDetails(id).catch(() => {}));
    return `<main id="main" class="page"><h1 class="visually-hidden">Loading details</h1>${renderLoadingState()}</main>`;
  }

  const entry = state.library[meta.id];
  const next = nextPart(entry, meta);
  const safeId = escapeHTML(meta.id);

  return `
    <main id="main">
      ${renderHero({
        label: partLabel(next),
        number: next.number,
        total: next.total,
        heading: meta.title,
        copy: factLine(meta),
        cover: meta.coverImage,
        actions: `
          ${entry ? renderMarkButton(meta.id, next) : `<button class="button" data-add-id="${safeId}">Save to library</button>`}
          <a class="button secondary" href="${entry ? routes.library : routes.search}">${entry ? "Back to library" : "Back to discover"}</a>
        `,
        side: entry
          ? `<h2 class="side-title">Your progress</h2>${renderProgressControls(entry, meta)}`
          : next.waiting ? `<p>${waitingCopy(next)}</p>` : "",
      })}
      <section class="section about">
        <h2>About</h2>
        <div>
          <p class="description">${escapeHTML(meta.description || "AniList has no description for this title.")}</p>
          ${meta.tags.length ? `<p class="note">${escapeHTML(meta.tags.join(", "))}</p>` : ""}
        </div>
      </section>
    </main>
  `;
}

function renderSettings() {
  const { user, theme, libraryFilter } = state;
  const kilobytes = Math.max(1, Math.round(new Blob([JSON.stringify(state)]).size / 1024));
  const choice = (attribute, value, label, active) =>
    `<button ${attribute}="${value}" aria-pressed="${active}">${label}</button>`;

  return `
    <main id="main" class="page">
      <div class="page-header reveal">
        <p class="page-number">${kilobytes}</p>
        <div>
          <h1>KB stored, all in this browser</h1>
          <p class="note">Signed in as ${escapeHTML(user.name || user.email)}</p>
        </div>
      </div>

      <section class="setting">
        <h2>Profile</h2>
        <form id="profile-form" class="form">
          <label class="field">
            <span>Display name</span>
            <input name="name" value="${escapeHTML(user.name ?? "")}" autocomplete="name" />
          </label>
          <label class="field">
            <span>Email</span>
            <input name="email" value="${escapeHTML(user.email ?? "")}" type="email" autocomplete="email" required />
          </label>
          <div class="actions">
            <button class="button" type="submit">Save profile</button>
            <button class="button quiet" type="button" id="sign-out">Sign out</button>
          </div>
        </form>
      </section>

      <section class="setting">
        <h2>Appearance</h2>
        <div class="form">
          <div class="field">
            <span>Theme</span>
            <div class="segmented" role="group" aria-label="Theme">
              ${choice("data-theme", "dark", "Dark", theme === "dark")}
              ${choice("data-theme", "light", "Light", theme === "light")}
            </div>
          </div>
          <div class="field">
            <span>Library opens on</span>
            <div class="segmented" role="group" aria-label="Default library view">
              ${choice("data-library-filter", "all", "All", libraryFilter === "all")}
              ${choice("data-library-filter", "anime", "Anime and movies", libraryFilter === "anime")}
              ${choice("data-library-filter", "comic", "Manga and manhwa", libraryFilter === "comic")}
            </div>
          </div>
        </div>
      </section>

      <section class="setting">
        <h2>Privacy and data</h2>
        <div class="form">
          <p>Your profile and progress are kept in browser storage and never uploaded.</p>
          <p>AniList receives your search terms, the ID of any title you open, and the IDs of saved titles when their airing dates need refreshing. Covers load from AniList, and the typeface loads from Google Fonts.</p>
          <p>Clearing local data removes your profile, preferences, cache, and every library entry.</p>
          <div class="actions">
            <button class="button danger" id="reset-app">Clear local data</button>
          </div>
        </div>
      </section>
    </main>
  `;
}

function wireEvents() {
  app.querySelectorAll("[data-nav]").forEach((btn) => {
    btn.addEventListener("click", () => {
      goTo(btn.dataset.nav);
    });
  });

  const themeToggle = app.querySelector("#theme-toggle");
  themeToggle?.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    setTheme(next);
    setState({ theme: next });
  });

  const authForm = app.querySelector("#auth-form");
  authForm?.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = new FormData(authForm);
    setState(
      {
        user: {
          email: data.get("email"),
          name: data.get("name"),
        },
        activeTab: "library",
      },
      { render: false }
    );
    goTo("library");
  });

  const profileForm = app.querySelector("#profile-form");
  profileForm?.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = new FormData(profileForm);
    setState({
      user: {
        email: data.get("email"),
        name: data.get("name"),
      },
    });
    app.querySelector("#profile-form [type=submit]").textContent = "Saved";
  });

  app.querySelectorAll("[data-theme]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.theme;
      setTheme(next);
      setState({ theme: next });
    });
  });

  app.querySelectorAll("[data-library-filter]").forEach((btn) => {
    btn.addEventListener("click", () => setState({ libraryFilter: btn.dataset.libraryFilter }));
  });

  const signOut = app.querySelector("#sign-out");
  signOut?.addEventListener("click", () => {
    setState({ user: null, activeTab: "library" }, { render: false });
    goTo("home");
  });

  const resetApp = app.querySelector("#reset-app");
  resetApp?.addEventListener("click", () => {
    if (window.confirm("Clear your profile, library, and progress from this browser? This can't be undone.")) resetAppData();
  });

  const searchForm = app.querySelector("#search-form");
  if (searchForm) {
    const handleSearchSubmit = (event) => {
      event?.preventDefault();
      const data = new FormData(searchForm);
      const nextSearch = {
        query: data.get("query"),
        category: data.get("category"),
        sort: data.get("sort"),
      };
      performSearch(nextSearch);
    };
    searchForm.addEventListener("submit", handleSearchSubmit);
    searchForm.addEventListener("change", (event) => {
      if (event.target.name !== "query") {
        handleSearchSubmit(event);
      }
    });
  }

  app.querySelectorAll("[data-add-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.addId;
      const meta = getMeta(id);
      if (meta) {
        addOrUpdateLibrary(meta);
        setState({ selectedId: id, activeTab: "details" }, { render: page === "details" });
        if (page !== "details") {
          goTo("details", { id });
        }
        return;
      }
      loadDetails(id)
        .then((fetched) => {
          if (fetched) {
            addOrUpdateLibrary(fetched);
            setState({ selectedId: id, activeTab: "details" }, { render: page === "details" });
            if (page !== "details") {
              goTo("details", { id });
            }
          }
        })
        .catch(() => {});
    });
  });

  app.querySelectorAll("[data-open-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.openId;
      setState({ selectedId: id, activeTab: "details" }, { render: false });
      goTo("details", { id });
    });
  });

  app.querySelectorAll("[data-remove-id]").forEach((btn) => {
    btn.addEventListener("click", () => removeLibraryItem(btn.dataset.removeId));
  });

  app.querySelectorAll("[data-mark-id]").forEach((btn) => {
    btn.addEventListener("click", () => markNext(btn.dataset.markId));
  });

  app.querySelectorAll("[data-focus-id]").forEach((btn) => {
    btn.addEventListener("click", () => focusTitle(btn.dataset.focusId));
  });

  app.querySelector("[data-retry]")?.addEventListener("click", () => {
    if (page === "details") setState({ detailStatus: {} });
    else performSearch(state.search);
  });

  app.querySelectorAll("[data-progress-id]").forEach((field) => {
    // Redrawing the page mid-drag would drop the slider, so save when it is released.
    field.addEventListener("input", () => paintRange(field));
    field.addEventListener("change", () => updateLibraryItem(field.dataset.progressId, { progress: field.value }));
  });

  app.querySelectorAll("[data-status-id]").forEach((select) => {
    select.addEventListener("change", () => {
      const id = select.dataset.statusId;
      const status = select.value;
      updateLibraryItem(id, { status });
    });
  });
}

setTheme(state.theme);
render();

if (page === "search" && !state.searchResults.length) {
  performSearch(state.search);
}

refreshStaleTitles();
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refreshStaleTitles();
});
