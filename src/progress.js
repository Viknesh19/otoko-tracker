// Pure progress rules, shared by every page. Checked by test/progress.test.js.

export function unitOf(meta) {
  if (meta.category === "movie") return "movie";
  return meta.format === "anime" ? "episode" : "chapter";
}

// What the viewer should watch or read next.
export function nextPart(entry, meta, now = Date.now()) {
  const progress = entry?.progress ?? 0;
  const total = meta.totalParts || 0;
  const finished = entry?.status === "complete" || reachedEnd(progress, meta);
  const number = finished ? total || progress : progress + 1;
  const waiting =
    !finished &&
    Boolean(meta.upcomingAiringEpisode) &&
    number >= meta.upcomingAiringEpisode &&
    meta.nextReleaseAt > now;

  return {
    unit: unitOf(meta),
    number,
    // AniList has no chapter count for ongoing comics, so a total may be missing or already passed.
    total: number <= total ? total : null,
    finished,
    waiting,
    airsAt: waiting && number === meta.upcomingAiringEpisode ? meta.nextReleaseAt : null,
  };
}

// Setting progress also moves a title in or out of "complete".
export function withProgress(entry, meta, value) {
  const progress = Math.max(0, Math.floor(Number(value) || 0));
  if (reachedEnd(progress, meta)) return { progress, status: "complete" };
  if (entry.status === "complete") return { progress, status: activeStatus(meta) };
  return { progress, status: entry.status };
}

const DAY = 24 * 60 * 60 * 1000;

// Saved AniList data goes stale once its next episode has aired, or after a day while a title can still change.
export function isStale(meta, now = Date.now()) {
  if (!meta.fetchedAt) return true;
  if (meta.status === "FINISHED" || meta.status === "CANCELLED") return false;
  if (meta.nextReleaseAt > meta.fetchedAt && meta.nextReleaseAt <= now) return true;
  return now - meta.fetchedAt > DAY;
}

export function activeStatus(meta) {
  return meta.format === "anime" ? "watching" : "reading";
}

function reachedEnd(progress, meta) {
  return meta.status === "FINISHED" && meta.totalParts > 0 && progress >= meta.totalParts;
}
