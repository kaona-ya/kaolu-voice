// Local dictation helpers: the reversible 12 GB profile and the processing label of a dictation.
import assert from "node:assert/strict";
import test from "node:test";
import {
  LOCAL_PROFILE,
  processingKind,
  profileApplied,
  profileBackup,
  restoreUpdates,
} from "../src/localDictation.ts";

test("the profile backup restores exactly the keys it changed", () => {
  const before = { whisper_model: "small", llm_provider: "gemini", theme: "dark", strict_local_only: false };
  const backup = profileBackup(before);
  assert.deepEqual(Object.keys(backup).sort(), Object.keys(LOCAL_PROFILE).sort());
  assert.equal(backup.theme, undefined);
  const updates = restoreUpdates(backup);
  assert.deepEqual(updates, { whisper_model: "small", llm_provider: "gemini", strict_local_only: false });
});

test("the profile is recognised only when every key matches", () => {
  assert.equal(profileApplied({ ...LOCAL_PROFILE }), true);
  assert.equal(profileApplied({ ...LOCAL_PROFILE, ollama_model: "other" }), false);
  assert.equal(LOCAL_PROFILE.strict_local_only, true);
  assert.equal(LOCAL_PROFILE.dictation_word_confidence, false);
  assert.throws(() => { LOCAL_PROFILE.ollama_model = "x"; });
});

test("processing labels separate rules, model and fallbacks", () => {
  assert.equal(processingKind({ llm_provider: "turbo_local", llm_model: "deterministic+lexicon" }), "rules");
  assert.equal(processingKind({ llm_provider: "local", llm_model: "deterministic" }), "rules");
  assert.equal(processingKind({ llm_provider: "ollama", llm_model: "qwen3.5:4b" }), "model");
  assert.equal(processingKind({ llm_provider: "turbo_local", llm_model: "model_output_rejected" }), "rejected");
  assert.equal(processingKind({ llm_provider: "turbo_local", llm_model: "provider_fallback" }), "fallback");
  assert.equal(processingKind({ llm_provider: "", llm_model: "" }), "other");
});
