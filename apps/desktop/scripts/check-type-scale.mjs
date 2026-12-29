// The screens use one small scale of text sizes (index.css, @theme): 11, 12, 13, 14 and 20 px. A size written
// in a component, or a size out of the scale in the app's stylesheet, is refused. `npm test` runs it.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const SCALE = { note: 11, xs: 12, item: 13, sm: 14, xl: 20 };
const css = fs.readFileSync(path.join(SRC, "index.css"), "utf8");
const components = fs.readdirSync(path.join(SRC, "components")).filter((f) => f.endsWith(".tsx"));

let passed = 0;
let total = 0;
function test(name, fn) {
  total++;
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

test("index.css declares the scale", () => {
  const theme = /@theme\s*\{([^}]*)\}/.exec(css);
  assert.ok(theme, "@theme block");
  const sizes = Object.fromEntries([...theme[1].matchAll(/--text-(\w+):\s*(\d+)px/g)].map((m) => [m[1], Number(m[2])]));
  assert.deepEqual(sizes, SCALE);
});

test("no component writes its own size", () => {
  const found = [];
  for (const file of components) {
    fs.readFileSync(path.join(SRC, "components", file), "utf8")
      .split("\n")
      .forEach((line, i) => {
        for (const m of line.matchAll(/\btext-(\[[\d.]+(?:px|r?em)\]|(?:base|lg|[2-9]xl)\b)/g)) found.push(`${file}:${i + 1} ${m[0]}`);
      });
  }
  assert.deepEqual(found, []);
});

test("index.css has no size out of the scale", () => {
  const sizes = [...css.matchAll(/font(?:-size)?:[^;{}]*?\b([\d.]+)px/g)].map((m) => m[0]);
  assert.deepEqual(sizes, []);
});

console.log(`check-type-scale: ${passed}/${total}`);
