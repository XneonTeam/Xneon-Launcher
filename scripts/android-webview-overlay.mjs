// Bun preload для сборки Android (см. scripts/android.mjs).
//
// electrobun-android генерирует ElectrobunActivity.kt без useWideViewPort и
// loadWithOverviewMode. Без них WebView игнорирует meta viewport из index.html
// (width=1420), рисует десктопную сетку 1:1 и обрезает её справа. Плагин
// добавляет эти настройки в шаблон project.ts до генерации проекта, поэтому
// изменение переживает перегенерацию build-electrobun/mobile/android.
import { readFileSync } from "node:fs"
import { resolve } from 'node:path'

const anchor = "        val settings = webView.settings\n"
const addition =
  anchor +
  "        webView.webChromeClient = launcherFilePicker\n" +
  "        settings.useWideViewPort = true\n" +
  "        settings.loadWithOverviewMode = true\n"

Bun.plugin({
  name: "xneon-android-webview-viewport",
  setup(builder) {
    builder.onLoad({ filter: /[\\/]mobile[\\/]android[\\/]saf-plugin\.ts$/ }, ({ path }) => {
      const source = readFileSync(path, 'utf8')
      const call = 'resolver.takePersistableUriPermission(uri, flags)'
      if (!source.includes(call)) throw new Error('Incompatible Electrobun SAF flags')
      return { loader: 'ts', contents: source.replace(call, `when (flags) {
                    Intent.FLAG_GRANT_READ_URI_PERMISSION -> resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    Intent.FLAG_GRANT_WRITE_URI_PERMISSION -> resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
                    (Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION) -> resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
                    else -> throw SecurityException("Missing URI permission")
                }`) }
    })
    builder.onLoad({ filter: /[\\/]package[\\/]src[\\/]mobile[\\/]android[\\/]project\.ts$/ }, ({ path: file }) => {
      let contents = readFileSync(file, "utf8").replaceAll("\r\n", "\n")
      const runtime = readFileSync(resolve(import.meta.dir, '../android/build/runtime.gradle.kts'), 'utf8')
      function extend(anchor, replacement) {
        if (contents.split(anchor).length !== 2) throw new Error(`Incompatible Electrobun project.ts: ${anchor}`)
        contents = contents.replace(anchor, () => replacement)
      }
      extend('android.useAndroidX=false', 'android.useAndroidX=true')
      extend('    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {', `    private val launcherFilePicker = LauncherFilePicker(this)
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (launcherFilePicker.result(requestCode, resultCode, data)) return`)
      extend('        super.onDestroy()', `        launcherFilePicker.cancel()
        super.onDestroy()`)
      extend('<application', `<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_SPECIAL_USE" />
    <uses-permission android:name="android.permission.WAKE_LOCK" />
    <uses-permission android:name="android.permission.BLUETOOTH" android:maxSdkVersion="30" />
    <uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />
    <application`)
      // HotSpot 8 ARM64 не умеет кодировать адреса с тегом Android.
      extend('android:allowBackup="true"', `android:allowBackup="false"
        android:allowNativeHeapPointerTagging="false"`)
      // Только окно лаунчера: GameActivity наследует исходную тему приложения.
      extend('android:name=".ElectrobunActivity"', `android:name=".ElectrobunActivity"
            android:theme="@style/LauncherTheme"`)
      extend('    </style>\n</resources>', `    </style>
    <style name="LauncherThemeBase" parent="AppTheme">
        <item name="android:windowDisablePreview">true</item>
        <item name="android:windowBackground">#141420</item>
    </style>
    <style name="LauncherTheme" parent="LauncherThemeBase" />
</resources>`)
      const styles = 'writeFileSync(join(mainDir, "res", "values", "styles.xml"), renderStyles());'
      extend(styles, `${styles}
        mkdirSync(join(mainDir, "res", "values-v31"), { recursive: true });
        writeFileSync(join(mainDir, "res", "values-v31", "xneon.xml"), '<resources><style name="LauncherTheme" parent="LauncherThemeBase"><item name="android:windowSplashScreenAnimatedIcon">@android:color/transparent</item></style></resources>');`)
      // Не показываем пустой WebView до первого документа. При сбое загрузки
      // снимаем ограничение по таймауту, чтобы не скрыть диагностику хоста.
      extend('        setContentView(container)', `        setContentView(container)
        val firstFrame = android.view.ViewTreeObserver.OnPreDrawListener { pageVisible }
        container.viewTreeObserver.addOnPreDrawListener(firstFrame)
        container.postDelayed({
            container.viewTreeObserver.removeOnPreDrawListener(firstFrame)
            container.invalidate()
        }, 4000L)`)
      extend('    private var splashView:', '    private var pageVisible = false\n    private var splashView:')
      extend('            host?.onPageCommitVisible(url)', `            if (url != null && url != "about:blank") pageVisible = true
            host?.onPageCommitVisible(url)`)
      extend('        </activity>\n        <provider', `        </activity>
        <activity android:name="org.xneon.launcher.GameActivity" android:exported="false" android:process=":game"
            android:screenOrientation="landscape" android:configChanges="orientation|screenSize|keyboardHidden|uiMode|density"
            android:enableOnBackInvokedCallback="true" />
        <service android:name="org.xneon.launcher.ServerService" android:exported="false" android:process=":server"
            android:foregroundServiceType="specialUse">
            <property android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE" android:value="Minecraft server" />
        </service>
        <service android:name="org.xneon.launcher.RelayService" android:exported="false"
            android:foregroundServiceType="specialUse">
            <property android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE" android:value="XN-Connect tunnel" />
        </service>
        <provider android:name="org.xneon.launcher.LauncherDocuments" android:authorities="\\\${applicationId}.documents"
            android:exported="true" android:grantUriPermissions="true" android:permission="android.permission.MANAGE_DOCUMENTS">
            <intent-filter><action android:name="android.content.action.DOCUMENTS_PROVIDER" /></intent-filter>
        </provider>
        <provider`)
      extend('renderAppGradle(config));', `"import java.util.zip.ZipFile\\n" + renderAppGradle(config) + ${JSON.stringify(runtime)});`)
      if (!contents.includes("useWideViewPort")) {
        if (contents.split(anchor).length !== 2) {
          throw new Error("Incompatible Android project.ts: configureWebView anchor not found")
        }
        contents = contents.replace(anchor, addition)
      }
      return { contents, loader: "ts" }
    })
  },
})
