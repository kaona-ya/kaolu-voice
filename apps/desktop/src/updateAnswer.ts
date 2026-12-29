// What a search for updates found, from the two places that ask the update server: the window, and the engine.

export type UpdateAnswer = { available: boolean; version: string; notes: string };

type Json = Record<string, unknown> | null | undefined;

const text = (value: unknown) => String(value || "");

/**
 * `server`: the answer the window received. `engine`: the engine's own search, which only counts when it reached
 * the server (`remote_checked`). null when neither has an answer: the app then says neither "up to date" nor
 * "available".
 */
export function updateAnswer(server: Json, engine: Json, current: string): UpdateAnswer | null {
  if (server?.updateAvailable === true && server.url)
    return { available: true, version: text(server.latestVersion || current), notes: text(server.notes || engine?.release_notes) };
  if (server?.updateAvailable === false)
    return { available: false, version: text(server.latestVersion || engine?.version || current), notes: "" };
  if (engine?.remote_checked === true)
    return engine.update_available === true
      ? { available: true, version: text(engine.latest_version || current), notes: text(engine.release_notes) }
      : { available: false, version: text(engine.version || current), notes: "" };
  return null;
}
