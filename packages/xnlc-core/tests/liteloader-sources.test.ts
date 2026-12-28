import { expect, test } from "bun:test";
import { liteLoaderJarUrl, liteLoaderSource, resolveLiteLoaderLibrary } from "../src/utils/liteloader";
import { shouldRepairLiteLoaderProfile as shouldRepairProfile } from "../src/utils/version-json";
import type { VersionJson, VersionJsonLibrary } from "../src/types/index";

test("LiteLoader SNAPSHOT берётся из Jenkins как release-JAR с Mixin", () => {
  expect(liteLoaderJarUrl("1.12.2-SNAPSHOT"))
    .toBe("https://jenkins.liteloader.com/job/LiteLoader%201.12.2/lastSuccessfulBuild/artifact/build/libs/liteloader-1.12.2-SNAPSHOT-release.jar");
});

test("релизные LiteLoader 1.9.4 и 1.10.2 берутся из установщиков с Mixin", () => {
  for (const version of ["1.9.4", "1.10.2"]) {
    expect(liteLoaderSource(version)).toEqual({
      url: `https://web.archive.org/web/${version === "1.10.2" ? "20170421152131" : "20170428091419"}id_/http://dl.liteloader.com:80/redist/${version}/liteloader-installer-${version}-00.jar`,
      archiveEntry: `liteloader-${version}-release.jar`,
    });
    const resolved = resolveLiteLoaderLibrary({
      name: `com.mumfrey:liteloader:${version}`,
      url: "http://dl.liteloader.com/versions/",
    });
    expect(resolved.downloads?.artifact?.path)
      .toBe(`com/mumfrey/liteloader/${version}/liteloader-${version}-release.jar`);
    expect(shouldRepairProfile({ libraries: [resolved] } as VersionJson)).toBe(false);
  }
});

test("профиль 1.10.2 со старым JAR из repo.liteloader.com требует пересборки", () => {
  const profile = {
    libraries: [{
      name: "com.mumfrey:liteloader:1.10.2",
      url: "http://dl.liteloader.com/versions/",
      downloads: {
        artifact: {
          url: "https://repo.liteloader.com/com/mumfrey/liteloader/1.10.2/liteloader-1.10.2.jar",
          path: "com/mumfrey/liteloader/1.10.2/liteloader-1.10.2.jar",
        },
      },
    }],
  } as VersionJson;
  expect(shouldRepairProfile(profile)).toBe(true);
});

test("старые релизы берутся из веб-архива напрямую или из установщика", () => {
  expect(liteLoaderSource("1.8")).toEqual({
    url: "https://web.archive.org/web/20191127053843id_/http://dl.liteloader.com/versions/com/mumfrey/liteloader/1.8/liteloader-1.8.jar",
  });
  expect(liteLoaderSource("1.7.10_04")?.url).toContain("liteloader-1.7.10_04.jar");
  expect(liteLoaderSource("1.7.2_05")?.url).toContain("/liteloader-1.7.2.jar");
  expect(liteLoaderSource("1.7.2_04")?.url).toContain("liteloader-1.7.2_04.jar");
  expect(liteLoaderSource("1.7.10_03")).toEqual({
    url: "https://web.archive.org/web/20140827185419id_/http://dl.liteloader.com:80/redist/1.7.10/liteloader-installer-1.7.10-03.jar",
    archiveEntry: "liteloader-1.7.10.jar",
  });
  expect(liteLoaderSource("1.7.10_01")?.archiveEntry).toBe("liteloader-1.7.10.jar");
  expect(liteLoaderSource("1.6.4_00")?.archiveEntry).toBe("liteloader-1.6.4.jar");
  expect(liteLoaderSource("1.6.2_01")?.archiveEntry).toBe("liteloader-1.6.2.jar");
  // Для утраченных сборок остаётся запускаемый ближайший доступный JAR.
  expect(liteLoaderSource("1.7.2_02")).toEqual(liteLoaderSource("1.7.2_04"));
  expect(liteLoaderSource("1.6.2_03")).toEqual(liteLoaderSource("1.6.2_04"));
});

test("библиотеки LiteLoader получают рабочие URL и maven-путь", () => {
  const libs: VersionJsonLibrary[] = [
    { name: "net.minecraft:launchwrapper:1.12" },
    { name: "org.ow2.asm:asm-all:5.2", url: "http://repo.liteloader.com/" },
    { name: "com.mumfrey:liteloader:1.12.2-SNAPSHOT", url: "http://dl.liteloader.com/versions/" },
  ];
  const resolved = libs.map(resolveLiteLoaderLibrary);
  expect(resolved[1].url).toBe("https://repo.liteloader.com/");
  expect(resolved[2].url).toBeUndefined();
  expect(resolved[2].downloads?.artifact).toEqual({
    url: liteLoaderJarUrl("1.12.2-SNAPSHOT"),
    path: "com/mumfrey/liteloader/1.12.2-SNAPSHOT/liteloader-1.12.2-SNAPSHOT.jar",
  });

  const profile = { libraries: resolved } as VersionJson;
  expect(shouldRepairProfile(profile)).toBe(false);
});

test("библиотека из установщика помнит имя извлекаемого JAR", () => {
  const resolved = resolveLiteLoaderLibrary({
    name: "com.mumfrey:liteloader:1.7.10_03",
    url: "http://dl.liteloader.com/versions/",
  });
  expect(resolved.xnlcArchiveEntry).toBe("liteloader-1.7.10.jar");
  expect(resolved.downloads?.artifact?.url).toContain("liteloader-installer-1.7.10-03.jar");
  const profile = { libraries: [resolved] } as VersionJson;
  expect(shouldRepairProfile(profile)).toBe(false);
});

test("старый профиль LiteLoader с dl.liteloader.com требует пересборки", () => {
  const profile = {
    libraries: [
      { name: "com.mumfrey:liteloader:1.12.2-SNAPSHOT", url: "http://dl.liteloader.com/versions/" },
    ],
  } as VersionJson;
  expect(shouldRepairProfile(profile)).toBe(true);
});
