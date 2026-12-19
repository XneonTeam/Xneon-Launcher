import { test, expect } from 'bun:test';
import { androidPlan, androidVersion } from '../src/launch/android-runtime';
import { androidArtifacts, prepareArtifacts } from '../src/install/android-artifacts';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { XnlcVersionService } from '../src/meta/version-service';

test('Android согласует старые JNA и platform с доступным ARM64 dispatch', () => {
  const original = {libraries:['net.java.dev.jna:jna:4.4.0','net.java.dev.jna:platform:3.4.0'].map(name => ({name}))} as any;
  const resolved = androidVersion(original, true);
  const names = resolved.libraries.map(lib => lib.name);
  expect(names).toEqual(['net.java.dev.jna:jna:5.13.0','net.java.dev.jna:jna-platform:5.13.0']);
  expect(androidArtifacts(8, '3.3.3', 'opengles2', names).some(f=>f.source.includes('/jna/5.13.0/'))).toBe(true);
  expect(androidVersion(resolved,true)).toEqual(resolved);
  expect(androidVersion(original)).toEqual(original);
})

test('Общий план учитывает зависимости Android вместо desktop LWJGL', async () => {
  const version = {id:'test', javaVersion:{majorVersion:16}, libraries:[{name:'org.lwjgl:lwjgl:3.4.1'}]};
  const counts = {countAssets:()=>0, countTotalSize:()=>0, countTotalFiles:(v:any)=>v.libraries.length};
  const service = new XnlcVersionService({} as any, {} as any, {} as any, counts as any, counts as any, '.', {} as any, '.',
    {root:'.',renderer:'opengles2',unpackJava:async()=>{}});
  const plan = await service.buildPreparationPlan(version as any);
  const files = androidArtifacts(17,'3.4.1','opengles2',[]);
  expect(plan.totalBytes).toBe(files.reduce((n,f)=>n+f.size,0));
  expect(plan.totalFiles).toBe(files.length + 1);
  expect(files.flatMap(f => f.outputs.map(o => o.entry))).toContain('jni/arm64-v8a/libSDL2.so');
});

test('Core выбирает только нужные Java, LWJGL, Cacio и рендерер', () => {
  const files = androidArtifacts(21, '3.4.1', 'opengles3_mobileglues', []).map(f => f.source);
  for (const key of ['jre-21/universal.tar.xz', 'jre-21/bin-arm64.tar.xz', 'caciocavallo17/', 'lwjgl-3.4.1-natives', 'MobileGlues-release']) {
    expect(files.some(f => f.includes(key))).toBe(true);
  }
  expect(files.some(f => /jre-8|3\.3\.3|libgl4es_114|kopper-zink/.test(f))).toBe(false);
  expect(() => androidArtifacts(21, '3.4.1', '../bad', [])).toThrow();
});

test('Проверка SHA-256, повтор без сети, восстановление повреждённого файла и прогресс', async () => {
  const root = mkdtempSync(join(tmpdir(), 'xnlc-artifact-'));
  try {
    const data = Buffer.from('test');
    const item = {source:'src/main/assets/a.jar', size:4, sha256:createHash('sha256').update(data).digest('hex'), outputs:[]};
    let count = 0;
    const events: number[] = [];
    const run = () => prepareArtifacts(root, [item], {download:async ({dest})=>{count++;writeFileSync(dest,data)}}, p=>events.push(p.downloaded!));
    await run(); await run();
    expect(count).toBe(1);
    writeFileSync(join(root,'a.jar'),'bad!');
    await run();
    expect(count).toBe(2);
    expect(events.at(-1)).toBe(4);
    expect(readFileSync(join(root,'a.jar'),'utf8')).toBe('test');
    await expect(prepareArtifacts(root,[{...item,sha256:'0'.repeat(64)}],{download:async ({dest})=>{writeFileSync(dest,data)}})).rejects.toThrow('SHA-256');
  } finally { rmSync(root,{recursive:true,force:true}); }
});

test('Android сохраняет Java-библиотеки и не скачивает desktop natives', () => {
  const libraries = [{name:'org.lwjgl:lwjgl:3.4.1', natives:{linux:'natives-linux'}, downloads:{artifact:{path:'a.jar'}}}, {name:'org.lwjgl:lwjgl:3.4.1:natives-linux'}];
  const result = androidVersion({libraries} as any);
  expect(result.libraries).toEqual([{name:libraries[0].name, downloads:libraries[0].downloads}]);
  expect(libraries[0].natives).toBeDefined();
});

test('Android разделяет аргументы без shell и сохраняет пробелы', () => {
  const plan = androidPlan('/game', 21, ['-Xmx2G','-Djava.library.path=/tmp','-cp','/a b.jar:/c.jar','-Dfoo=1'], 'game.Main', ['--username','a b'], ['org.lwjgl:lwjgl:3.4.1'], '/runtime');
  expect(plan).toMatchObject({heap:2048, java:21, lwjgl:'3.4.1', jvmArgs:['-Dfoo=1'], classpath:['/a b.jar','/c.jar'], gameArgs:['--username','a b']});
  expect(() => androidPlan('/game', 21, ['-cp','a::b'], 'game.Main', [], [], '/runtime')).toThrow();
});
