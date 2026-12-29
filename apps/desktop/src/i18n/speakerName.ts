import type { TranslationKey } from "./translations";

type Translate = (key: TranslationKey, vars?: Record<string, string | number>) => string;

/** The engine calls people « Vous » and « Interlocuteur 2 » until they are renamed: shown in the interface language. */
export function speakerName(name: string | null | undefined, t: Translate): string {
  if (!name) return "";
  if (name === "Vous") return t("meet.you");
  const numbered = /^Interlocuteur (\d+)$/.exec(name);
  return numbered ? t("meet.speakerN", { n: numbered[1] }) : name;
}
