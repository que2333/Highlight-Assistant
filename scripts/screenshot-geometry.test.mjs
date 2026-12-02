import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = await readFile(new URL("../src/lib/screenshot.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
const { windowAt, rectFromPoints } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);
const monitor = { x: 0, y: 0, width: 1920, height: 1080 };

test("hover selects the topmost visible application under the cursor", () => {
  const front = { x: 100, y: 100, width: 600, height: 500 };
  const behind = { x: 20, y: 20, width: 1200, height: 900 };
  assert.deepEqual(windowAt([front, behind], [monitor], { x: 300, y: 200 }, 1920, 1080), front);
  assert.deepEqual(windowAt([front, behind], [monitor], { x: 900, y: 700 }, 1920, 1080), behind);
});

test("window edges are clipped to the captured desktop", () => {
  const outside = { x: -100, y: -40, width: 900, height: 700 };
  assert.deepEqual(windowAt([outside], [monitor], { x: 50, y: 50 }, 1920, 1080), { x: 0, y: 0, width: 800, height: 660 });
});

test("adjacent windows do not claim the same physical boundary pixel", () => {
  const left = { x: 0, y: 0, width: 800, height: 800 };
  const right = { x: 800, y: 0, width: 800, height: 800 };
  assert.deepEqual(windowAt([left, right], [monitor], { x: 800, y: 200 }, 1920, 1080), right);
});

test("desktop fallback chooses the correct physical monitor", () => {
  const second = { x: 1920, y: 160, width: 2560, height: 1440 };
  assert.deepEqual(windowAt([], [monitor, second], { x: 2200, y: 500 }, 4480, 1600), second);
  assert.equal(windowAt([], [monitor, second], { x: 2200, y: 60 }, 4480, 1600), null);
});

test("manual dragging still selects the user's exact rectangle in either direction", () => {
  assert.deepEqual(rectFromPoints({ x: 510, y: 450 }, { x: 100, y: 200 }), { x: 100, y: 200, width: 410, height: 250 });
});
