#!/usr/bin/env node
// Every name used by the main process exists: a missing constant only shows when the app starts.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const DESKTOP = fileURLToPath(new URL("..", import.meta.url));
const dir = path.join(DESKTOP, "electron");
const files = fs.readdirSync(dir, { recursive: true }).filter((f) => f.endsWith(".cjs")).map((f) => path.join(dir, f).replaceAll("\\", "/"));
const program = ts.createProgram(files, {
  allowJs: true, checkJs: true, noEmit: true, skipLibCheck: true,
  target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.CommonJS,
  lib: ["lib.esnext.d.ts", "lib.dom.d.ts"], types: ["node"], typeRoots: [path.join(DESKTOP, "node_modules/@types")],
});
const MISSING_NAME = new Set([2304, 2552, 18004]);
const problems = [];
for (const file of files) {
  const source = program.getSourceFile(file);
  for (const d of program.getSemanticDiagnostics(source)) {
    if (!MISSING_NAME.has(d.code)) continue;
    const { line } = source.getLineAndCharacterOfPosition(d.start);
    problems.push(`${path.basename(file)}:${line + 1}: ${ts.flattenDiagnosticMessageText(d.messageText, " ")}`);
  }
}
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`undefined names: none in ${files.length} files of the main process`);
