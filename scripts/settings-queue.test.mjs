import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = await readFile(new URL("../src/lib/settingsQueue.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
const { SettingsQueue } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);
const initial = { shortcut: "Alt+Z", compact: false, retention: 30 };

test("closing waits for every queued settings change, including after a failed save", async () => {
  const gates = [];
  const writes = [];
  const queue = new SettingsQueue(async value => {
    writes.push(value);
    await new Promise(resolve => gates.push(resolve));
    if (value.shortcut === "invalid") throw new Error("invalid");
    return value;
  }, () => {});
  queue.replace(initial);
  const failure = assert.rejects(queue.commit({ shortcut: "invalid" }));
  const success = queue.commit({ compact: true });
  let closed = false;
  const closing = queue.flush().then(() => { closed = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(closed, false);
  gates.shift()();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(closed, false);
  gates.shift()();
  await Promise.all([failure, success, closing]);
  assert.equal(closed, true);
  assert.deepEqual(writes[1], { ...initial, compact: true });
});

test("a rejected shortcut never poisons a queued unrelated save", async () => {
  const writes = [];
  let view;
  const queue = new SettingsQueue(async value => {
    writes.push(value);
    if (value.shortcut === "Alt+X") throw new Error("快捷键已占用");
    return value;
  }, value => { view = value; });
  queue.replace(initial);
  const failure = assert.rejects(queue.commit({ shortcut: "Alt+X" }), /已占用/);
  const success = queue.commit({ compact: true });
  assert.deepEqual(view, { ...initial, shortcut: "Alt+X", compact: true });
  await failure;
  await success;
  assert.deepEqual(writes[1], { ...initial, compact: true });
  assert.deepEqual(view, { ...initial, compact: true });
  assert.equal(queue.isSaving, false);
});

test("a failed save preserves newer optimistic changes while rebasing", async () => {
  let view;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const queue = new SettingsQueue(async value => {
    if (value.shortcut === "invalid") { await gate; throw new Error("invalid"); }
    return value;
  }, value => { view = value; });
  queue.replace(initial);
  const failure = assert.rejects(queue.commit({ shortcut: "invalid" }));
  const success = queue.commit({ retention: 7 });
  release();
  await failure;
  assert.equal(view.retention, 7);
  await success;
  assert.deepEqual(view, { ...initial, retention: 7 });
});

test("successful normalization is used by subsequent queued patches", async () => {
  const writes = [];
  const queue = new SettingsQueue(async value => {
    writes.push(value);
    return { ...value, shortcut: value.shortcut.trim() };
  }, () => {});
  queue.replace(initial);
  await Promise.all([queue.commit({ shortcut: " Alt+Q " }), queue.commit({ retention: 15 })]);
  assert.deepEqual(writes[1], { ...initial, shortcut: "Alt+Q", retention: 15 });
});

test("repeated failures do not block a corrected shortcut", async () => {
  let view;
  const queue = new SettingsQueue(async value => {
    if (value.shortcut === "invalid") throw new Error("invalid");
    return value;
  }, value => { view = value; });
  queue.replace(initial);
  await assert.rejects(queue.commit({ shortcut: "invalid" }));
  await assert.rejects(queue.commit({ shortcut: "invalid" }));
  await queue.commit({ shortcut: "Ctrl+Alt+F8" });
  assert.equal(view.shortcut, "Ctrl+Alt+F8");
  assert.equal(queue.isSaving, false);
});

test("failed writes reload confirmed state before the next patch", async () => {
  let view;
  const queue = new SettingsQueue(async value => {
    if (value.shortcut === "invalid") throw new Error("invalid");
    return value;
  }, value => { view = value; }, async () => ({ ...initial, retention: 15 }));
  queue.replace(initial);
  const failure = assert.rejects(queue.commit({ shortcut: "invalid" }));
  const success = queue.commit({ compact: true });
  await Promise.all([failure, success]);
  assert.deepEqual(view, { ...initial, retention: 15, compact: true });
});
