// Names of the app and of its suite: one file, shared with the main process (electron/brand.json).
import BRAND from "../electron/brand.json";

export { BRAND };

/** "Compte Kaolu" in French, "Kaolu Account" in the other languages. */
export function accountName(lang: string): string {
  return lang.startsWith("fr") ? BRAND.accountFr : BRAND.account;
}
