// Checked before a release is signed or sent: the service addresses it ships must accept the files
// the public manifest lists today. Otherwise its users could never install the next version from the app.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { updateHosts } = require("../apps/desktop/electron/services.cjs");
const { isTrustedUpdateDownloadUrl } = require("../apps/desktop/electron/update-signature.cjs");

/** Installer addresses of a published manifest that an app shipped with `services` would refuse. */
export function refusedInstallers(manifest, services) {
  const hosts = updateHosts(services);
  const files = manifest && Array.isArray(manifest.files) ? manifest.files : [];
  return files
    .filter((file) => file && file.kind === "installer")
    .map((file) => String(file.url || ""))
    .filter((url) => !URL.canParse(url) || !isTrustedUpdateDownloadUrl(new URL(url), hosts));
}

/**
 * Throws when the shipped addresses would refuse the updates. An app never published (404) passes.
 * @param services content of the services.local.json packed with the app
 */
export async function assertShippedAddresses(publicBase, app, services, fetchImpl = fetch) {
  const res = await fetchImpl(`${publicBase}/v1/updates/${encodeURIComponent(app)}/latest.json`, { redirect: "error", signal: AbortSignal.timeout(10000) });
  if (res.status === 404) return;
  if (!res.ok) throw new Error(`manifeste public illisible (HTTP ${res.status}). Rien n'a été publié.`);
  if (refusedInstallers(await res.json(), services).length) {
    throw new Error("cette version refuserait les mises à jour en ligne : vérifier VITE_KAONA_API_URL et KAONA_UPDATE_FILES_URL (apps/desktop/.env.example), puis refaire les paquets. Rien n'a été publié.");
  }
}
