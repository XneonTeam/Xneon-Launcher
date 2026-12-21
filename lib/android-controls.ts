import original from './android-default-layout.json'
import { controlPalette } from './android-control-theme'
import { readControlLayouts, readControlAssignments, resolveControlLayout, controlLayoutsKey, controlAssignmentsKey, controlDefaultLayoutKey } from './android-game-settings'
import { padBindings, padKeyboard } from './android-game-settings'
import type { AndroidControlButton, AndroidControlLayout, androidProfileDefault } from './android-game-settings'

const codes = { attack:-1, use:-2, pick:-3, jump:32, sneak:340, sprint:341, inventory:69, chat:84, pause:256, drop:81, swap:70 }

export async function selectedControls(read: (key:string) => Promise<string | null | undefined>, buildId:string | undefined, profile:typeof androidProfileDefault, snapshot: string | null = null, touchController = false) {
  const [layouts, assignments, fallback] = await Promise.all([read(controlLayoutsKey), read(controlAssignmentsKey), read(controlDefaultLayoutKey)])
  const layout = resolveControlLayout(readControlLayouts(layouts), readControlAssignments(assignments), buildId, fallback)
  return { ...gameControls(layout, profile), touchController: profile.touchController && touchController, palette: profile.useLauncherTheme ? controlPalette(snapshot) : undefined }
}

function events(button: AndroidControlButton) {
  const action = button.action
  if (action === 'gui') return original.layers.filter(l => l.name !== 'gui').map(l => ({type:'SwitchLayer', key:l.uuid}))
  if (action === 'ime' || action === 'look' || action === 'joystick') return [{type:'LauncherEvent', key:action}]
  const key = action === 'key' ? button.key ?? 32 : action === 'hotbar' ? 48 + (button.slot ?? 1) : codes[action]
  return [{type:'Key', key:String(Math.round(key))}]
}

export function gameControls(layout: AndroidControlLayout, profile: typeof androidProfileDefault) {
  const scale = layout.buttonScale * profile.buttonScale / 10000
  const bindings = padBindings(profile)
  const alpha = layout.controlsOpacity * profile.controlsOpacity / 10000
  const buttons = layout.buttons.filter(b => profile.controlsEnabled && b.visible).map(b => {
    const layer = original.layers.find(l => l.name === b.layer)
    const source = b.template ? layer?.normalButtons?.find(item => item.uuid === b.id) : undefined
    const style = original.styles.find(s => s.uuid === source?.buttonStyle)?.darkStyle
    return {
      label:b.label, x:b.x, y:b.y, size:b.size * scale, opacity:b.opacity * alpha,
      anchor:!!source, aspect:source ? source.buttonSize.widthPercentage / source.buttonSize.heightPercentage : 1,
      layer:layer?.uuid ?? (b.action === 'gui' ? 'gui' : 'custom'), inGame:layer?.visibilityType === 'in_game' || b.layer === 'in_game',
      toggle:b.toggle, penetrable:source?.isPenetrable || b.action === 'look', swipe:source?.isSwipple ?? false,
      events:events(b), style,
    }
  })
  return {
    slide:profile.slide, hideMouse:profile.hideMouse, enableMouseClick:profile.enableMouseClick,
    physicalMouseMode:profile.physicalMouseMode, physicalKeyImeCode:profile.physicalKeyImeCode,
    mouseCaptureSensitivity:profile.mouseCaptureSensitivity, mouseTouchBlockMode:profile.mouseTouchBlockMode,
    cursorHotspots:profile.cursorHotspots, sdlAutoShowIme:profile.sdlAutoShowIme,
    imeMagnifierAutoShow:profile.imeMagnifierAutoShow,
    mouseSize:profile.mouseSize, cursorSensitivity:profile.cursorSensitivity, mouseLongPressDelay:profile.mouseLongPressDelay,
    gestureControl:profile.gestureControl, gestureTapMouseAction:profile.gestureTapMouseAction,
    gestureLongPressMouseAction:profile.gestureLongPressMouseAction, gestureLongPressDelay:profile.gestureLongPressDelay,
    gyroscopeControl:profile.gyroscopeControl, gyroscopeSensitivity:profile.gyroscopeSensitivity,
    gyroscopeSampleRate:profile.gyroscopeSampleRate, gyroscopeSmoothing:profile.gyroscopeSmoothing,
    gyroscopeSmoothingWindow:profile.gyroscopeSmoothingWindow, gyroscopeInvertX:profile.gyroscopeInvertX,
    gyroscopeInvertY:profile.gyroscopeInvertY, gamepadDevice:profile.gamepadDevice,
    buttons, sensitivity:layout.lookSensitivity * profile.lookSensitivity / 10000,
    joystick:{...layout.joystick, anchor:!!layout.template, visible:profile.controlsEnabled && layout.joystick.visible,
      size:layout.joystick.size * scale, opacity:layout.joystick.opacity * alpha,
      layer:original.layers.find(l => l.name === 'move')!.uuid},
    gamepad:profile.gamepadEnabled, swap:profile.swapSticks,
    invertX:profile.gamepadInvertX, invertY:profile.gamepadInvertY,
    speed:profile.gamepadSensitivity, cursor:profile.gamepadCursorSensitivity,
    direct:profile.gamepadDirect, deadzoneScale:profile.gamepadDeadzoneScale, hardware:profile.gamepadHardware,
    mapping:bindings.game, menu:bindings.menu,
    codes:{...codes,...padKeyboard},
  }
}
