import { expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const java = Bun.which("java")
const javac = Bun.which("javac")
const jar = Bun.which("jar")

test.skipIf(process.platform !== "linux" || !java || !javac || !jar)(
  "Android server stdin agent открывает pipe до запуска main JVM",
  () => {
    const dir = mkdtempSync(join(tmpdir(), "xneon-server-stdin-"))
    try {
      const source = join(process.cwd(), "android/server-stdin-agent/src/org/xneon/launcher/ServerStdinAgent.java")
      const main = join(dir, "StdinProbe.java")
      const manifest = join(dir, "MANIFEST.MF")
      const agent = join(dir, "agent.jar")
      writeFileSync(main, [
        "import java.io.*;",
        "public class StdinProbe {",
        "  public static void main(String[] args) throws Exception {",
        "    System.out.println(new BufferedReader(new InputStreamReader(System.in)).readLine());",
        "  }",
        "}",
      ].join("\n"))
      writeFileSync(manifest, "Manifest-Version: 1.0\nPremain-Class: org.xneon.launcher.ServerStdinAgent\n\n")
      const compile = Bun.spawnSync([javac!, "--release", "8", "-d", dir, source, main])
      expect(compile.exitCode, compile.stderr.toString()).toBe(0)
      const pack = Bun.spawnSync([jar!, "cfm", agent, manifest, "-C", dir, "org"])
      expect(pack.exitCode, pack.stderr.toString()).toBe(0)
      const run = Bun.spawnSync([java!, `-javaagent:${agent}=0`, "-cp", dir, "StdinProbe"], {
        stdin: Buffer.from("list\n"),
        stdout: "pipe",
        stderr: "pipe",
      })
      expect(run.exitCode, run.stderr.toString()).toBe(0)
      expect(run.stdout.toString().trim()).toBe("list")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
)
