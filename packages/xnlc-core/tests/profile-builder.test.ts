import { expect, test } from "bun:test";
import { ProfileBuilder, PROFILE_REVISION } from "../src/launch/profile-builder";
import { compareVersions } from "../src/utils/version-compare";
import { getNativesClassifier, getOSInfo } from "../src/utils/primitives";
import type { VersionJsonLibrary } from "../src/types/index";

test("compareVersions повторяет порядок Gradle/Maven версий", () => {
  expect(compareVersions("5.10.0", "5.13.0")).toBeLessThan(0);
  expect(compareVersions("1.12.2", "1.12.2-SNAPSHOT")).toBeGreaterThan(0);
  expect(compareVersions("1.12.2-SNAPSHOT", "1.12-SNAPSHOT")).toBeGreaterThan(0);
  expect(compareVersions("1.7.10_04", "1.7.10_03")).toBeGreaterThan(0);
  expect(compareVersions("5.0.3", "5.2")).toBeLessThan(0);
  expect(compareVersions("1.0+build1", "1.0+build2")).toBe(0);
});

test("библиотека заменяется только более новой версией с тем же именем", () => {
  const builder = new ProfileBuilder();
  builder.applyComponent({
    uid: "test",
    version: "1",
    libraries: [
      { name: "org.ow2.asm:asm-all:5.2" },
      { name: "org.ow2.asm:asm-all:5.0.3" },
      { name: "com.mumfrey:liteloader:1.12.2-SNAPSHOT" },
      { name: "com.mumfrey:liteloader:1.12.2" },
    ],
  });
  const libs = builder.build().libraries;
  expect(libs.map((lib) => lib.name)).toEqual([
    "org.ow2.asm:asm-all:5.2",
    "com.mumfrey:liteloader:1.12.2",
  ]);
});

test("неактивные по правилам ОС и без подходящего native классификатора библиотеки пропускаются", () => {
  const osInfo = getOSInfo();
  const otherOs = osInfo.os === "windows" ? "linux" : "windows";
  const builder = new ProfileBuilder();
  builder.applyComponent({
    uid: "test",
    version: "1",
    libraries: [
      { name: "old:lib:1.0" },
      {
        name: "old:lib:2.0",
        rules: [{ action: "allow", os: { name: otherOs } }],
      },
      {
        name: "new:lib:2.0",
        rules: [{ action: "allow", os: { name: osInfo.os } }],
      },
      {
        name: "native:active:1.0",
        natives: { [getNativesClassifier(osInfo)]: "natives-current" },
      },
      {
        name: "native:inactive:1.0",
        natives: { "unsupported-os": "natives-unsupported" },
      },
      {
        name: "native:with-artifact:1.0",
        natives: { "unsupported-os": "natives-unsupported" },
        downloads: {
          artifact: {
            path: "native/with-artifact/1.0/with-artifact-1.0.jar",
            url: "https://example.invalid/with-artifact-1.0.jar",
          },
        },
      },
    ],
  });
  const libs = builder.build().libraries;
  expect(libs.map((lib) => lib.name)).toEqual([
    "old:lib:1.0",
    "new:lib:2.0",
    "native:active:1.0",
    "native:with-artifact:1.0",
  ]);
});

test("tweakers дедуплицируются, переопределённый переносится в конец и попадает в аргументы", () => {
  const builder = new ProfileBuilder();
  builder.applyComponent({ uid: "net.minecraft", version: "1.12.2", minecraftArguments: "--username ${auth_player_name}" });
  builder.applyComponent({ uid: "first", version: "1", tweakers: ["a.Tweaker", "b.Tweaker"] });
  builder.applyComponent({
    uid: "second",
    version: "1",
    tweakers: ["a.Tweaker", "c.Tweaker"],
    libraries: [{ name: "com.mumfrey:liteloader:1.12.2-SNAPSHOT" }],
  });
  const profile = builder.build();
  expect(profile.minecraftArguments).toBe("--username ${auth_player_name}");
  expect(profile.arguments?.game).toEqual([
    "--tweakClass", "b.Tweaker",
    "--tweakClass", "a.Tweaker",
    "--tweakClass", "c.Tweaker",
  ]);
  expect(profile.xnlcProfileRevision).toBe(PROFILE_REVISION);
});

test("mavenFiles и agents отбираются по активности и не дублируют native", () => {
  const libs: VersionJsonLibrary[] = [
    { name: "file:active:1.0" },
    { name: "file:inactive:1.0", rules: [{ action: "disallow" }] },
    { name: "file:native:1.0", natives: { windows: "natives-windows" } },
  ];
  const builder = new ProfileBuilder();
  builder.applyComponent({
    uid: "test",
    version: "1",
    mavenFiles: libs,
    agents: libs,
  });
  const profile = builder.build();
  expect(profile.mavenFiles?.map((lib) => lib.name)).toEqual(["file:active:1.0"]);
  expect(profile.agents?.map((lib) => lib.name)).toEqual(["file:active:1.0"]);
});
