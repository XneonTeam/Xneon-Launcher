// Рабочие источники библиотек LiteLoader.
//
// Официальный dl.liteloader.com отдаёт HTTP 500, а repo.liteloader.com содержит
// только релизы 1.9.4 и 1.10.2. SNAPSHOT-сборки публикуются в Jenkins LiteLoader,
// причём для classpath нужен `-release.jar`: в нём упакован Mixin, которого нет
// в метаданных. Старые релизы берутся из веб-архива: либо готовым JAR, либо
// установщиком, из которого извлекается встроенный `liteloader-<mc>.jar`.
import type { VersionJsonLibrary } from "../types/index.js";
import { libraryNameToParts, libraryNameToPath } from "./primitives.js";

const LITELOADER_PREFIX = "com.mumfrey:liteloader:";
const LITELOADER_JENKINS = "https://jenkins.liteloader.com/job";

export interface LiteLoaderJarSource {
  /** URL JAR или архива-установщика. */
  url: string;
  /** Имя JAR внутри архива-установщика; отсутствует у прямых JAR. */
  archiveEntry?: string;
}

const wayback = (timestamp: string, url: string): string =>
  `https://web.archive.org/web/${timestamp}id_/${url}`;

const DIRECT_SOURCES: Record<string, string> = {
  "1.8": wayback(
    "20191127053843",
    "http://dl.liteloader.com/versions/com/mumfrey/liteloader/1.8/liteloader-1.8.jar",
  ),
  "1.7.10_04": wayback(
    "20190426095650",
    "http://dl.liteloader.com:80/versions/com/mumfrey/liteloader/1.7.10_04/liteloader-1.7.10_04.jar",
  ),
  "1.7.2_05": wayback(
    "20200123170901",
    "http://dl.liteloader.com/versions/com/mumfrey/liteloader/1.7.2/liteloader-1.7.2.jar",
  ),
  "1.7.2_04": wayback(
    "20190923061755",
    "http://dl.liteloader.com/versions/com/mumfrey/liteloader/1.7.2/liteloader-1.7.2_04.jar",
  ),
  "1.6.4_01": wayback(
    "20230429003140",
    "http://dl.liteloader.com/versions/com/mumfrey/liteloader/1.6.4/liteloader-1.6.4.jar",
  ),
  "1.6.2_04": wayback(
    "20210118195551",
    "http://dl.liteloader.com/versions/com/mumfrey/liteloader/1.6.2/liteloader-1.6.2.jar",
  ),
};

const INSTALLER_SOURCES: Record<string, { url: string; archiveEntry: string }> = {
  // В релизных установщиках LiteLoader 1.9.4/1.10.2 лежит полный release-JAR
  // с Mixin. JAR из Maven-репозитория без Mixin не запускается.
  "1.10.2": {
    url: wayback(
      "20170421152131",
      "http://dl.liteloader.com:80/redist/1.10.2/liteloader-installer-1.10.2-00.jar",
    ),
    archiveEntry: "liteloader-1.10.2-release.jar",
  },
  "1.9.4": {
    url: wayback(
      "20170428091419",
      "http://dl.liteloader.com:80/redist/1.9.4/liteloader-installer-1.9.4-00.jar",
    ),
    archiveEntry: "liteloader-1.9.4-release.jar",
  },
  "1.7.10_03": {
    url: wayback(
      "20140827185419",
      "http://dl.liteloader.com:80/redist/1.7.10/liteloader-installer-1.7.10-03.jar",
    ),
    archiveEntry: "liteloader-1.7.10.jar",
  },
  "1.7.10_02": {
    url: wayback(
      "20140717232518",
      "http://dl.liteloader.com:80/redist/1.7.10/liteloader-installer-1.7.10-02.jar",
    ),
    archiveEntry: "liteloader-1.7.10.jar",
  },
  "1.7.10_01": {
    url: wayback(
      "20191011150128",
      "http://dl.liteloader.com/redist/1.7.10/liteloader-installer-1.7.10-01.exe",
    ),
    archiveEntry: "liteloader-1.7.10.jar",
  },
  "1.7.10_00": {
    url: wayback(
      "20140918021740",
      "http://dl.liteloader.com:80/redist/1.7.10/liteloader-installer-1.7.10-00.jar",
    ),
    archiveEntry: "liteloader-1.7.10.jar",
  },
  "1.6.4_00": {
    url: wayback(
      "20131217100429",
      "http://dl.liteloader.com:80/redist/1.6.4/liteloader-installer-1.6.4-00.jar",
    ),
    archiveEntry: "liteloader-1.6.4.jar",
  },
  "1.6.2_02": {
    url: wayback(
      "20131217090823",
      "http://dl.liteloader.com:80/redist/1.6.2/liteloader-installer-1.6.2-02.jar",
    ),
    archiveEntry: "liteloader-1.6.2.jar",
  },
  "1.6.2_01": {
    url: wayback(
      "20130721143149",
      "http://dl.liteloader.com:80/redist/1.6.2/liteloader-installer-1.6.2-01.jar",
    ),
    archiveEntry: "liteloader-1.6.2.jar",
  },
};

// Точные JAR-файлы этих сборок не сохранились в публичных архивах и не
// опубликованы в Maven-репозиториях. Чтобы версия оставалась запускаемой,
// берётся ближайший доступный JAR той же линии Minecraft.
const FALLBACK_SOURCES: Record<string, string> = {
  "1.7.2_02": "1.7.2_04",
  "1.7.2_03": "1.7.2_04",
  "1.6.2_03": "1.6.2_04",
};

export function liteLoaderSource(version: string): LiteLoaderJarSource | null {
  if (version.endsWith("-SNAPSHOT")) {
    const mcVersion = version.slice(0, -"-SNAPSHOT".length);
    const job = encodeURIComponent(`LiteLoader ${mcVersion}`);
    return {
      url: `${LITELOADER_JENKINS}/${job}/lastSuccessfulBuild/artifact/build/libs/liteloader-${version}-release.jar`,
    };
  }
  const fallback = FALLBACK_SOURCES[version];
  if (fallback) return liteLoaderSource(fallback);
  const direct = DIRECT_SOURCES[version];
  if (direct) return { url: direct };
  const installer = INSTALLER_SOURCES[version];
  if (installer) return { url: installer.url, archiveEntry: installer.archiveEntry };
  return null;
}

export function liteLoaderJarUrl(version: string): string | null {
  return liteLoaderSource(version)?.url ?? null;
}

/** Переписывает библиотеку LiteLoader на доступный источник, сохраняя maven-путь. */
export function resolveLiteLoaderLibrary(library: VersionJsonLibrary): VersionJsonLibrary {
  if (library.name.startsWith(LITELOADER_PREFIX)) {
    const { version } = libraryNameToParts(library.name);
    const source = liteLoaderSource(version);
    if (source) {
      const artifact = library.downloads?.artifact;
      const defaultPath = libraryNameToPath(library.name);
      // Для JAR из установщика имя файла совпадает с записью внутри архива:
      // так старый неполный JAR из Maven-репозитория не считается готовым файлом.
      const artifactPath = artifact?.path || (source.archiveEntry
        ? defaultPath.replace(/[^/]+$/, source.archiveEntry)
        : defaultPath);
      return {
        ...library,
        url: undefined,
        xnlcArchiveEntry: source.archiveEntry,
        downloads: {
          ...library.downloads,
          artifact: {
            ...artifact,
            url: source.url,
            path: artifactPath,
          },
        },
      };
    }
  }
  if (library.url?.startsWith("http://repo.liteloader.com")) {
    return { ...library, url: library.url.replace(/^http:\/\//, "https://") };
  }
  return library;
}
