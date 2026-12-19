/**
 * Entrypoint для мобильного сборщика Electrobun.
 *
 * Android-таргет требует хотя бы один `build.views`, иначе `resolveMobileConfig`
 * падает с «No build.views entries are configured». Сам интерфейс собирает Vite
 * (`dist/` → `views/launcher` через `build.copy`), поэтому представлению нужен
 * только пустой модуль: он не отрисовывает ничего и не дублирует React-бандл.
 *
 * Файл подключается только при `XNLC_ANDROID_TARGET=1` (см. electrobun.config.ts),
 * поэтому десктопная сборка о нём не знает.
 */
export {}
