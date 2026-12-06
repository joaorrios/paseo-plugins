import * as pluginClient from "@getpaseo/plugin/client";
import { en, hasAppLocale, ptBR, translate, zhCN, type MessageKey } from "../shared/i18n";

interface Translations {
  message(key: MessageKey): unknown;
}
let translations: Translations | null | undefined;

/**
 * A registration label. From Paseo 0.14.0 it is a `defineTranslations` message, which the host
 * resolves in the app's language and updates live; before that, fixed English text.
 */
export function label(key: MessageKey): string {
  if (translations === undefined) {
    const define = (pluginClient as unknown as Record<string, unknown>).defineTranslations;
    try {
      translations =
        typeof define === "function"
          ? (define({
              resources: { en, "pt-BR": ptBR, pt: ptBR, "zh-CN": zhCN, zh: zhCN },
            }) as Translations)
          : null;
    } catch {
      translations = null;
    }
  }
  // Typed as text so the 0.11.2 contribution types accept it; 0.14.0 hosts take either.
  return (
    translations && hasAppLocale() ? translations.message(key) : translate(key, undefined, "en")
  ) as string;
}
