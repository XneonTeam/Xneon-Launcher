import { ComponentData, VersionJson, VersionJsonArguments, VersionJsonLibrary } from "../types/index.js";
import { checkRules, getOSInfo, type RuleCheck } from "../utils/index.js";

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
 */
export const PROFILE_REVISION = 8;

function parseGradleSpecifier(name: string): GradleParts | null {
  const normalized = name.replace(/@[^:]+$/, "");
  const parts = normalized.split(":");
  if (parts.length < 3) return null;
  return {
    groupId: parts[0],
    artifactId: parts[1],
    version: parts[2],
    classifier: parts[3],
  };
}

function matchName(a: GradleParts, b: GradleParts): boolean {
  return a.groupId === b.groupId && a.artifactId === b.artifactId && (a.classifier ?? "") === (b.classifier ?? "");
}

export class ProfileBuilder {
  private minecraftVersion = "";
  private mainClass = "";
  private minecraftArguments?: string;
  private libraries: VersionJsonLibrary[] = [];
  private mavenFiles: VersionJsonLibrary[] = [];
  private agents: VersionJsonLibrary[] = [];
  private jarMods: VersionJsonLibrary[] = [];
  private mods: VersionJsonLibrary[] = [];
  private traits: string[] = [];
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
    if (component.uid === "net.minecraft") this.minecraftVersion = component.version;
    if (component.mainClass) this.mainClass = component.mainClass;
    if (component.minecraftArguments !== undefined) {
      this.minecraftArguments = component.minecraftArguments;
      // Строка компонента заменяет игровые аргументы предыдущих компонентов,
      // в том числе modern arguments.game ванильного клиента.
      this.gameArgs = [];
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

    // Tweakers (+tweakers)
    if (component.tweakers) {
      for (const tweaker of component.tweakers) {
        this.gameArgs.push("--tweakClass", tweaker);
      }
    }

    if (component.jarMods) {
      this.jarMods.push(...component.jarMods);
    }

    if (component.mods) {
      this.mods.push(...component.mods);
    }

    if (component.traits) {
      this.traits.push(...component.traits);
    }

    if (component.compatibleJavaMajors) {
      this.compatibleJavaMajors.push(...component.compatibleJavaMajors);
    }

    const allLibs = [...(component.libraries ?? []), ...(component.plusLibraries ?? [])];
    for (const lib of allLibs) {
      this.applyLibrary(lib);
    }

    if (component.mavenFiles) {
      this.mavenFiles.push(...component.mavenFiles);
    }

    if (component.agents) {
      this.agents.push(...component.agents);
    }
  }

  private applyLibrary(lib: VersionJsonLibrary): void {
    const parsed = parseGradleSpecifier(lib.name);
    if (!parsed) {
      this.libraries.push(lib);
      return;
    }

    const existingIndex = this.libraries.findIndex((existing) => {
      const existingParsed = parseGradleSpecifier(existing.name);
      if (!existingParsed) return false;
      return matchName(parsed, existingParsed) && Boolean(lib.natives) === Boolean(existing.natives);
    });

    if (existingIndex < 0) {
      this.libraries.push(lib);
      return;
    }

    const existing = this.libraries[existingIndex];
    const newApplies = this.appliesToThisOS(lib);
    const existingApplies = this.appliesToThisOS(existing);

    // Библиотека с чужими правилами ОС не должна вытеснять рабочую: у jna ванильная
    // 5.10.0 (allow + disallow osx) заменялась на 5.13.0 (только macOS), и на Windows
    // в classpath не оставалось JNA — моды вроде Crash Assistant падали с
    // NoClassDefFoundError: com/sun/jna/Platform.
    if (newApplies && !existingApplies) {
      this.libraries[existingIndex] = lib;
      return;
    }
    if (!newApplies && existingApplies) {
      return;
    }
    // Компонент загрузчика вправе закрепить более старую совместимую версию.
    this.libraries[existingIndex] = lib;
  }

  /** Подходит ли библиотека текущей ОС по правилам rules. */
  private appliesToThisOS(lib: VersionJsonLibrary): boolean {
    if (!lib.rules || lib.rules.length === 0) return true;
    return checkRules(lib.rules as RuleCheck[], getOSInfo());
  }

  build(): VersionJson {
    const arguments_: VersionJsonArguments = {};
    if (this.gameArgs.length > 0) arguments_.game = this.gameArgs;
    if (this.jvmArgs.length > 0) arguments_.jvm = this.jvmArgs;

    const versionJson: VersionJson = {
      id: this.minecraftVersion,
      mainClass: this.mainClass || "net.minecraft.client.main.Main",
      type: this.versionType || "modified",
      libraries: this.libraries,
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
