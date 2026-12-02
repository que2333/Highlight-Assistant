import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = await readFile(new URL("../src/lib/screenshot.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
const { windowAt, rectFromPoints, squareEnd, commitEdit, emptyEditor, undoEdit, redoEdit, hitShape, moveShape, resizeShape, shapeBounds, numberTextRect } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);
const monitor = { x: 0, y: 0, width: 1920, height: 1080 };

test("Shift constrains all four drawing directions to a square within the selection", () => {
  const bounds = { x: 20, y: 30, width: 180, height: 160 }, start = { x: 100, y: 100 };
  for (const horizontal of [-1, 1]) for (const vertical of [-1, 1]) {
    const end = squareEnd(start, { x: 100 + horizontal * 150, y: 100 + vertical * 25 }, bounds);
    assert.equal(Math.abs(end.x - start.x), Math.abs(end.y - start.y));
    assert.equal(Math.sign(end.x - start.x), horizontal); assert.equal(Math.sign(end.y - start.y), vertical);
    assert.ok(end.x >= 20 && end.x <= 200 && end.y >= 30 && end.y <= 190);
  }
});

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

const rectangle = { id: "first", kind: "rect", x1: 20, y1: 20, x2: 180, y2: 120, color: "#F22B24", width: 3, fill: false, radius: 10 };

test("hollow shapes only intercept their outline and filled shapes respect z order", () => {
  assert.equal(hitShape([rectangle], { x: 90, y: 60 }), null);
  assert.equal(hitShape([rectangle], { x: 21, y: 70 }).shape.id, "first");
  const front = { ...rectangle, id: "front", fill: true };
  assert.equal(hitShape([rectangle, front], { x: 90, y: 60 }).shape.id, "front");
});

test("arrows use their segment and freehand mosaic is locked while rectangular mosaic remains selectable", () => {
  const arrow = { ...rectangle, kind: "arrow" };
  assert.equal(hitShape([arrow], { x: 180, y: 25 }), null);
  assert.equal(hitShape([arrow], { x: 100, y: 70 }).shape.kind, "arrow");
  const mosaic = { ...rectangle, kind: "mosaic", mode: "pixel", size: 25 };
  assert.equal(hitShape([{ ...mosaic, points: [20, 20, 180, 120] }], { x: 100, y: 70 }), null);
  assert.equal(hitShape([mosaic], { x: 100, y: 70 }).shape.kind, "mosaic");
});

test("a complete move gesture creates one undo step and parameter changes preserve unrelated objects", () => {
  const second = { ...rectangle, id: "second", x1: 300, x2: 400 };
  let state = commitEdit(emptyEditor(), [rectangle, second]);
  const before = state.shapes;
  state = { ...state, shapes: [moveShape(rectangle, 15, 20), second] };
  state = { ...state, shapes: [moveShape(rectangle, 50, 40), second] };
  state = commitEdit(state, state.shapes, before);
  assert.equal(state.past.length, 2);
  state = commitEdit(state, state.shapes.map(shape => shape.id === "first" ? { ...shape, color: "#027FFF" } : shape));
  state = undoEdit(state);
  assert.equal(state.shapes[0].color, "#F22B24");
  assert.equal(state.shapes[0].x1, 70);
  assert.deepEqual(state.shapes[1], second);
  state = undoEdit(state);
  assert.deepEqual(state.shapes, before);
  assert.equal(redoEdit(state).shapes[0].x1, 70);
  assert.equal(commitEdit(state, state.shapes).past.length, state.past.length);
  assert.deepEqual(undoEdit(emptyEditor()), emptyEditor());
});

test("serial circle and callout move independently and deletion undo restores the complete group", () => {
  const serial = { id: "serial", kind: "number", x: 60, y: 70, value: 3, color: "#F22B24", size: 12, fontSize: 14, text: "说明", textX: 120, textY: 50 };
  assert.equal(hitShape([serial], { x: 130, y: 60 }).part, "callout");
  assert.equal(hitShape([serial], { x: 60, y: 70 }, 0).part, "body");
  assert.equal(hitShape([serial], { x: 48, y: 58 }, 0), null);
  const circleMoved = moveShape(serial, 20, 10);
  assert.equal(circleMoved.x, 80);
  assert.equal(circleMoved.textX, 120);
  const calloutMoved = moveShape(serial, 15, -10, "callout");
  assert.equal(calloutMoved.x, 60);
  assert.equal(calloutMoved.textX, 135);
  assert.ok(numberTextRect(serial).width > 40);
  let state = commitEdit(emptyEditor(), [serial]);
  state = commitEdit(state, []);
  assert.deepEqual(undoEdit(state).shapes, [serial]);
});

test("path transformations preserve every point and text cannot be stretched", () => {
  const path = { id: "path", kind: "pen", points: [10, 20, 30, 40, 50, 60], color: "#000", width: 3 };
  assert.deepEqual(moveShape(path, 5, -5).points, [15, 15, 35, 35, 55, 55]);
  assert.deepEqual(resizeShape(path, { x: 20, y: 30, width: 80, height: 20 }).points, [20, 30, 60, 40, 100, 50]);
  assert.deepEqual(shapeBounds(path), { x: 10, y: 20, width: 40, height: 40 });
  const text = { kind: "text", x: 20, y: 20, text: "中文 text", color: "#000", size: 24 };
  assert.equal(resizeShape(text, { x: 0, y: 0, width: 300, height: 200 }), text);
});

test("arrow parameters round trip correctly on a scaled screenshot", async () => {
  const source = await readFile(new URL("../src/lib/screenshotTools.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
  const { applyShapeOptions, optionsForShape, DEFAULT_SCREENSHOT_OPTIONS } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);
  const options = { ...DEFAULT_SCREENSHOT_OPTIONS, arrowStyle: "doubleAngle", arrowDash: 3 };
  const arrow = applyShapeOptions({ ...rectangle, kind: "arrow" }, options, 1.5);
  assert.deepEqual(arrow.dash, [15, 7.5, 7.5, 7.5]);
  assert.equal(optionsForShape(DEFAULT_SCREENSHOT_OPTIONS, arrow, 1.5).arrowDash, 3);
  assert.equal(optionsForShape(DEFAULT_SCREENSHOT_OPTIONS, arrow, 1.5).arrowStyle, "doubleAngle");
});
