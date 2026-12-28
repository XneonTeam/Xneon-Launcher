import { expect, test } from 'bun:test'
import { androidProfileDefault, defaultControlLayout, readControlLayouts, controlLayoutsKey, controlDefaultLayoutKey, controlAssignmentsKey } from '../../lib/android-game-settings'
import { layoutSnapshot } from '../../components/launcher/settings/layout-store'
import { gameControls, selectedControls } from '../../lib/android-controls'
import { androidProfile } from '../../lib/android-game-settings'

test('две встроенные раскладки можно выбрать, а пользовательские сохраняются отдельно', async () => {
  const builtins = readControlLayouts()
  expect(builtins).toHaveLength(2)
  expect(new Set(builtins.map(item => item.id)).size).toBe(2)
  expect(builtins.every(item => item.builtin && item.buttons.length > 0)).toBe(true)
  expect(builtins[1].joystick.x).not.toBe(builtins[0].joystick.x)
  expect(builtins.some(item => item.id === 'xneon-compact')).toBe(false)
  const custom = { ...defaultControlLayout(), id: 'my-layout', builtin: false }
  expect(layoutSnapshot(JSON.stringify([custom])).entries.map(item => item.id)).toEqual(['my-layout'])
  const controls = await selectedControls(async key => key === controlDefaultLayoutKey ? builtins[1].id : null, undefined, androidProfileDefault)
  expect(controls.joystick.x).toBe(builtins[1].joystick.x)
})

test('Старые профили получают параметры курсоров Xneon Launcher, повреждённые координаты не затрагивают остальные', () => {
  const p = androidProfile(JSON.stringify({slide:false,mouseTouchBlockMode:'LEFT',physicalMouseMode:false,
    physicalKeyImeCode:140,mouseCaptureSensitivity:175,cursorHotspots:{Hand:[30,15],Arrow:[-1,125]}}))
  const input = gameControls(defaultControlLayout(),androidProfile(JSON.stringify(p)))
  expect(input).toMatchObject({slide:false,mouseTouchBlockMode:'LEFT',physicalMouseMode:false,physicalKeyImeCode:140,
    mouseCaptureSensitivity:175,cursorHotspots:{Hand:[30,15],Arrow:[0,0],IBeam:[50,50]}})
  expect(Object.keys(input.cursorHotspots)).toHaveLength(8)
  expect(androidProfile('{}').cursorHotspots.Hand).toEqual([23,0])
})

test('игра получает актуальную палитру только при включённой теме', async () => {
  const read = async () => null
  const snapshot = JSON.stringify({mode:'dark',colors:{'--primary':'#123456'}})
  const active = await selectedControls(read, 'build', androidProfileDefault, snapshot)
  expect(active.palette?.primary).toBe(0xff123456 | 0)
  expect((await selectedControls(read, 'build', {...androidProfileDefault, useLauncherTheme:false}, snapshot)).palette).toBeUndefined()
  expect((await selectedControls(read, 'build', androidProfileDefault, null)).palette).toBeUndefined()
})

test('смена назначения заново читает раскладку из хранилища', async () => {
  const layout = {...defaultControlLayout(),id:'mine',buttons:[]}
  const values: Record<string,string> = {[controlLayoutsKey]:JSON.stringify([layout]), [controlDefaultLayoutKey]:'mine'}
  const read = async (key:string) => values[key]
  expect((await selectedControls(read,'build',androidProfileDefault)).buttons).toHaveLength(0)
  values[controlAssignmentsKey] = JSON.stringify({build:'xneon-default'})
  expect((await selectedControls(read,'build',androidProfileDefault)).buttons).toHaveLength(14)
})

test('Android GUI switches four layers, PRI passes motion through', () => {
  const {buttons} = gameControls(defaultControlLayout(), androidProfileDefault)
  expect(buttons[0].events).toHaveLength(4)
  expect(buttons.find(b => b.label === 'PRI')?.penetrable).toBe(true)
  expect(buttons.find(b => b.label === 'F3')?.events[0].key).toBe('292')
})

test('edited bindings, scale, opacity and hidden widgets survive projection', () => {
  const layout = defaultControlLayout()
  layout.buttons = [{...layout.buttons[0], action:'hotbar', slot:9, size:12, opacity:50, x:27}, {...layout.buttons[1], visible:false}]
  const {buttons} = gameControls(layout, {...androidProfileDefault, buttonScale:150, controlsOpacity:60})
  expect(buttons).toHaveLength(1)
  expect(buttons[0]).toMatchObject({size:18, opacity:30, x:27, events:[{type:'Key',key:'57'}]})
})
