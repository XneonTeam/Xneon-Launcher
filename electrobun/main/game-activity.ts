import path from "node:path"

export type GameActivityPorts = {
  android: boolean
  desktopActive: () => boolean
  desktopDirectoryActive: (directory: string) => boolean
  androidActive: () => Promise<boolean>
  androidDirectory: () => string | undefined
}

/** Неизвестный каталог активной Android-сессии блокирует изменения всех сборок. */
export function createGameActivity(ports: GameActivityPorts) {
  return {
    async active(): Promise<boolean> {
      return ports.android ? await ports.androidActive() : ports.desktopActive()
    },
    async directoryActive(directory: string): Promise<boolean> {
      if (!ports.android) return ports.desktopDirectoryActive(directory)
      if (!await ports.androidActive()) return false
      const active = ports.androidDirectory()
      if (!active) return true
      const requested = path.resolve(directory), current = path.resolve(active)
      return process.platform === "win32" ? requested.toLocaleLowerCase("en-US") === current.toLocaleLowerCase("en-US") : requested === current
    },
  }
}
