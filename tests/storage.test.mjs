import assert from "node:assert/strict";
import "fake-indexeddb/auto";

globalThis.window = {};
await import("../static/history-storage.js");
const history = await window.listenHistoryStorage;

const first = {detectedAt: "2026-11-28T10:00:00.000Z", title: "Track one", artist: "Artist"};
const second = {detectedAt: "2026-11-28T10:01:00.000Z", title: "Track two", artist: "Artist"};
await history.saveAll([first, second]);
assert.deepEqual((await history.load()).map(item => item.title), ["Track two", "Track one"]);
await history.saveAll([second]);
assert.deepEqual((await history.load()).map(item => item.title), ["Track two"]);
await history.saveAll([]);
assert.deepEqual(await history.load(), []);
console.log("PWA history store: save, order, replace and clear OK");
