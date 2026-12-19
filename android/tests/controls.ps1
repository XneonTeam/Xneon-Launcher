$ErrorActionPreference = 'Stop'
$lib = (Get-ChildItem "$HOME/.gradle/wrapper/dists" -Filter 'gradle-8.14.3' -Directory -Recurse | Select-Object -First 1).FullName + '/lib'
$stdlib = (Get-ChildItem "$lib/kotlin-stdlib-*.jar" | Select-Object -First 1).FullName
$out = Join-Path $PSScriptRoot '../../../.local-research/controls.jar'
$src = Join-Path $PSScriptRoot '../input/java/com/movtery/layer_controller'
$log = Join-Path $PSScriptRoot '../runtime/java/org/xneon/launcher/runtime/Log.kt'
java -cp "$lib/*" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect -classpath $stdlib $src $log "$PSScriptRoot/ControlTest.kt" -d $out
if ($LASTEXITCODE) { exit $LASTEXITCODE }
java -cp "$out;$stdlib" ControlTestKt
exit $LASTEXITCODE
