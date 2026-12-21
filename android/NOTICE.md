# Xneon Launcher - Android Game Runtime

**Изменения компонентов Zalith Launcher 2 с 15 декабря 2026 г.**
В Xneon Launcher изменены структура каталогов, пакеты Java и сборка Gradle. Для интеграции с Electrobun адаптированы вызовы JNI, обработка ввода и проверка поддержки Vulkan. Это не официальная сборка Zalith Launcher 2.

Zalith Launcher 2  
Copyright (C) 2025-2026 MovTery <movtery228@qq.com> and contributors

Оригинал: https://github.com/ZalithLauncher/ZalithLauncher2

Xneon Launcher распространяется по GNU GPL v3 без гарантий. См. LICENSE рядом с этим файлом. Для файлов с разрешением использовать более поздние версии GPL это разрешение сохраняется. При распространении модификаций отличайте их названием или версией и сохраняйте отображаемые уведомления об авторстве. Сторонние компоненты сохраняют собственные лицензии.

## TouchController

Поддержка мода [TouchController](https://modrinth.com/mod/touchcontroller) использует клиентскую библиотеку `top.fifthlight.touchcontroller:proxy-client-android:0.0.5`, распространяемую по GNU LGPL v3. Текст лицензии находится в `runtime/res/raw/lgpl_3_license.txt`. Исходный код библиотеки доступен в опубликованных Maven-артефактах `proxy-client` и `proxy-client-android` вместе с `-sources.jar`.

## Исходники и сборка

Исходники этой сборки можно скачать на странице релиза в архиве `*-sources.zip`.

Для сборки APK выполните `bun run android:build` в корневом каталоге проекта Xneon Launcher.
