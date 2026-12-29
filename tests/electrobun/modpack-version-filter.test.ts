import { expect, test } from "bun:test"
import { groupModpackVersions } from "../../components/launcher/instance/utils"

test("каталог модпаков учитывает версию Minecraft и загрузчик одного релиза", () => {
  const recent = { gameVersion: "26.4.1", loaders: ["fabric"] }
  const fabric = { gameVersion: "1.19.1, 1.19.2", loaders: ["Fabric"] }
  const forge = { gameVersion: "1.19.2", loaders: ["forge"] }
  const versions = [recent, fabric, forge]
  expect(groupModpackVersions(versions, "1.19.2", "all").exact).toEqual([fabric, forge])
  expect(groupModpackVersions(versions, "1.19.2", "fabric").exact).toEqual([fabric])
  expect(groupModpackVersions(versions, "all", "fabric").exact).toEqual([recent, fabric])
  expect(groupModpackVersions(versions, "all", "all").exact).toEqual(versions)
  expect(groupModpackVersions(versions, "1.19", "forge").exact).toEqual([])
})
