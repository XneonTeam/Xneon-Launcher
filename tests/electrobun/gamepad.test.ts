import { test, expect } from 'bun:test'
import { androidProfile, defaultControlLayout, switchController } from '../../lib/android-game-settings'
import { gameControls } from '../../lib/android-controls'

test('Сохранённая раскладка передаёт сочетания в игру независимо от меню', () => {
  const profile = androidProfile(JSON.stringify({gamepadPreset:'PvP', gamepadPresets:{PvP:{game:{A:'Ctrl+C'},menu:{A:'none'}}},gamepadDeadzoneScale:250}))
  const controls = gameControls(defaultControlLayout(), profile)
  expect(controls.mapping.A).toBe('Ctrl+C')
  expect(controls.menu.A).toBe('none')
  expect(controls.codes).toMatchObject({Ctrl:341,C:67,F12:301})
  expect(controls.deadzoneScale).toBe(200)
})

test('Режим SDL и раскладки сохраняются для выбранного устройства', () => {
  const a = switchController(androidProfile('{}'), 'a')
  a.gamepadDirect = true
  a.gamepadMapping = { A:'F3' }
  const b = switchController(a, 'b')
  expect(b.gamepadDirect).toBe(false)
  const controls = gameControls(defaultControlLayout(), switchController(b, 'a'))
  expect(controls.direct).toBe(true)
  expect(controls.mapping.A).toBe('F3')
})
