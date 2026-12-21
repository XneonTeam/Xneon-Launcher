import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import * as fs from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { readArchiveEntries } from '@xnlc/archives';
import type { Downloader } from './downloader.js';
import type { DownloadProgressCallback } from '../types/index.js';
import { catalog, revision } from './android-lock.generated.js';

export interface AndroidJavaRuntime {
  /** Имя каталога в `<root>/runtimes/<name>` (импортированная пользователем JRE). */
  name: string;
  /** Каталог рантайма внутри `<root>/runtimes`. */
  home: string;
  /** Major из `release` (`8`, `17`, `21`, `25`). */
  major: number;
}

export interface AndroidTarget {
  runInstaller?: (plan: import('../launch/android-runtime.js').AndroidLaunchPlan, libraries: string[], progress?: DownloadProgressCallback) => Promise<void>;
  root: string;
  renderer: string;
  turnip?: boolean;
  /** Выбранная пользователем версия Java вместо автоматической (только 8/17/21/25). */
  java?: number;
  /** Импортированный пользователем рантайм из `<root>/runtimes/<name>`. */
  javaRuntime?: AndroidJavaRuntime;
  checkGraphics?: (clientJar: string) => Promise<void>;
  unpackJava: (major: number, revision: string, stage: string) => Promise<void>;
}

const renderers = new Map<string, string[]>([
  ['opengles2', ['libgl4es_114.so']],
  ['opengles3', ['NG-GL4ES-release.aar']],
  ['opengles3_mobileglues', ['MobileGlues-release.aar', 'libshaderconv.so', 'spirv-cross-natives.aar', 'libEGL_angle.so', 'libGLESv2_angle.so', 'SimpleFPEWrapper-release.aar']],
  ['gallium_freedreno', ['libOSMesa_8.so', 'libvulkan_freedreno.so', 'kopper-zink-release.aar']],
  ['gallium_panfrost', ['libOSMesa_2300d.so']],
  ['gallium_virgl', ['libOSMesa_2121.so', 'libvirgl_test_server.so']],
  ['opengles3_desktopgl_zink_kopper', ['kopper-zink-release.aar', 'libvulkan_freedreno.so']],
]);

export function androidArtifacts(java: number, lwjgl: string, renderer: string, libraries: string[], turnip = false) {
  const graphics = renderers.get(renderer);
  if (!graphics) throw new Error(`Unsupported Android renderer: ${renderer}`);
  const required = new Set([...graphics, 'SDL-release.aar', 'openal-soft-release.aar', `lwjgl-${lwjgl}-natives-release.aar`]);
  if (turnip) required.add('libvulkan_freedreno.so').add('kopper-zink-release.aar');
  const jna = libraries.find(name => name.startsWith('net.java.dev.jna:jna:'))?.split(':')[2];
  const useJna = jna && catalog.some(f => f.source.includes(`/jna/${jna}/`));
  if (!useJna) required.add('libjnidispatch.so');
  const files = catalog.filter(({source}) => {
    if (source.startsWith('libs/') || source.startsWith('src/main/jniLibs/')) return required.has(basename(source));
    return source.includes(`/runtimes/jre-${java}/`) || source.includes(`/app_runtime/lwjgl/${lwjgl}/`)
      || source.includes(`/components/caciocavallo${java === 8 ? '' : '17'}/`) || (useJna && source.includes(`/jna/${jna}/`));
  });
  if (files.filter(f => f.source.endsWith('.tar.xz')).length !== 2 || [...required].some(name => !files.some(f => basename(f.source) === name))) {
    throw new Error('Incomplete Android dependency manifest');
  }
  // DT_NEEDED драйвера Freedreno; из общего AAR нужен только libcutils.
  return files.map(file => {
    if (renderer === 'opengles3_desktopgl_zink_kopper' || !file.source.endsWith('/kopper-zink-release.aar')) return file;
    const outputs = file.outputs.filter(o => o.entry.endsWith('/libcutils.so'));
    if (!outputs.length) throw new Error('Missing Freedreno dependency: libcutils.so');
    return {...file, outputs};
  });
}

type Artifact = typeof catalog[number];
const origin = `https://raw.githubusercontent.com/ZalithLauncher/ZalithLauncher2/${revision}/ZalithLauncher/`;
const destName = (name: string) => name.replace(/^(src\/main\/)?assets\//, '')
  .replace(/^runtimes\/jre-/, 'archives/jre-').replace(/^(src\/main\/jniLibs|jni)\/arm64-v8a\//, 'native/');

async function digest(file: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function valid(file: string, expected: Pick<Artifact, 'sha256' | 'size'>) {
  const stat = await fs.lstat(file).catch(() => null);
  return stat?.isFile() && stat.size === expected.size && await digest(file) === expected.sha256;
}

export async function prepareArtifacts(root: string, files: Artifact[], downloader: Pick<Downloader, 'download'>, progress?: DownloadProgressCallback) {
  for (const item of files) {
    const dest = join(root, destName(item.source));
    const report = (downloaded: number) => progress?.({type:'libraries', file:dest, fileName:basename(dest),
      downloaded, total:item.size, percent:Math.round(100 * downloaded / item.size)});
    const outputs = item.outputs.map(entry => ({...entry, dest:join(root, destName(entry.entry))}));
    const ready = outputs.length ? (await Promise.all(outputs.map(o => valid(o.dest, o)))).every(Boolean) : await valid(dest, item);
    if (!ready) {
      await fs.mkdir(dirname(dest), {recursive:true});
      const tmp = `${dest}.${randomUUID()}.part`;
      try {
        await downloader.download({url:origin + item.source, dest:tmp, size:item.size, onProgress:p=>report(Math.min(item.size - 1, p.downloaded ?? 0))});
        if (!await valid(tmp, item)) throw new Error(`SHA-256 mismatch: ${item.source}`);
        if (!outputs.length) await fs.rename(tmp, dest);
        else {
          const entries = await readArchiveEntries(tmp, outputs.map(o => o.entry), {
            maxEntrySize: Math.max(...outputs.map(o => o.size)),
            maxTotalSize: outputs.reduce((sum, o) => sum + o.size, 0),
          });
          for (const output of outputs) {
            const bytes = entries.get(output.entry);
            if (!bytes || bytes.length !== output.size || createHash('sha256').update(bytes).digest('hex') !== output.sha256) {
              throw new Error(`SHA-256 mismatch: ${output.entry}`);
            }
            await fs.mkdir(dirname(output.dest), {recursive:true});
            const staging = `${output.dest}.${randomUUID()}.part`;
            try {
              await fs.writeFile(staging, bytes, {mode:0o500});
              await fs.rename(staging, output.dest);
            } finally { await fs.rm(staging, {force:true}); }
          }
        }
      } finally { await fs.rm(tmp, {force:true}); }
    }
    report(item.size);
  }
}

// После postPrepare состав JRE меняется, в том числе из-за распаковки pack200.
async function javaDigest(dir: string): Promise<string> {
  const tree = createHash('sha256');
  for (const name of (await fs.readdir(dir)).sort()) {
    const file = join(dir, name);
    const info = await fs.lstat(file);
    const value = info.isSymbolicLink() ? await fs.readlink(file) : info.isDirectory() ? await javaDigest(file) : await digest(file);
    tree.update(JSON.stringify([name, value]));
  }
  return tree.digest('hex');
}

async function checkJava(dir: string, java: number) {
  const release = await fs.readFile(join(dir,'release'),'utf8');
  const major = /^JAVA_VERSION="(?:1\.)?(\d+)(?:\.|\")/m.exec(release)?.[1];
  if (Number(major) !== java || !/^OS_ARCH="aarch64"/m.test(release) ||
      (await fs.readFile(join(dir,'version'),'utf8')).trim() !== revision) throw new Error('Unexpected Android JRE');
  const lib = java === 8 ? 'lib/aarch64' : 'lib';
  const required = ['bin/java',java === 8 ? 'lib/rt.jar' : 'lib/modules',`${lib}/server/libjvm.so`,
    java === 8 ? `${lib}/jli/libjli.so` : 'lib/libjli.so',
    ...['java','awt','awt_xawt','awt_headless','jsound','net','nio','verify','freetype','fontmanager'].map(n=>`${lib}/lib${n}.so`)];
  for (const file of required) {
    const stat = await fs.lstat(join(dir,file));
    if (!stat.isFile() || !stat.size) throw new Error(`Invalid Android Java file: ${file}`);
  }
  return `${revision}:${await javaDigest(dir)}`;
}

export function androidJavaReleaseMajor(release: string): number {
  const major = /^JAVA_VERSION="(?:1\.)?(\d+)(?:\.|")/m.exec(release)?.[1];
  return major ? Number(major) : NaN;
}

export function androidJavaReleaseArch(release: string): string {
  return /^OS_ARCH="([^"]+)"/m.exec(release)?.[1] ?? '';
}

async function javaFile(dir: string, file: string): Promise<boolean> {
  const stat = await fs.lstat(join(dir, file)).catch(() => null);
  return !!stat?.isFile() && stat.size > 0;
}

/**
 * Проверяет импортированную JRE/JDK без квитанции: `release`, `bin/java`,
 * `libjvm.so` и `libjli.so` в одной из поддерживаемых раскладок (JRE 8/17+
 * и JDK с подкаталогом `jre`). Устанавливаемые лаунчером `jre-N` идут через
 * квитанцию `.sha256` и сюда не попадают.
 */
export async function androidCustomJavaReady(runtime: Pick<AndroidJavaRuntime, 'home' | 'major'>): Promise<boolean> {
  try {
    if (![8, 17, 21, 25].includes(runtime.major)) return false;
    const release = await fs.readFile(join(runtime.home, 'release'), 'utf8');
    if (androidJavaReleaseMajor(release) !== runtime.major) return false;
    if (!/^OS_ARCH="(?:aarch64|arm64)"/m.test(release)) return false;
    if (!await javaFile(runtime.home, 'bin/java')) return false;
    const libDirs = ['lib', 'lib/aarch64', 'jre/lib', 'jre/lib/aarch64'];
    const has = async (names: string[]) => (await Promise.all(names.map(name => javaFile(runtime.home, name).catch(() => false)))).some(Boolean);
    const jvm = libDirs.flatMap(dir => [`${dir}/server/libjvm.so`, `${dir}/client/libjvm.so`]);
    if (!await has(jvm)) return false;
    const jli = ['lib/libjli.so', 'lib/aarch64/libjli.so', 'lib/jli/libjli.so', 'lib/aarch64/jli/libjli.so',
      'jre/lib/libjli.so', 'jre/lib/aarch64/libjli.so', 'jre/lib/jli/libjli.so', 'jre/lib/aarch64/jli/libjli.so'];
    return await has(jli);
  } catch {
    return false;
  }
}

/** Проверяет, что выбран именно отдельный каталог пользовательской Java. */
export async function androidCustomJavaTargetReady(target: AndroidTarget): Promise<boolean> {
  const runtime = target.javaRuntime;
  if (!runtime || !/^custom-[a-zA-Z0-9_-]{1,80}$/.test(runtime.name)) return false;
  const parent = resolve(target.root, 'runtimes');
  const expected = join(parent, runtime.name);
  if (resolve(runtime.home) !== expected) return false;
  try {
    const stat = await fs.lstat(expected);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return false;
    if (await fs.realpath(expected) !== join(await fs.realpath(parent), runtime.name)) return false;
    return await androidCustomJavaReady(runtime);
  } catch {
    return false;
  }
}

async function matchesReceipt(dir: string, java: number, receipt: string) {
  if (!receipt.startsWith(revision + ':')) return false;
  return await checkJava(dir,java).catch(() => null) === receipt;
}

const transactions = new Map<string, Promise<boolean>>();

// Один владелец замены на каталог. Проверка плана ждёт активную установку.
async function javaTransaction(target: AndroidTarget, java: number, install: boolean) {
  const dir = join(target.root,'runtimes',`jre-${java}`);
  const pending = transactions.get(dir);
  const operation = (async () => {
    if (pending) await pending.catch(() => false);
    const previous = `${dir}.previous`;
    const receipt = `${dir}.sha256`;
    const installed = await fs.readFile(receipt,'utf8').catch(() => '');
    const exists = (path: string) => fs.lstat(path).then(() => true, e => {
      if (e.code !== 'ENOENT') throw e;
      return false;
    });
    const ready = await matchesReceipt(dir,java,installed);
    // Квитанция заменяется последней. При сбое между rename возвращаем прежнее дерево.
    if (await exists(previous)) {
      if (ready) await fs.rm(previous,{recursive:true});
      else {
        if (await exists(dir)) await fs.rm(dir,{recursive:true});
        await fs.rename(previous,dir);
        if (await matchesReceipt(dir,java,installed)) return true;
      }
    }
    if (ready || !install) return ready;
    await fs.mkdir(dirname(dir),{recursive:true});
    const stage = `${dir}.stage-${randomUUID()}`;
    const tmp = `${stage}.sha256`;
    try {
      await target.unpackJava(java,revision,basename(stage));
      const verified = await checkJava(stage,java);
      await fs.writeFile(tmp,verified,{flag:'wx'});
      const replace = await exists(dir);
      if (replace) await fs.rename(dir,previous);
      try {
        await fs.rename(stage,dir);
        if (await checkJava(dir,java) !== verified) throw new Error('Android JRE changed during installation');
        await fs.rename(tmp,receipt);
      } catch (error) {
        if (await exists(dir)) await fs.rename(dir,stage);
        if (replace) await fs.rename(previous,dir);
        throw error;
      }
      if (replace) await fs.rm(previous,{recursive:true,force:true});
      return true;
    } finally {
      await fs.rm(stage,{recursive:true,force:true});
      await fs.rm(tmp,{force:true});
    }
  })();
  transactions.set(dir,operation);
  try { return await operation; }
  finally { if (transactions.get(dir) === operation) transactions.delete(dir); }
}

export function androidJavaReady(target: AndroidTarget, java: number) {
  return javaTransaction(target,java,false);
}

export async function prepareAndroidJava(target: AndroidTarget, java: number) {
  await javaTransaction(target,java,true);
}

export function androidJavaArtifacts(java: number) {
  const files = catalog.filter(({source}) => source.includes(`/runtimes/jre-${java}/`));
  if (files.filter(f => f.source.endsWith('.tar.xz')).length !== 2) throw new Error('Incomplete Android Java manifest');
  return files;
}

/** Серверу нужна только JRE: без рендереров, LWJGL, SDL и JNA. */
export async function prepareAndroidServerJava(
  target: AndroidTarget,
  java: number,
  downloader: Pick<Downloader, 'download'>,
  progress?: DownloadProgressCallback,
) {
  const files = androidJavaArtifacts(java);
  await prepareArtifacts(target.root, files, downloader, progress);
  await prepareAndroidJava(target, java);
}
