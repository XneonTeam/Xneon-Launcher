// Фрагмент build.gradle.kts штатного :app, добавляется генератором Xneon Launcher.
val coreDir = rootProject.file("../../../android")
val abi = "arm64-v8a"
val serverStdinClasses = layout.buildDirectory.dir("serverStdinClasses")
val compileServerStdinAgent = tasks.register<JavaCompile>("compileServerStdinAgent") {
    source = fileTree(coreDir.resolve("server-stdin-agent/src")) { include("**/*.java") }
    classpath = files()
    destinationDirectory.set(serverStdinClasses)
    options.release.set(8)
}
val serverStdinAgent = tasks.register<Jar>("serverStdinAgent") {
    dependsOn(compileServerStdinAgent)
    from(serverStdinClasses)
    archiveFileName.set("server-stdin-agent.jar")
    destinationDirectory.set(layout.buildDirectory.dir("serverStdinAgent"))
    manifest { attributes("Premain-Class" to "org.xneon.launcher.ServerStdinAgent") }
}
val gameAssets = tasks.register<Sync>("gameAssets") {
    into(layout.buildDirectory.dir("gameAssets"))
    // В каталоге генератора могут сохраниться ресурсы удалённого backend фазы 0.
    from(file("src/main/assets")) { exclude("www/native-engine/**") }
    from(listOf(coreDir.resolve("LICENSE"), coreDir.resolve("NOTICE.md"))) { into("notices/game-runtime") }
    from(coreDir.resolve("runtime/res/raw")) { include("*.txt"); into("notices/game-runtime") }
    from(serverStdinAgent) { into("game-runtime") }
}
val gameJni = tasks.register<Sync>("gameJni") {
    into(layout.buildDirectory.dir("gameJni"))
    from(coreDir.resolve("native/jniLibs")) {
        // У libcutils из Kopper нет SONAME: Android ищет DT_NEEDED в каталоге APK.
        include("$abi/libunpack200.so", "$abi/libcutils.so")
    }
}
android {
    ndkVersion = "25.2.9519653"
    signingConfigs.getByName("debug") {
        val previousKey = rootProject.file("../debug.keystore")
        if (previousKey.exists()) storeFile = previousKey
    }
    buildFeatures { prefab = true }
    externalNativeBuild { ndkBuild { path = coreDir.resolve("native/jni/Android.mk") } }
    sourceSets.getByName("main") {
        for (group in listOf("runtime", "graphics", "native", "input", "platform")) {
            java.srcDir(coreDir.resolve("$group/java"))
        }
        assets.setSrcDirs(listOf(layout.buildDirectory.dir("gameAssets")))
        jniLibs.srcDir(layout.buildDirectory.dir("gameJni"))
    }
    packaging {
        jniLibs.excludes += "**/libawt_headless.so"
        jniLibs.pickFirsts += "**/libc++_shared.so"
        resources.excludes += "META-INF/versions/9/OSGI-INF/MANIFEST.MF"
    }
    // Стандартный фильтр <dir>_* исключает www/__electrobun вместе с мостом WebView.
    androidResources.ignoreAssetsPattern = "!.svn:!.git:!.ds_store:!*.scc:.*:!CVS:!thumbs.db:!picasa.ini:!*~"
}
tasks.named("preBuild") { dependsOn(gameAssets, gameJni) }
val verifyDebugBridge = tasks.register("verifyDebugBridge") {
    val apk = layout.buildDirectory.file("outputs/apk/debug/app-debug.apk")
    doLast {
        ZipFile(apk.get().asFile).use { zip ->
            for (path in listOf("assets/www/__electrobun/preload.js", "assets/www/__electrobun/bridge.js",
                "assets/bun/main.js", "assets/www/views/launcher/index.html", "lib/$abi/libbun.so",
                "lib/$abi/libElectrobunCore.so", "lib/$abi/libpojavexec.so", "lib/$abi/libunpack200.so", "lib/$abi/libcutils.so",
                "lib/$abi/libawt_xawt.so", "lib/$abi/libjsound.so",
                "lib/$abi/libdriver_helper.so", "lib/$abi/libexithook.so", "lib/$abi/libbytehook.so",
                "lib/$abi/libpojavexec_awt.so", "lib/$abi/liblinkerhook.so", "assets/game-runtime/server-stdin-agent.jar", "assets/notices/game-runtime/LICENSE",
                "assets/notices/game-runtime/NOTICE.md")) {
                check((zip.getEntry(path)?.size ?: 0L) > 0L) { "Missing Android payload: $path" }
            }
            val forbidden = listOf("assets/www/native-engine/", "assets/runtimes/", "assets/app_runtime/", "assets/components/",
                "assets/game/", "lib/$abi/libawt_headless", "lib/$abi/libng_gl4es", "lib/$abi/libjnidispatch",
                "lib/$abi/libSDL", "lib/$abi/libEGL_angle", "lib/$abi/libGLESv2_angle", "lib/$abi/libopenal", "lib/$abi/liblwjgl", "lib/$abi/libOSMesa", "lib/$abi/libgl4es", "lib/$abi/libmobileglues")
            for (entry in zip.entries().asSequence()) {
                check(forbidden.none { entry.name.startsWith(it) }) { "Unexpected game dependency: ${entry.name}" }
            }
        }
    }
}
tasks.matching { it.name == "assembleDebug" }.configureEach { finalizedBy(verifyDebugBridge) }
dependencies {
    implementation("com.bytedance:bytehook:1.0.10")
    implementation("androidx.annotation:annotation:1.8.2")
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("org.apache.commons:commons-compress:1.28.0")
    implementation("org.tukaani:xz:1.12")
    implementation("top.fifthlight.touchcontroller:proxy-client-android:0.0.5")
}
