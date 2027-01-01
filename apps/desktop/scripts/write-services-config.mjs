// Writes the addresses of the online services into the two local files the app and the engine read
// (electron/services.local.json, engine/services.local.json: ignored by git, packed with the build).
// Values come from the environment, then from the ignored apps/desktop/.env.local:
//   VITE_KAONA_API_URL      account and update server
//   KAONA_UPDATE_FILES_URL  address that server gives its update files
//   VITE_KAONA_RELAY_URL    bug-report relay
//   KAONA_SITE_URL          public site
// Without a value the file holds {} and the matching features report "service not configured".
// `npm run build`, `npm start` and `npm run dev` run it first. Without the address of the update files
// a build stops (--release); a development run only says so.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const desktop = path.resolve(here, "..");

export function parseEnvFile(text) {
  const out = {};
  for (const raw of String(text || "").split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(raw);
    if (m && !raw.trim().startsWith("#")) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return out;
}

function readLocal() {
  try {
    return parseEnvFile(fs.readFileSync(path.join(desktop, ".env.local"), "utf8"));
  } catch {
    return {};
  }
}

export function servicesFrom(env, local = {}) {
  const pick = (name) => String(env[name] || local[name] || "").trim();
  const out = {};
  const api = pick("VITE_KAONA_API_URL");
  const files = pick("KAONA_UPDATE_FILES_URL");
  const relay = pick("VITE_KAONA_RELAY_URL");
  const site = pick("KAONA_SITE_URL");
  if (api) out.api = api;
  if (files) out.files = files;
  if (relay) out.relay = relay;
  if (site) out.site = site;
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const services = servicesFrom(process.env, readLocal());
  if (services.api && !services.files) {
    console.error("KAONA_UPDATE_FILES_URL is missing: the app could refuse its own updates (see apps/desktop/.env.example).");
    if (process.argv.includes("--release")) process.exit(1);
  }
  const body = `${JSON.stringify(services, null, 2)}\n`;
  for (const dir of [path.join(desktop, "electron"), path.resolve(desktop, "..", "..", "engine")]) {
    fs.writeFileSync(path.join(dir, "services.local.json"), body, "utf8");
  }
}
