import type { VersionJson } from '../types/index.js';
import {join, resolve, sep} from 'node:path';
import {catalog} from '../install/android-lock.generated.js';

// Для JNA 3/4 нет совместимого Android ARM64 dispatch. Обновляем обе части
// привязки вместе до минимальной версии, закреплённой в каталоге natives.
function legacyJna(name: string) {
  const platform = !name.startsWith('net.java.dev.jna:jna:');
  const module = platform ? 'jna-platform' : 'jna';
  const path = `net/java/dev/jna/${module}/5.13.0/${module}-5.13.0.jar`;
  const sha1 = platform ? '88e9a306715e9379f3122415ef4ae759a352640d' : '1200e7ebeedbe0d10062093f32925a912020e747';
  return { name: `net.java.dev.jna:${module}:5.13.0`, downloads: {artifact: {
    path, sha1, size: platform ? 1363209 : 1879325, url: `https://libraries.minecraft.net/${path}`,
  }} };
}

export function androidVersion(version: VersionJson, replaceBindings = false): VersionJson {
  const upgradeJna = replaceBindings && version.libraries?.some(lib => /^net\.java\.dev\.jna:jna:[34]\./.test(lib.name));
  return { ...version, libraries: (version.libraries ?? []).flatMap<VersionJson['libraries'][number]>(lib => {
    if (upgradeJna && /^net\.java\.dev\.jna:(jna|platform|jna-platform):[34]\.[^:]+$/.test(lib.name)) {
      return [{...lib, ...legacyJna(lib.name)}];
    }
    if (replaceBindings && /^org\.lwjgl(?:\.lwjgl)?:/.test(lib.name)) return [];
    // JInput нужен LiteLoader (InputManager ссылается на его классы), но только
    // чистый Java-jar: платформенные natives для Android недоступны.
    if (replaceBindings && /^net\.java\.jinput:/.test(lib.name) && !/^net\.java\.jinput:jinput:/.test(lib.name)) return [];
    if (/:natives-(linux|windows|osx|macos)/.test(lib.name)) return [];
    if (!lib.natives) return [lib];
    if (!lib.downloads?.artifact) return [];
    const { natives, ...java } = lib;
    return [java];
  }) };
}

export const androidJavaMajors = [8, 17, 21, 25] as const;

export function androidVersions(major: number, libraries: string[], override?: number) {
  const required = androidJavaMajors.find(value => value >= major);
  if (!required) throw new Error('Unsupported Android Java version');
  let java: number = required;
  if (override !== undefined) {
    if (!androidJavaMajors.includes(override as typeof androidJavaMajors[number])) throw new Error('Unsupported Android Java version');
    if (override < required) throw new Error(`Android Java ${override} is too old for this build (Java ${required}+ required)`);
    java = override;
  }
  const lwjgl = libraries.some(name => /^org\.lwjgl:lwjgl:3\.4\./.test(name)) ? '3.4.1' : '3.3.3';
  return { java, lwjgl };
}

// LWJGL2 (2.x, например 1.7.10) идёт через
// lwjgl-lwjglx мост, а для LWJGL3 этот jar — лишний модуль org.lwjgl.lwjglx,
// конфликтующий с org.lwjgl (JPMS split package при резолве Forge patchy).
function isLwjgl2(libraries: string[]) {
  for (const name of libraries) {
    const match = /^org\.lwjgl(?:\.lwjgl)?:lwjgl:(\d+(?:\.\d+)*)/.exec(name);
    if (!match) continue;
    const version = Number(match[1].replace(/\./g, ''));
    if (version >= 200 && version <= 999) return version <= 299;
  }
  return false;
}

function lwjglJarRank(name: string, version: string) {
  if (name === 'lwjgl.jar') return 0;
  if (name === `lwjgl-${version}-merged-modules.jar`) return 1;
  if (name === 'lwjgl-lwjglx.jar') return 3;
  return name.endsWith('.jar') ? 2 : 4;
}

export function androidPlan(gameDir: string, major: number, args: string[], mainClass: string, gameArgs: string[], libraries: string[], root: string, bindings = libraries, javaOverride?: number, javaHome?: string, env?: Record<string, string>) {
  const cp = args.indexOf('-cp');
  const classpath = args[cp + 1]?.split(':');
  if (cp < 0 || !classpath?.every(Boolean)) throw new Error('Invalid Android classpath');
  const memory = args.find(arg => arg.startsWith('-Xmx')) ?? '-Xmx2048M';
  const match = /^-Xmx(\d+)([mg])$/i.exec(memory);
  if (!match) throw new Error('Invalid Android heap');
  const heap = Number(match[1]) * (match[2].toLowerCase() === 'g' ? 1024 : 1);
  const {java, lwjgl} = androidVersions(major, libraries, javaOverride);
  if (heap < 512 || heap > 65536) throw new Error('Unsupported Android runtime configuration');
  const jvmArgs = args.filter((arg, i) => i !== cp && i !== cp + 1 && !/^(-Xmx|-Djava\.library\.path=)/.test(arg));
  const nativeDir = join(root,'native');
  const jna = bindings.find(n=>n.startsWith('net.java.dev.jna:jna:'))?.split(':')[2];
  const lwjglRoot = `app_runtime/lwjgl/${lwjgl}`;
  const lwjgl2 = isLwjgl2(libraries);
  const runtimes = resolve(root, 'runtimes');
  let resolvedJavaHome = join(root, 'runtimes', `jre-${java}`);
  if (javaHome !== undefined) {
    resolvedJavaHome = resolve(javaHome);
    if (!resolvedJavaHome.startsWith(runtimes + sep)) throw new Error('Invalid Android Java home');
  }
  const paths = {
    javaHome:resolvedJavaHome, nativeDir,
    jna: jna && catalog.some(i=>i.source.includes(`/jna/${jna}/`)) ? join(root,'runtimes/jna',jna,'natives/arm64-v8a') : nativeDir,
    cacio:join(root,'components',java===8?'caciocavallo':'caciocavallo17'),
    lwjglNatives:join(root,lwjglRoot,'natives/arm64-v8a'),
    lwjglJars:catalog.filter(i=>i.source.startsWith(`src/main/assets/${lwjglRoot}/`) && i.source.endsWith('.jar'))
      .map(i=>({name:i.source.slice(i.source.lastIndexOf('/')+1), path:join(root,i.source.slice('src/main/assets/'.length))}))
      .filter(({name})=>lwjgl2 || name!=='lwjgl-lwjglx.jar')
      .sort((a,b)=>lwjglJarRank(a.name,lwjgl)-lwjglJarRank(b.name,lwjgl) || a.name.localeCompare(b.name))
      .map(({path})=>path),
  };
  return { schema: 2, gameDir, java, lwjgl, heap, classpath, jvmArgs, mainClass, gameArgs, paths,
    ...(env ? { env } : {}) };
}

export type AndroidLaunchPlan = ReturnType<typeof androidPlan>;
