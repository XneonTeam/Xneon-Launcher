import type { ActiveGameSession } from "./session-tracker"

type Ports = {
  setActive: (session: ActiveGameSession | null) => void
  updatePlaytime: (buildId: string, seconds: number) => Promise<void>
  record: (session: {buildId:string; buildName:string; startedAt:number; endedAt:number; duration:number}) => Promise<void>
  notify: () => void
  now?: () => number
}

/** Учёт начинается только после передачи основного запуска нативному хосту. */
export function startAndroidGameSession(
  info: {buildId?:string; buildName?:string; mcVersion:string},
  ports: Ports,
) {
  const now = ports.now ?? Date.now
  const startedAt = now()
  const buildId = info.buildId ?? `minecraft:${info.mcVersion}`
  const buildName = info.buildName ?? `Minecraft ${info.mcVersion}`
  ports.setActive({kind:"game", buildId, buildName, startedAt, mcVersion:info.mcVersion})
  ports.notify()
  let finished = false
  return async () => {
    if (finished) return
    finished = true
    const endedAt = now()
    const duration = Math.max(0, Math.floor((endedAt - startedAt) / 1000))
    ports.setActive(null)
    try {
      if (duration > 0) {
        if (info.buildId) await ports.updatePlaytime(info.buildId, duration)
        await ports.record({buildId, buildName, startedAt, endedAt, duration})
      }
    } finally { ports.notify() }
  }
}
