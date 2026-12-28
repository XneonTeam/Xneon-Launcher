import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8")

test("диалог закрытия по тройному «Назад» рисуется в renderer, а не системным AlertDialog", () => {
  const dialog = read("components/launcher/android-back-close-dialog.tsx").replace(/\r\n/g, "\n")
  const back = read("lib/android-back.ts").replace(/\r\n/g, "\n")
  const app = read("src/App.tsx")

  expect(dialog).toContain("ActionConfirmDialog")
  expect(dialog).toContain('mobile?.on("lifecycle.close-request"')
  expect(dialog).toContain("__xneonHandleAndroidBack")
  expect(dialog).toContain("dismissOpenOverlay()")
  expect(dialog).toContain("app.setBackDialogOpen")
  expect(dialog).toContain("window.electrobunAPI?.close()")
  expect(app).toContain("AndroidBackCloseDialog")

  expect(back).toContain("Escape")
  expect(back).toContain("hasOpenOverlay")
  expect(back).toContain(".launcher-modal-overlay")
  expect(back).toContain('[data-slot="dialog-content"]')
  expect(back).toContain('[role="dialog"]')

  for (const file of [
    "components/launcher/addon-detail-modal.tsx",
    "components/launcher/onboarding-modal.tsx",
    "components/launcher/onboarding/offline-modal.tsx",
  ]) {
    expect(read(file)).toContain("Escape")
  }
})

test("подписи диалога закрытия переведены на все локали", () => {
  for (const locale of ["ru", "en", "uk", "de", "es", "pl"]) {
    const source = read(`src/i18n/locales/${locale}/translation.json`)
    const json = JSON.parse(source) as Record<string, string>
    expect(json["common.closeAppTitle"]).toBeTruthy()
    expect(json["common.closeAppDescription"]).toBeTruthy()
    expect(json["common.close"]).toBeTruthy()
    expect(json["common.cancel"]).toBeTruthy()
  }
})
