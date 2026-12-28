import { ComponentData, VersionJson, VersionJsonArguments, VersionJsonLibrary } from "../types/index.js";
import {
  checkRules,
  compareVersions,
  getNativesClassifier,
  getOSInfo,
  type RuleCheck,
} from "../utils/index.js";

interface GradleParts {
  groupId: string;
  artifactId: string;
  version: string;
  classifier?: string;
}

/**
 * Ревизия формата профилей, которые собирает ProfileBuilder. Профили без этого
 * поля (собранные прошлыми версиями лаунчера) и профили со старой ревизией
 * пересобираются: иначе в кэше остаётся сломанный набор библиотек — как было с
 * JNA для Forge на Windows. Поднимать значение нужно только при изменении
 * логики сборки профиля.
 *
 * 8 — профиль помнит sha1 базовой метадаты Minecraft (`xnlcBaseMetaSha1`),
 * поэтому обновление version.json больше не теряется в скопированных
 * библиотеках Forge/NeoForge/OptiFine.
 * 9 — библиотеки выбираются по правилам и классификаторам текущей ОС,
 * заменяются только более новой версией, tweakers собираются отдельным
 * списком с дедупликацией и переносом переопределённых в конец.
 * 10 — native-библиотека с основным Java-jar (например text2speech) не
 * выбрасывается, если для текущей ОС нет подходящего native-классификатора:
 * на Android этот jar всё равно нужен в classpath.
 */
export const PROFILE_REVISION = 10;

const GRADLE_SPECIFIER_RE = /^([^:@]+):([^:@]+):([^:@]+)(?::([^:@]+))?(?:@([^:@]+))?$/;

function parseGradleSpecifier(name: string): GradleParts | null {
  const match = GRADLE_SPECIFIER_RE.exec(name.trim());
  if (!match) return null;
  return {
    groupId: match[1]!,
    artifactId: match[2]!,
    version: match[3]!,
    classifier: match[4],
  };
}

function matchName(a: GradleParts, b: GradleParts): boolean {
  return a.groupId === b.groupId && a.artifactId === b.artifactId && (a.classifier ?? "") === (b.classifier ?? "");
}

function isNativeLibrary(lib: VersionJsonLibrary): boolean {
  return Boolean(lib.natives && Object.keys(lib.natives).length > 0);
}

export class ProfileBuilder {
  private minecraftVersion = "";
  private mainClass = "";
  private minecraftArguments?: string;
  private libraries: VersionJsonLibrary[] = [];
  private nativeLibraries: VersionJsonLibrary[] = [];
  private mavenFiles: VersionJsonLibrary[] = [];
  private agents: VersionJsonLibrary[] = [];
  private jarMods: VersionJsonLibrary[] = [];
  private mods: VersionJsonLibrary[] = [];
  private traits: string[] = [];
  private tweakers: string[] = [];
  private compatibleJavaMajors: number[] = [];
  private versionType = "";
  private downloads?: VersionJson["downloads"];
  private assetIndex?: VersionJson["assetIndex"];
  private assets?: string;
  private javaVersion?: VersionJson["javaVersion"];
  private gameArgs: Array<string | any> = [];
  private jvmArgs: Array<string | any> = [];
  /** sha1 метадаты Minecraft, на которой собран профиль. */
  private baseMetaSha1?: string;

  setMinecraftBase(baseJson: Partial<Pick<VersionJson, "downloads" | "assetIndex" | "assets" | "javaVersion" | "type">> & {
    xnlcSourceSha1?: string;
  }): void {
    if (baseJson.downloads) this.downloads = baseJson.downloads;
    if (baseJson.assetIndex) this.assetIndex = baseJson.assetIndex;
    if (baseJson.assets) this.assets = baseJson.assets;
    if (baseJson.javaVersion) this.javaVersion = baseJson.javaVersion;
    if (baseJson.type) this.versionType = baseJson.type;
    if (baseJson.xnlcSourceSha1) this.baseMetaSha1 = baseJson.xnlcSourceSha1;
  }

  applyComponent(component: ComponentData): void {
    if (component.uid === "net.minecraft" && component.version) this.minecraftVersion = component.version;
    if (component.mainClass) this.mainClass = component.mainClass;
    if (component.minecraftArguments) {
      this.minecraftArguments = component.minecraftArguments;
    }

    // Arguments: collect both game and jvm args (may contain rule objects)
    if (component.arguments?.game) {
      this.gameArgs.push(...component.arguments.game);
    }
    if (component.arguments?.jvm) {
      this.jvmArgs.push(...component.arguments.jvm);
    }

    // +jvmArgs / +gameArgs (always flat strings)
    if (component.jvmArgs) {
      this.jvmArgs.push(...component.jvmArgs);
    }
    if (component.gameArgs) {
      this.gameArgs.push(...component.gameArgs);
    }

    if (component.tweakers) {
      this.applyTweakers(component.tweakers);
    }

    if (component.jarMods) {
      this.jarMods.push(...component.jarMods.map((lib) => this.copyLibrary(lib)));
    }

    if (component.mods) {
      this.applyMods(component.mods);
    }

    if (component.traits) {
      this.applyTraits(component.traits);
    }

    if (component.compatibleJavaMajors) {
      this.compatibleJavaMajors.push(...component.compatibleJavaMajors);
    }

    for (const lib of component.libraries ?? []) {
      this.applyLibrary(lib);
    }
    for (const lib of component.plusLibraries ?? []) {
      this.applyLibrary(lib);
    }

    if (component.mavenFiles) {
      for (const lib of component.mavenFiles) {
        this.applyMavenFile(lib);
      }
    }

    if (component.agents) {
      for (const lib of component.agents) {
        this.applyAgent(lib);
      }
    }
  }

  /** Переопределённый tweaker переезжает в конец, как и в порядке применения компонентов. */
  private applyTweakers(tweakers: string[]): void {
    const remaining = this.tweakers.filter((tweaker) => !tweakers.includes(tweaker));
    remaining.push(...tweakers);
    this.tweakers = remaining;
  }

  private applyTraits(traits: string[]): void {
    for (const trait of traits) {
      if (!this.traits.includes(trait)) this.traits.push(trait);
    }
  }

  private applyMods(mods: VersionJsonLibrary[]): void {
    for (const mod of mods) {
      const copy = this.copyLibrary(mod);
      const index = this.findLibraryByName(this.mods, mod.name);
      if (index < 0) {
        this.mods.push(copy);
        continue;
      }
      const existing = this.mods[index]!;
      if (this.compareLibraryVersions(mod.name, existing.name) > 0) {
        this.mods[index] = copy;
      }
    }
  }

  private applyMavenFile(lib: VersionJsonLibrary): void {
    if (!this.isActive(lib)) return;
    if (isNativeLibrary(lib)) return;
    this.mavenFiles.push(this.copyLibrary(lib));
  }

  private applyAgent(lib: VersionJsonLibrary): void {
    if (!this.isActive(lib)) return;
    if (isNativeLibrary(lib)) return;
    this.agents.push(this.copyLibrary(lib));
  }

  private applyLibrary(lib: VersionJsonLibrary): void {
    if (!this.isActive(lib)) return;
    const target = isNativeLibrary(lib) ? this.nativeLibraries : this.libraries;
    const copy = this.copyLibrary(lib);
    const index = this.findLibraryByName(target, lib.name);
    if (index < 0) {
      target.push(copy);
      return;
    }
    const existing = target[index]!;
    if (this.compareLibraryVersions(lib.name, existing.name) > 0) {
      target[index] = copy;
    }
  }

  private findLibraryByName(list: VersionJsonLibrary[], name: string): number {
    const needle = parseGradleSpecifier(name);
    let found = -1;
    for (let index = 0; index < list.length; index++) {
      const candidate = list[index]!;
      const matches = needle
        ? (() => {
          const parsed = parseGradleSpecifier(candidate.name);
          return parsed !== null && matchName(parsed, needle);
        })()
        : candidate.name === name;
      if (!matches) continue;
      if (found >= 0) return -1;
      found = index;
    }
    return found;
  }

  private compareLibraryVersions(left: string, right: string): number {
    const leftVersion = parseGradleSpecifier(left)?.version ?? left;
    const rightVersion = parseGradleSpecifier(right)?.version ?? right;
    return compareVersions(leftVersion, rightVersion);
  }

  private copyLibrary(lib: VersionJsonLibrary): VersionJsonLibrary {
    return { ...lib };
  }

  /** Активна ли библиотека для текущей ОС: правила и наличие подходящего native-классификатора. */
  private isActive(lib: VersionJsonLibrary): boolean {
    const osInfo = getOSInfo();
    if (lib.rules && lib.rules.length > 0 && !checkRules(lib.rules as RuleCheck[], osInfo)) {
      return false;
    }
    if (isNativeLibrary(lib)) {
      if (this.getCompatibleNative(lib, osInfo) !== null) return true;
      // У части библиотек (text2speech) в одной записи лежат и natives, и
      // основной Java-jar. Без классификатора для этой ОС native-часть не
      // нужна, но сам jar обязан остаться в профиле.
      return Boolean(lib.downloads?.artifact);
    }
    return true;
  }

  private getCompatibleNative(lib: VersionJsonLibrary, osInfo: ReturnType<typeof getOSInfo>): string | null {
    if (!lib.natives) return null;
    const exactKeys = new Set<string>([getNativesClassifier(osInfo)]);
    if (osInfo.os === "osx") {
      exactKeys.add(osInfo.arch === "arm64" ? "osx-arm64" : "osx-x86_64");
    }
    for (const key of exactKeys) {
      if (Object.prototype.hasOwnProperty.call(lib.natives, key)) {
        return lib.natives[key] ?? null;
      }
    }
    if (osInfo.arch === "x64" || osInfo.arch === "x86") {
      if (Object.prototype.hasOwnProperty.call(lib.natives, osInfo.os)) {
        return lib.natives[osInfo.os] ?? null;
      }
    }
    return null;
  }

  build(): VersionJson {
    const arguments_: VersionJsonArguments = {};
    const gameArgs = [...this.gameArgs];
    // В legacy-версиях tweakers идут после аргументов запуска.
    for (const tweaker of this.tweakers) {
      gameArgs.push("--tweakClass", tweaker);
    }
    if (gameArgs.length > 0) arguments_.game = gameArgs;
    if (this.jvmArgs.length > 0) arguments_.jvm = this.jvmArgs;

    const versionJson: VersionJson = {
      id: this.minecraftVersion,
      mainClass: this.mainClass || "net.minecraft.client.main.Main",
      type: this.versionType || "modified",
      libraries: [...this.libraries, ...this.nativeLibraries],
      arguments: (arguments_.game || arguments_.jvm) ? arguments_ : undefined,
      traits: this.traits.length > 0 ? this.traits : undefined,
      jarMods: this.jarMods.length > 0 ? this.jarMods : undefined,
      mods: this.mods.length > 0 ? this.mods : undefined,
      mavenFiles: this.mavenFiles.length > 0 ? this.mavenFiles : undefined,
      agents: this.agents.length > 0 ? this.agents : undefined,
      xnlcProfileRevision: PROFILE_REVISION,
    };

    if (this.minecraftVersion) versionJson.jar = this.minecraftVersion;
    if (this.minecraftArguments) versionJson.minecraftArguments = this.minecraftArguments;
    if (this.downloads) versionJson.downloads = this.downloads;
    if (this.assetIndex) versionJson.assetIndex = this.assetIndex;
    if (this.assets) versionJson.assets = this.assets;
    if (this.javaVersion) versionJson.javaVersion = this.javaVersion;
    if (this.baseMetaSha1) versionJson.xnlcBaseMetaSha1 = this.baseMetaSha1;

    return versionJson;
  }
}
