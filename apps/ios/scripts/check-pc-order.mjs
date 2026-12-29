#!/usr/bin/env node
// Static check of « Hey Kaona » on iOS: an instruction leaves for the computer only after a yes to an alert of the
// app that shows it. It cannot prove that the app builds (Xcode, on the Mac).
// Usage: node apps/ios/scripts/check-pc-order.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "KaonaSpeechApp");
const read = (name) => fs.readFileSync(path.join(app, name), "utf8").replaceAll("\r\n", "\n");
const agent = read("KaonaAssistantAgent.swift");
const failures = [];
const check = (ok, text) => { if (!ok) failures.push(text); };

/** The lines of a declaration, up to the brace that closes it at the same indentation. */
const block = (start) => agent.split(start)[1]?.split(/\n(?: {4})?\}\n/)[0] ?? "";

check(agent.split("dispatchHeadlessPcAgentTask(").length === 3, "an instruction is sent from somewhere else than sendConfirmedPcOrder");
check(/await dispatchHeadlessPcAgentTask\(instruction: order\.instruction/.test(block("func sendConfirmedPcOrder(")), "sendConfirmedPcOrder does not send the instruction of the alert");
check(agent.split("sendConfirmedPcOrder(").length === 3, "sendConfirmedPcOrder is called from somewhere else than the alert");
const alert = agent.split("struct KaonaPcOrderAlert: ViewModifier {")[1]?.split("\n}\n")[0] ?? "";
check(
  /Button\(KaonaL10n\.tr\("assistant\.pc_confirm_send", lang\)\) \{[^}]*Task \{ await agent\.sendConfirmedPcOrder\(order\) \}/.test(alert),
  "the instruction does not wait for the button of the alert"
);
check(/Text\(verbatim: order\.instruction\)/.test(alert), "the alert does not show the instruction");
check(/set: \{ _ in \}/.test(alert), "closing the alert without an answer forgets the instruction");
check(/\.modifier\(KaonaPcOrderAlert\(/.test(read("KaonaSpeechApp.swift")), "the app does not show the alert");

if (failures.length) {
  console.error(`check-pc-order: ${failures.length} problem(s)`);
  for (const f of failures) console.error(` - ${f}`);
  process.exit(1);
}
console.log("check-pc-order: OK");
