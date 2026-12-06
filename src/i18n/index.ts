import i18n from "i18next"
import { initReactI18next } from "react-i18next"

// ru — язык по умолчанию и единственный гарантированный fallback, поэтому
// только он грузится статически. en раньше лежал рядом «на всякий случай» и
// добавлял ~370 КБ к стартовому чанку; теперь он подтягивается лениво, как и
// остальные языки, а fallback обслуживает ru.
import ruTranslation from "./locales/ru/translation.json"

const stored = typeof window !== "undefined" ? localStorage.getItem("language") : null
const lang = stored || "ru"

const localeMap: Record<string, () => Promise<Record<string, string>>> = {
  ru: () => Promise.resolve(ruTranslation),
  en: () => import("./locales/en/translation.json").then(m => m.default || m),
  uk: () => import("./locales/uk/translation.json").then(m => m.default || m),
  de: () => import("./locales/de/translation.json").then(m => m.default || m),
  es: () => import("./locales/es/translation.json").then(m => m.default || m),
  pl: () => import("./locales/pl/translation.json").then(m => m.default || m),
}

let initPromise: Promise<void> | null = null

function initI18n(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      // ru в памяти, выбранный язык — по требованию; остальные не грузим.
      const resources: Record<string, { translation: Record<string, string> }> = {
        ru: { translation: ruTranslation },
      }

      if (lang !== "ru") {
        const translation = await (localeMap[lang] || localeMap.ru)()
        resources[lang] = { translation }
      }

      await i18n.use(initReactI18next).init({
        resources,
        lng: lang,
        fallbackLng: "ru",
        interpolation: {
          escapeValue: false,
        },
      })
    })()
  }
  return initPromise
}

export { initI18n }

export async function changeLanguage(lng: string) {
  if (!i18n.hasResourceBundle(lng, "translation")) {
    const translation = await (localeMap[lng] || localeMap.ru)()
    i18n.addResourceBundle(lng, "translation", translation)
  }
  await i18n.changeLanguage(lng)
  if (typeof window !== "undefined") {
    localStorage.setItem("language", lng)
  }
}

export default i18n
