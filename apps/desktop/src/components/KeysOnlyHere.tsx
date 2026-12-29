import { CloudUpload } from "lucide-react";
import type { TranslationKey } from "../i18n/translations";

// The AI keys this computer has and the account does not: their services, never the keys.
// They leave only with the button.

const SERVICES: Record<string, string> = {
  GEMINI_API_KEY: "Google Gemini",
  XAI_API_KEY: "xAI Grok",
  DEEPSEEK_API_KEY: "DeepSeek",
  ANTHROPIC_API_KEY: "Anthropic Claude",
  OPENAI_API_KEY: "OpenAI",
};

type Props = {
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
  names: string[];
  // The account can no longer open the keys it holds.
  vaultUnreadable: boolean;
  busy: boolean;
  onSend: () => void;
  textSecondary: string;
  btnSecondary: string;
};

export default function KeysOnlyHere(p: Props) {
  if (!p.names.length) return null;
  const names = p.names.map((name) => SERVICES[name] ?? name).join(", ");
  return (
    <div className="flex items-center justify-between flex-wrap gap-3 p-2.5 rounded-xl border border-white/10 bg-white/[0.06]">
      <p className={`text-note leading-relaxed flex-1 min-w-[220px] ${p.textSecondary}`}>
        {p.t(p.vaultUnreadable ? "kaonaId.keysUnreadable" : "kaonaId.keysOnlyHere", { names })}
      </p>
      <button
        type="button"
        onClick={p.onSend}
        disabled={p.busy}
        className={`px-3 py-1.5 rounded-xl text-xs flex items-center gap-1.5 cursor-pointer ${p.btnSecondary}`}
      >
        <CloudUpload className="w-3.5 h-3.5" /> <span className="k-lab">{p.t("kaonaId.keysSend")}</span>
      </button>
    </div>
  );
}
