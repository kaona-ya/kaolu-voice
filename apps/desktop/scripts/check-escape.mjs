// Escape closes the layer opened last, and only that one (src/escapeLayer.ts). `npm test` runs it.
import assert from "node:assert/strict";
import fs from "node:fs";
import { transformSync } from "esbuild";

const source = fs.readFileSync(new URL("../src/escapeLayer.ts", import.meta.url), "utf8");
const code = transformSync(source, { loader: "ts", format: "esm" }).code.replace(/^import .*"react";$/m, "const useEffect = () => {}, useRef = () => ({});");
const listeners = new Set();
globalThis.window = {
  addEventListener: (_, fn) => listeners.add(fn),
  removeEventListener: (_, fn) => listeners.delete(fn),
};
const { pushEscapeLayer } = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);

const press = (over = {}) => {
  const event = { key: "Escape", defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...over };
  for (const fn of [...listeners]) fn(event);
  return event.defaultPrevented;
};

let passed = 0;
let total = 0;
function test(name, fn) {
  total++;
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

test("the last layer closes first, then the one under it", () => {
  const closed = [];
  const page = pushEscapeLayer(() => { closed.push("page"); page(); });
  const drawer = pushEscapeLayer(() => { closed.push("drawer"); drawer(); });
  press();
  assert.deepEqual(closed, ["drawer"]);
  press();
  assert.deepEqual(closed, ["drawer", "page"]);
});

test("nothing open: the key is left alone", () => {
  assert.equal(listeners.size, 0);
  assert.equal(press(), false);
});

test("a key already used by a field or a list, a combination and a repeat close nothing", () => {
  let closed = 0;
  const release = pushEscapeLayer(() => closed++);
  press({ defaultPrevented: true });
  press({ shiftKey: true });
  press({ ctrlKey: true });
  press({ repeat: true });
  press({ isComposing: true });
  press({ key: "Enter" });
  assert.equal(closed, 0);
  press();
  assert.equal(closed, 1);
  release();
  release();
  assert.equal(listeners.size, 0);
});

test("every window of the app closes with Escape", () => {
  const read = (file) => fs.readFileSync(new URL(`../src/components/${file}.tsx`, import.meta.url), "utf8");
  const dashboard = read("Dashboard");
  assert.match(dashboard, /useEscapeLayer\(bugModalOpen/);
  // The menus and the names of the Meetings page share one floating sheet.
  assert.match(read("MeetingParts"), /function SheetPopover[\s\S]*?useEscapeLayer\(true, onClose\)/);
  for (const file of ["AskMemoryModal", "OnboardingTour"]) assert.match(read(file), /useEscapeLayer\(open, /, file);
});

console.log(`check-escape: ${passed}/${total}`);
