# Интеграция Xneon Launcher

Актуальные точки входа и контракты. Исторические отчёты не являются результатами
проверки текущего рабочего дерева. Для текущего прогона смотрите журнал проверки,
а не старые числа pass/fail в аудитах.

## Подготовка и проверка

Нужны Bun **1.5.0** для разработки и сборки, Hutch **0.30.0** / Electrobun **2.0.9-beta.36**. Официальный devkit включает Bun **1.4.4**. Локальный форк **2.0.9-beta.39** для Windows x64 включает Bun **1.5.0**. Используйте
`bun install --frozen-lockfile`. В монорепозитории пакеты связываются workspace,
их `exports` указывают в `lib`, поэтому перед тестами нужна сборка зависимостей.

- `bun run prepare:desktop`: SDK prepare → credentials/catalog → одна сборка
  workspace-пакетов. Без `.env` credentials генерируются пустыми.
- `bun run typecheck`: renderer и main tsconfig; `typecheck:workspaces` — каждый пакет.
- `bun run test:offline`: desktop, parser unit/integration, archives, agent/security,
  Share domain, JS-клиент LiveOps. Нативные проверки используют platform guards.
- `test:live` и GUI smoke запускаются отдельно,
  только с выделенными fixtures/профилем. Они не являются обычным CI gate.
- `bun run build`: prepare → types → renderer → workers → Electrobun; Windows
  stable и canary сохраняют штатные артефакты Electrobun и добавляют Windows NSIS.
  `bun run dev` (также `dev:hmr`) один раз собирает main/workspaces/workers,
  запускает Vite на `http://127.0.0.1:5173/` и загружает его в native-окне.
  Изменения React/CSS применяются через HMR без перезапуска приложения;
  сохранение состояния зависит от границ React Fast Refresh.
  После изменений main, preload или конфигурации перезапустите команду.
  `bun run dev:bundled` сохраняет прежний запуск без Vite. Stable, canary и
  portable никогда не используют dev-сервер: HMR включается только при сборке
  обычного dev с `XNEON_DEV_HMR=1`. Порт занят — запуск завершается с ошибкой,
  а не подключается к чужому серверу. Штатные Setup ZIP/DMG/Setup.tar.gz,
  tar.zst и update manifests не преобразуются в Electron-подобный набор;
  [сборки и проверки NSIS](platform-builds.md).

Четыре workflow: `.github/workflows/ci.yml` (только проверки на PR/main/dispatch),
`release.yml` (stable, тег `v1.2.3`), `pre-release.yml` (canary, тег `v1.2.3-pre1`) и
`android-release.yml` (Android arm64 APK + sources). Каждый релизный пайплайн —
`tests → {build, build-linux, build-macos} → release` и собирает только свой канал.
Публикация обоих каналов включает Windows x64 (NSIS + SDK + portable), Linux x64
(Setup.tar.gz + deb/rpm/pacman/AppImage/tar.xz), macOS arm64 (DMG) и Android arm64
(APK + `-sources.zip`). Каждая платформа подписывает свой Manifest v1 отдельным
каталогом, затем `release` сливает их в `update-verified` и проверяет объединённый
allowlist. Список платформ — `scripts/release-targets.ts`; он обязан совпадать с
job-ами workflow.
Проверки `tests` и signing по-прежнему выполняются на Ubuntu.
На PR и push main запускается один Linux job с quality/offline gates, бюджет — 15 минут.
Формат `-preN` согласован с updater; stable-релиз не содержит canary-файлов и наоборот.
GUI/install E2E на Unix остаётся отдельной ручной проверкой (см. [unix-preflight.md](unix-preflight.md)); CI собирает и подписывает артефакты, но не доказывает установку и применение обновления.

## Обновления без локального bridge

Раньше рабочий апдейтер ходил в локальный HTTP-bridge на фиксированном порту. Сейчас
обновления читаются напрямую из плоских URL GitHub Releases — без локального порта и
внешнего сервера (canary лишь узнаёт номер последнего prerelease через GitHub Releases
API, см. ниже):

- **stable**: `https://github.com/<owner>/<repo>/releases/latest/download`
  (latest-релиз, prereleases исключаются GitHub).
- **beta/canary**: `https://github.com/<owner>/<repo>/releases/download/v<version>`
  (релиз конкретной версии: каждый prerelease публикуется отдельным релизом.
  Новейший тег `vX.Y.Z-preN` подсказывает GitHub Releases API; доверие даёт
  только Ed25519-подпись самого манифеста, а не ответ API).

`<owner>/<repo>` — идентичность текущей сборки: `GITHUB_REPOSITORY` в Actions,
`XNLC_REPOSITORY` для явной локальной сборки или `origin`/`upstream` Git. Генератор
`scripts/gen-repository-identity.ts` встраивает её в бандл, поэтому установленная
сборка не запускает Git и не угадывает владельца. Форк собирает собственный фид без
правок исходников; allowlist редиректов разрешает только его `releases/download`.

**Канал задаёт сама сборка** (`Resources/version.json.channel`): stable-пакет читает
`latest/download`, canary — `download/v<version>`. «Ветка обновлений» в настройках — это канал
установленной сборки, а не предпочтение. Выбор другой ветки сохраняется отдельно от
установленной и применяется установкой подписанного установщика другого канала из приложения.

Поток обновления внутри канала: один Ed25519-ключ проверяет подписанный **Manifest v1**
(`schemaVersion: 1`; одинаковые поля и подпись у Windows, Linux, macOS и Android). Windows-клиент
читает совместимый алиас `<base>/<channel>-win-x64-update-v2.json` и `.sig`
(`resolveVerifiedUpdate`), Unix — канонический
`<base>/<channel>-<platform>-<arch>-update.json` и `.sig`, Android — собственный
`<base>/<channel>-android-arm64-update.json` и `.sig` с APK и `versionCode`. Оба имени
публикуются байт-идентичными. Дальше Windows проверяет подпись, скачивает
NSIS-установщик и сверяет его размер и SHA-256 с манифестом, затем применяет
`/S --force-run`; нативное ядро Electrobun на Windows не используется, потому что
требует установку в `%LOCALAPPDATA%\org.xneon.launcher\<channel>`. Unix — transactional
helper с проверкой SHA-256, staging, атомарной подменой и health-подтверждением.
Android скачивает APK, проверяет подпись, `versionCode`, размер, SHA-256 и ZIP-сигнатуру
и передаёт его системному установщику через плагин `updater` (`FileProvider`), не
перезапуская процесс. Автоматического отката нет: при сбое helper останавливает новый
процесс и фиксирует `failed`, а `previous`/`profile-backup` остаются для ручного
восстановления. Формат манифеста един, реализации установки — платформенные.
Signer `scripts/sign-update-feed.ts` и проверка `scripts/verify-signed-update-feed.ts`
общие для всех платформ; публикация Unix пока закрыта до реального E2E.
Никакого temp-staging и перепроекции канала архива (`projectVerifiedArchive`) больше нет.
Отсутствующий манифест (404) трактуется как «обновлений нет», поэтому каналу не нужен
публичный релиз для работы. Переход возможен только на более новую версию, поэтому следующая
канареечная сборка обязана иметь номер выше установленной stable-версии, а не повторять
прежний pre-номер.
Ручной запуск (`workflow_dispatch`) собирает artifacts без публикации; на tag — публикует.
Signing и публикация используют environment `release-signing`, PR не получает release secrets.
Локальный Windows-прогон не доказывает запуск native Linux/macOS.
**Бутстрап**: старые сборки с baseUrl локального bridge сами обновиться не могут — первая
GitHub-only версия устанавливается вручную.

## IPC и владение данными

Адреса общих сервисов живут в `@xnlc/urls`; динамические источники Minecraft —
в `@xnlc/urls/minecraft`. Core и Servers используют один реестр. Адреса читаются
лениво, поэтому включение BMCLAPI после импорта не оставляет старый снимок.
Список поддерживаемых переопределений — `packages/xnlc-urls/README.md`.

Вход Microsoft сообщает реальные этапы через `auth:microsoft-progress`:
Microsoft token → Xbox Live → XSTS → Minecraft token → профиль → сохранение.
Событие содержит только `requestId` и `stage` и отправляется окну-инициатору.
`useMicrosoftAuthProgress` игнорирует события другой попытки и снимает подписку
при размонтировании. OAuth и Device Code используют один контракт.

Microsoft OAuth использует явно настроенный `microsoftClientId` из БД либо
`MICROSOFT_CLIENT_ID`, встроенный через генератор credentials. Device Code
использует отдельный `microsoftDeviceClientId`/`MICROSOFT_DEVICE_CLIENT_ID`.
Это независимые сценарии: OAuth — стандартный вход Minecraft через Live
`oauth20_authorize.srf`/`oauth20_token.srf`, desktop redirect и scope
`service::user.auth.xboxlive.com::MBI_SSL`; Device Code — зарегистрированное
приложение Xneon Launcher через consumers v2 и scopes `XboxLive.SignIn XboxLive.offline_access`.
Client ID явно задаются отдельно, между способами не подставляются. Client Secret
desktop-приложению не нужен. Оба способа выбираются вручную; ошибки авторизации
не запускают другой способ автоматически. Проверки согласия, регистрации и
доступа к Minecraft Services остаются на стороне Microsoft и не обходятся.

Событийными темами владеет main (`liveops.ts`, `liveops-runtime.ts`). По умолчанию
origin — `https://liveops.xneon.org`; `XNLC_LIVEOPS_URL` переопределяет адрес,
а явно пустое значение выключает сеть. Проверенный
пакет хранится в `<userData>/event-theme-cache/`, настройка `eventTheme` отделена
от `customThemes`. `theme-store.ts` добавляет ивент к готовым темам, ручной выбор
передаёт через `liveops:select`; `settings:set("theme")` использует тот же
контроллер. IPC-типы — `LiveopsThemeRef`/`LiveopsStatus` из `@xnlc/types`.
Глобальный переключатель в «Готовых темах» хранится обычной настройкой
`autoApplyLiveOps` (`"true"`/`"false"`, по умолчанию true), не отдельным состоянием
кампании. Ручной выбор, ожидающий завершения polling/сохранения, откладывает
первое автоназначение; нормализация старого preset ID при старте не вызывает
ручной IPC. Регрессии — `tests/electrobun/themes-liveops.test.ts` и
`tests/liveops/auto-apply.test.mjs`.

1. Добавьте канал в `packages/xnlc-types/src/ipc-contracts.ts` (`IpcInvokeMap`),
   публичный метод API и DTO в том же пакете.
2. Зарегистрируйте handler в соответствующем `electrobun/main/` модуле через
   типизированный `rpcRegistry.handle`: проверяются аргументы **и return**.
   Runtime-вход недоверенный: проверяйте идентификаторы, типы, границы и пути.
3. Добавьте bridge в `electrobun/preload.ts`; `src/electrobun.d.ts` наследует
   общий API, а не содержит вторую копию интерфейса.
4. Для событий используйте `IpcEventMap`, не invoke map. Генератор
   `scripts/gen-agent-ipc-catalog.mjs` разделяет события/запросы и сверяет
   объявленные registrations. `--check` обнаруживает устаревший каталог.
   Эта статическая проверка не заменяет runtime-тест регистрации/политики доступа.
5. Выполните `bun run build` и регрессионные тесты затронутой подсистемы.

Main владеет SQLite и сессиями аккаунтов. Renderer получает `PublicAccount` и
результаты auth без access/refresh/client token. Выбор активного аккаунта —
`setActiveAccount`, порядок — `reorderAccounts`, отображение/новый offline —
совместимый `saveAccount`, который не принимает сессионные поля.
Обновление установленного модпака согласует файловый journal с
`builds/modpack-persistence.ts`: main записывает SQLite metadata/content до
commit-marker. Recovery выполняется до переноса каталогов и `startup:ready`;
схема14 сохраняет SQL backup только pack-owned полей. Renderer принимает
`launcher:modpack-updated`, инвалидирует устаревшие metadata-патчи и перечитывает
main, а не записывает прежний snapshot обратно. См. `docs/modpack-installation.md`.

Legacy localStorage переносится одноразовой атомарной миграцией, добавляющей
только отсутствующие ID: существующие сессии и active account не перезаписываются.
Неизвестные и не принятые записи не удаляются из исходного хранилища молча.
safeStorage защищает токены при доступном OS keyring; plaintext старого профиля
не теряется при отказе миграции. Это не защита от компрометации процесса/ОС.

`build:set-intent-path` — **legacy ensure-directory**, не запись произвольного пути:
он проверяет ожидаемый каталог. Путь сохраняется через `insertBuild`/
`updateBuildFields`. `BuildWriteQueue` — владелец renderer-очереди патчей;
старое подтверждение не очищает новые значения, failed patches остаются для retry.

## Импорт, файлы и пакеты

- Установка модпаков использует `builds/modpack-install.ts`: staging, managed
  manifest, write-ahead journal, rollback/recovery. См. [детали](modpack-installation.md).
  Не удаляйте прежнюю версию перед скачиванием; миры, overrides и disabled layouts сохраняются.
- `mc-server-creation.ts` готовит файлы до записи БД, компенсирует ошибки,
  возвращает сохранённый порт. Крупный custom JAR копируется асинхронно.
- `mc-server-start.ts` владеет подготовкой Java/JAR и проверяет stop-token
  после каждого await. Тесты импортируют сценарий, не вырезают функцию из IPC.
- `builds/modpack-service.ts` отделяет чтение индексов, проверки активности и
  подготовку файловой транзакции/дозагрузки от регистрации build handlers.
- Java discovery живёт в `main/java-discovery.ts`, независимо от регистрации system IPC.
- `@xnlc/archives` — единый ZIP слой. Reader поддерживает single-disk ZIP64,
  числа только в safe integer; encryption/multi-disk/неподдерживаемые методы запрещены.
  Writer также формирует ZIP64 при больших размерах/числе записей; настроенные
  бюджеты и ограничения safe integer продолжают действовать.
- Server JAR analyzer и content parser имеют разные задачи. Общие Fabric/Forge/
  NeoForge metadata защищены parity fixtures, server heuristics не заменены parser.

## Workers и завершение

`scripts/build-bun-workers.mjs` собирает Minecraft process entry, archive Worker
и batch scan-worker. `electrobun.config.ts` копирует `dist-workers` в
`Resources/app/bun/workers`; имена централизованы в `platform/resources.ts`.
По умолчанию main использует **worker** для списков от 48 файлов: крупный
разбор JAR переносится из главного потока, мелкие списки остаются inline.
Порог `SCAN_WORKER_MIN_FILES` централизован в `@xnlc/parser`, лаунчер лишь
сообщает путь к упакованному entry. Переключателей архитектуры нет; без
упакованного entry parser берёт module-relative `scan-worker.ts`/`.js`, поэтому
крупный скан идёт через worker и в dev/test. Worker-тест обязан подтвердить
настоящий выбранный путь, отмену и передачу результатов.

ArchiveService ограничивает тяжёлые операции двумя одновременно, ожидающие
задачи отменяются до создания Worker; кооперативная отмена ограничена 5 с,
вся операция — 30 минутами. Кэши metadata
имеют TTL/LRU, build content — лимит количества и оценочного веса; рабочие
UI-снимки и pending writes являются отдельными владельцами памяти.

Cleanup регистрируется через `platform/shutdown.ts`. Не создавайте новый цикл
`preventDefault → cleanup → app.quit`: общий барьер ждёт задачи, затем закрывает
SQLite и выходит. SDK update использует prepare без преждевременного выхода и
строгий checkpoint/reopen. Политика игровых/серверных JVM не изменяется молча.

## Identity, локализация и Share

`lib/app-meta.ts` получает версию из root package.json. Встроенные клиенты
получают `XNLC_APPLICATION_USER_AGENT` через build define; standalone пакеты
имеют собственный default, Share source также принимает override.
Progress переносит `messageKey`/параметры и переводится в renderer через i18next.

Share: домен — `packages/xnlc-share` (манифесты, ветки, слияние, файловые транзакции).
Это не Electron preload API.
Адрес API — `https://share.xneon.org` (`SERVICE_URLS.share`), переопределяется только
`XNLC_SHARE_URL`; сохранённый в `settings.share.credentials` адрес сервис не задаёт и
служит лишь признаком, что токен выдан этому же хосту (`electrobun/main/share/service-url.ts`).
Запросы Share обязаны нести `User-Agent` лаунчера (`shareHeaders` в
`electrobun/main/share/http.ts`, `ShareApiClient`): без него Cloudflare перед доменом
отдаёт HTML-страницу challenge с 403, и вместо JSON приходит ошибка разбора.
Установка из Share разрешает файлы CurseForge тем же ключом, что и каталог модов
(`curseforgeApiKey` из `@xnlc/mods`): `CF_API_KEY`, затем `CURSEFORGE_API_KEY`,
затем встроенный ключ сборки. Без ключа источник отвечает `SOURCE_AUTH`.
Сохранение инкрементальное; immutable commits не копируются со всеми манифестами
при каждой смене роли. Сетевое тело не держит metadata queue, но ACL, квоты и GC
остаются в её критической секции. Полный GET сохраняет прежний контракт полной истории.

## Локальный Electrobun на Windows x64

В каталоге package форка MAINER4IK/electrobun-extended запустите `bun build.ts --release` на Bun 1.5.0.
Укажите абсолютный путь к его `package/dist` в `HUTCH_ELECTROBUN_DEVKIT_ROOT` или одной
строкой в локальном файле `.hutch/xneon-devkit.local`. Переменная имеет приоритет.
CI и Android не читают локальный файл. Для возврата к официальной версии уберите
переменную и выполните сборку с `XNEON_USE_UPSTREAM=1` и `XNEON_BUN_MODE=runtime`.

Команда `bun run package` по умолчанию оставляет отдельный Bun и Resources/main.js.
Для эксперимента с локальным форком задайте `XNEON_BUN_MODE` в процессе сборки.

| Режим | Команда для загрузчика |
| --- | --- |
| compile | bun build --compile |
| compile-trim | bun build --compile --trim |
| aot | bun compile |
| aot-trim | bun compile --trim с дополнительным входом app/bun/index.js |
| aot-file | bun compile --no-compile-runtime, нужен тот же Bun для --aot-program-file |

AOT использует `--aot-allow-code-from-disk` для внешних Worker и ресурсов.
Код приложения в Worker остаётся на диске. Для автономных EXE загрузчик
выделяет IPC-вход игрового worker. Экспериментальные режимы требуют исходников
форка рядом с dist. Проверяйте результат командой `bun scripts/smoke-windows.ts`
после stable-сборки. Она открывает тестовое окно с временным профилем и проверяет
IPC, сохранение настройки и остановку игрового worker без запуска игры.
