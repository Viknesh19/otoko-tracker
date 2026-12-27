// Run with: node --test
import test from "node:test";
import assert from "node:assert/strict";
import { nextPart, withProgress } from "../src/progress.js";

const finished = { format: "anime", category: "anime", status: "FINISHED", totalParts: 28 };
const airing = {
  format: "anime", category: "anime", status: "RELEASING", totalParts: 12,
  upcomingAiringEpisode: 13, nextReleaseAt: 1000,
};
const ongoingComic = { format: "comic", category: "manga", status: "RELEASING", totalParts: 0 };

test("next part follows progress", () => {
  const next = nextPart({ progress: 12, status: "watching" }, finished);
  assert.deepEqual([next.number, next.total, next.finished], [13, 28, false]);
  assert.equal(nextPart(undefined, finished).number, 1);
});

test("an unaired episode is waited for until its release time", () => {
  const entry = { progress: 12, status: "watching" };
  assert.equal(nextPart(entry, airing, 500).waiting, true);
  assert.equal(nextPart(entry, airing, 500).airsAt, 1000);
  assert.equal(nextPart(entry, airing, 1500).waiting, false);
});

test("a comic without a chapter count never finishes by itself", () => {
  const result = withProgress({ progress: 112, status: "reading" }, ongoingComic, 113);
  assert.deepEqual(result, { progress: 113, status: "reading" });
  assert.equal(nextPart(result, ongoingComic).total, null);
});

test("the last episode completes a title, stepping back reopens it", () => {
  assert.equal(withProgress({ progress: 27, status: "watching" }, finished, 28).status, "complete");
  assert.equal(withProgress({ progress: 28, status: "complete" }, finished, 20).status, "watching");
  assert.equal(withProgress({ progress: 1, status: "watching" }, finished, "nonsense").progress, 0);
});
