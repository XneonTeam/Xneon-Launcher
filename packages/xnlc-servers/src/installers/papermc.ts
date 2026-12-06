import path from "path"
import { SERVER_URLS } from "@xnlc/urls"
import { downloadFile, fetchJson, type OnProgress } from "../download.js"

export async function fetchPaperMCLatestBuild(project: string, version: string, buildVersion?: string): Promise<{ url: string; filename: string }> {
  const url = `${SERVER_URLS.paperApi}/projects/${project}/versions/${version}/builds`
  const res = await fetchJson(url)
  const builds: any[] = Array.isArray(res) ? res : res?.value || []

  let build: any
  if (buildVersion) {
    build = builds.find((b: any) => String(b.id) === buildVersion)
    if (!build) throw new Error(`Билд ${buildVersion} не найден для ${project} ${version}`)
  } else {
    build = builds.find((b: any) => b.channel === "STABLE") || builds[0]
    if (!build) throw new Error(`Нет стабильных билдов ${project} для версии ${version}`)
  }

  const dl = build.downloads?.["server:default"]
  if (!dl?.url) throw new Error(`Download URL не найден для ${project} ${version} build ${build.id}`)
  return { url: dl.url, filename: dl.name || `${project}-${version}-${build.id}.jar` }
}

export async function installPaperMCProject(serverDir: string, project: string, gameVersion: string, buildVersion?: string, onProgress?: OnProgress): Promise<string> {
  onProgress?.({ phase: "resolving", message: `Получение информации о ${project}...` })
  const { url, filename } = buildVersion
    ? await fetchPaperMCLatestBuild(project, gameVersion, buildVersion)
    : await fetchPaperMCLatestBuild(project, gameVersion)
  const dest = path.join(serverDir, filename)
  await downloadFile(url, dest, onProgress)
  onProgress?.({ phase: "done", percent: 100, message: "Готово!" })
  return dest
}
