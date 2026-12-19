import {test, expect} from 'bun:test';
import {mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {packArchiveSync} from '@xnlc/archives';
import {OptifineHandler} from '../src/loaders/optifine-handler';

for (const mode of ['legacy','failed','patched']) test(`Android OptiFine: ${mode}`, async () => {
  const root = mkdtempSync('xn-opt-');
  try {
    const filename = 'OptiFine_1.12.2_HD_U_G5.jar';
    const installer = join(root,'installers','optifine',filename);
    mkdirSync(join(root,'installers','optifine'),{recursive:true});
    const data = Buffer.from('fixture');
    const jar = packArchiveSync({'optifine/OptiFineTweaker.class':data});
    writeFileSync(installer,packArchiveSync({'optifine/OptiFineTweaker.class':data,'launchwrapper-2.0.jar':jar,
      ...(mode==='legacy'?{}:{'optifine/Patcher.class':data})}));
    mkdirSync(join(root,'versions','1.12.2'),{recursive:true});
    writeFileSync(join(root,'versions','1.12.2','1.12.2.jar'),jar);
    let calls=0;
    const handler = new OptifineHandler({} as never,{fetchVersionJson:async()=>({id:'1.12.2',libraries:[],minecraftArguments:'--version test',downloads:{client:{url:'fixture'}}})} as never, root,
      {root,renderer:'opengles2',unpackJava:async()=>{},runInstaller:async (plan) => {
        calls++;
        expect(plan.mainClass).toBe('optifine.Patcher');
        expect(plan.classpath).toEqual([installer]);
        if (mode==='failed') throw new Error('fixture failure');
        writeFileSync(plan.gameArgs[2],jar);
      }});
    handler.getOptifineVersions=async()=>[];
    const result=handler.install('1.12.2',filename);
    if (mode==='failed') {
      await expect(result).rejects.toThrow('fixture failure');
      expect(existsSync(join(root,'versions','1.12.2-OptiFine_HD_U_G5','1.12.2-OptiFine_HD_U_G5.json'))).toBe(false);
    } else {
      const {versionJson}=await result;
      expect(versionJson?.libraries.some(l=>l.name==='optifine:launchwrapper:2.0')).toBe(true);
      expect(versionJson?.minecraftArguments).toContain('--tweakClass optifine.OptiFineTweaker');
    }
    expect(calls).toBe(mode==='legacy'?0:1);
  } finally {rmSync(root,{recursive:true,force:true})}
});
