import {test, expect, afterEach} from 'bun:test';
import * as fs from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {tmpdir} from 'node:os';
import {prepareAndroidJava, androidArtifacts, androidCustomJavaTargetReady} from '../src/install/android-artifacts';
import {androidPlan} from '../src/launch/android-runtime';
import {XnlcVersionService} from '../src/meta/version-service';

const roots: string[] = [];
test('Пользовательская Java должна находиться в собственном каталоге runtimes', async () => {
  const root = await fs.mkdtemp(join(tmpdir(), 'xn-custom-java-'));
  roots.push(root);
  const home = join(root, 'runtimes', 'custom-test');
  for (const file of ['bin/java', 'lib/server/libjvm.so', 'lib/libjli.so']) {
    await fs.mkdir(dirname(join(home, file)), {recursive:true});
    await fs.writeFile(join(home, file), 'test');
  }
  await fs.writeFile(join(home, 'release'), 'JAVA_VERSION="21.0.2"\nOS_ARCH="aarch64"\n');
  const target = {root, renderer:'opengles2', unpackJava: async () => {}, javaRuntime:{name:'custom-test', home, major:21}};
  expect(await androidCustomJavaTargetReady(target)).toBe(true);
  expect(await androidCustomJavaTargetReady({...target, javaRuntime:{...target.javaRuntime, major:17}})).toBe(false);
  expect(await androidCustomJavaTargetReady({...target, javaRuntime:{...target.javaRuntime, name:'../custom-test'}})).toBe(false);
  expect(await androidCustomJavaTargetReady({...target, javaRuntime:{...target.javaRuntime, home:root}})).toBe(false);
  const counts={countAssets:()=>0,countTotalSize:()=>0,countTotalFiles:()=>0};
  const service=new XnlcVersionService({} as any,{} as any,{} as any,counts as any,counts as any,'.',{} as any,'.',target);
  const plan=await service.buildPreparationPlan({id:'test',javaVersion:{majorVersion:17},libraries:[]} as any);
  expect(plan.android?.javaHome).toBe(home);
  expect(plan.android?.files.some(file => file.source.includes('/runtimes/jre-'))).toBe(false);
  expect(androidPlan('/game',17,['-cp','/client.jar'],'Main',[],[],root,[],21,home).paths.javaHome).toBe(home);
  await expect(service.buildPreparationPlan({id:'test',javaVersion:{majorVersion:25},libraries:[]} as any)).rejects.toThrow('too old');
});
afterEach(async () => { for (const root of roots.splice(0)) await fs.rm(root,{recursive:true,force:true}); });
async function fixture() {
  const root = await fs.mkdtemp(join(tmpdir(),'xn-java-'));
  roots.push(root);
  const home = join(root,'runtimes','jre-17');
  const target = {root,renderer:'opengles2',unpackJava: async (_major:number, revision:string, stage:string) => {
    const dest = join(root,'runtimes',stage);
    for (const file of ['bin/java','lib/modules','lib/server/libjvm.so', ...['jli','java','awt','awt_xawt','awt_headless','jsound','net','nio','verify','freetype','fontmanager'].map(n=>`lib/lib${n}.so`)]) {
      await fs.mkdir(dirname(join(dest,file)),{recursive:true});
      await fs.writeFile(join(dest,file),'original');
    }
    await fs.writeFile(join(dest,'release'),'JAVA_VERSION="17.0.21.1"\nOS_ARCH="aarch64"\n');
    await fs.writeFile(join(dest,'version'),revision);
  }};
  return {root,home,target};
}

test('Готовая JRE без архивов исключена из плана и запускается без установщика',async()=>{
  const {target,home,root}=await fixture();
  await prepareAndroidJava(target,17);
  target.unpackJava=async()=>{throw Error('unexpected install')};
  const counts={countAssets:()=>0,countTotalSize:()=>0,countTotalFiles:()=>0};
  const service=new XnlcVersionService({} as any,{} as any,{} as any,counts as any,counts as any,'.',{} as any,'.',target);
  const plan=await service.buildPreparationPlan({id:'test',javaVersion:{majorVersion:17},libraries:[]} as any);
  expect(plan.android!.files.some(f=>f.source.endsWith('.xz'))).toBe(false);
  await prepareAndroidJava(target,17);
  const launch=androidPlan('/game',17,['-cp','/client.jar'],'Main',[],[],root);
  expect(launch.paths).toMatchObject({javaHome:home,nativeDir:join(root,'native'),cacio:join(root,'components/caciocavallo17'),lwjglNatives:join(root,'app_runtime/lwjgl/3.3.3/natives/arm64-v8a')});
  expect(launch.paths.lwjglJars.some(x=>x.endsWith('lwjgl.jar'))).toBe(true);
});

test('Повреждённая JRE переустанавливается, прерванная замена восстанавливается',async()=>{
  const {target,home}=await fixture();
  await prepareAndroidJava(target,17);
  await fs.writeFile(join(home,'lib/modules'),'tampered');
  await prepareAndroidJava(target,17);
  expect(await fs.readFile(join(home,'lib/modules'),'utf8')).toBe('original');
  await fs.rename(home,home+'.previous');
  target.unpackJava=async()=>{throw Error('unexpected install')};
  await prepareAndroidJava(target,17);
  expect(await fs.readFile(join(home,'lib/modules'),'utf8')).toBe('original');
});

for(const reason of ['tar','Pack200','incomplete','wrong version']) test(`Сбой ${reason} сохраняет старую JRE`,async()=>{
  const {target,home}=await fixture();
  await prepareAndroidJava(target,17);
  await fs.writeFile(join(home,'marker'),'old');
  const unpack=target.unpackJava;
  target.unpackJava=async(...args)=>{
    if(reason==='tar'||reason==='Pack200') throw Error(reason);
    await unpack(...args);
    const stage=join(dirname(home),args[2]);
    if(reason==='incomplete') await fs.unlink(join(stage,'lib/server/libjvm.so'));
    else await fs.writeFile(join(stage,'release'),'JAVA_VERSION="21"\nOS_ARCH="aarch64"');
  };
  await expect(prepareAndroidJava(target,17)).rejects.toThrow();
  expect(await fs.readFile(join(home,'marker'),'utf8')).toBe('old');
});

test('Freedreno получает libcutils, SDL2 и SDL3 из общего плана',()=>{
  const outputs=androidArtifacts(17,'3.3.3','gallium_freedreno',[]).flatMap(f=>f.outputs.map(o=>o.entry));
  for(const lib of ['libcutils','libSDL2','libSDL3']) expect(outputs).toContain(`jni/arm64-v8a/${lib}.so`);
  expect(outputs).not.toContain('jni/arm64-v8a/libzink_dri.so');
});
