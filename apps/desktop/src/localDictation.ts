// Local dictation settings: the 12 GB local profile and what cleaned the last dictation.
export type CleanupMode = "instant" | "smart" | "always";

/** Local profile for a 12 GB graphics card: Whisper turbo, a 4B Ollama model, rules first. */
export const LOCAL_PROFILE: Readonly<Record<string, string | boolean>> = Object.freeze({
  whisper_model: "large-v3-turbo",
  whisper_language: "fr+en",
  vram_saver_mode: true,
  pipeline_mode: "hybrid_turbo",
  strict_local_only: true,
  llm_provider: "ollama",
  ollama_model: "qwen3.5:4b",
  dictation_cleanup: "smart",
  resolve_backtracking: true,
  dictation_word_confidence: false,
});

export const PROFILE_BACKUP_KEY = "kaona_local_profile_backup";

/** Values the profile is about to overwrite, so they can be put back exactly. */
export function profileBackup(settings: Record<string, any>): Record<string, any> {
  const backup: Record<string, any> = {};
  for (const key of Object.keys(LOCAL_PROFILE)) {
    backup[key] = key in settings ? settings[key] : null;
  }
  return backup;
}

/** Settings to send to restore a backup: keys that were absent go back to the engine default. */
export function restoreUpdates(backup: Record<string, any>): Record<string, any> {
  const updates: Record<string, any> = {};
  for (const key of Object.keys(LOCAL_PROFILE)) {
    if (key in backup && backup[key] !== null && backup[key] !== undefined) updates[key] = backup[key];
  }
  return updates;
}

export function profileApplied(settings: Record<string, any>): boolean {
  return Object.entries(LOCAL_PROFILE).every(([k, v]) => settings[k] === v);
}

export type ProcessingKind = "rules" | "model" | "rejected" | "fallback" | "other";

/** What actually cleaned the last dictation, from the provider/model pair the engine records. */
export function processingKind(entry: { llm_provider?: string; llm_model?: string }): ProcessingKind {
  const provider = entry.llm_provider || "";
  const model = entry.llm_model || "";
  if (model === "model_output_rejected") return "rejected";
  if (model === "provider_fallback" || model === "selection_rewrite_fallback") return "fallback";
  if (provider === "turbo_local" || provider === "local" || provider === "snippet") return "rules";
  if (provider) return "model";
  return "other";
}
