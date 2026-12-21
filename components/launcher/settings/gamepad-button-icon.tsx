const outlines = {
  leftBumper: "M3 16v-3a6 6 0 0 1 6 -6h10a2 2 0 0 1 2 2v7a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2z",
  rightBumper: "M21 16v-3a6 6 0 0 0 -6 -6h-10a2 2 0 0 0 -2 2v7a2 2 0 0 0 2 2h14a2 2 0 0 0 2 -2z",
  leftTrigger: "M5 18v-8a7 7 0 0 1 7 -7h5a2 2 0 0 1 2 2v13a3 3 0 0 1 -3 3h-8a3 3 0 0 1 -3 -3z",
  rightTrigger: "M19 18v-8a7 7 0 0 0 -7 -7h-5a2 2 0 0 0 -2 2v13a3 3 0 0 0 3 3h8a3 3 0 0 0 3 -3z",
  stick: "M12 21a7.5 7.5 0 0 0 7.5 -7.5a7.5 7.5 0 0 0 -7.5 -7.5a7.5 7.5 0 0 0 -7.5 7.5a7.5 7.5 0 0 0 7.5 7.5",
  system: "M3 12a5 5 0 0 1 5 -5h8a5 5 0 0 1 5 5a5 5 0 0 1 -5 5h-8a5 5 0 0 1 -5 -5z",
}

const dpadPaths = {
  DPAD_LEFT: "M9 12l-3 -3h-2a1 1 0 0 0 -1 1v4a1 1 0 0 0 1 1h2l3 -3",
  DPAD_RIGHT: "M15 12l3 -3h2a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-2l-3 -3",
  DPAD_DOWN: "M12 15l-3 3v2a1 1 0 0 0 1 1h4a1 1 0 0 0 1 -1v-2l-3 -3",
  DPAD_UP: "M12 9l-3 -3v-2a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v2l-3 3",
}

const icons: Record<string, string[]> = {
  LB: [outlines.leftBumper, "M7 10v5h3", "M15.5 12.5a1.25 1.25 0 1 1 0 2.5h-2.5v-2.5", "M15.5 12.5h-2.5", "M15.5 12.5a1.25 1.25 0 1 0 0 -2.5h-2.5v2.5"],
  RB: [outlines.rightBumper, "M7 15v-5h2a1.5 1.5 0 0 1 0 3h-2l2.5 2", "M15.5 12.5a1.25 1.25 0 1 1 0 2.5h-2.5v-2.5", "M15.5 12.5h-2.5", "M15.5 12.5a1.25 1.25 0 1 0 0 -2.5h-2.5v2.5"],
  LT: [outlines.leftTrigger, "M8 10v6h3", "M13 10h4", "M15 10v6"],
  RT: [outlines.rightTrigger, "M8 16v-6h1.75a1.5 1.5 0 0 1 0 3h-1.75l2 3", "M13 10h4", "M15 10v6"],
  L1: [outlines.leftBumper, "M8 10v5h3", "M14 11l1.5 -1v5"],
  R1: [outlines.rightBumper, "M8 15v-5h2a1.5 1.5 0 0 1 0 3h-2l2.5 2", "M14.5 11l1.5 -1v5"],
  L2: [outlines.leftTrigger, "M8 10v6h3", "M13 11.5a1.5 1.5 0 0 1 3 0c0 .8 -.4 1.3 -1.2 2l-1.8 2.5h3"],
  R2: [outlines.rightTrigger, "M8 16v-6h1.75a1.5 1.5 0 0 1 0 3h-1.75l2 3", "M13 11.5a1.5 1.5 0 0 1 3 0c0 .8 -.4 1.3 -1.2 2l-1.8 2.5h3"],
  THUMBL: [outlines.stick, "M9.5 2.5l2.5 2l2.5 -2", "M8.5 11v5h2.5", "M13 11h2.5l-1.25 2a1.5 1.5 0 1 1 -1.25 2.5"],
  THUMBR: [outlines.stick, "M9.5 2.5l2.5 2l2.5 -2", "M8.5 16v-5h1.5a1.25 1.25 0 0 1 0 2.5h-1.5l1.75 2.5", "M13 11h2.5l-1.25 2a1.5 1.5 0 1 1 -1.25 2.5"],
  START: [outlines.system, "M10 9.5l5 2.5l-5 2.5z"],
  SELECT: [outlines.system, "M8.5 10h4v3h-4z", "M12.5 11.5h3v3h-4v-1.5"],
}

export function GamepadButtonIcon({ token, playstation = false }: { token: string, playstation?: boolean }) {
  const FaceIcon = faceIcons[playstation ? "playstation" : "xbox"][token as keyof typeof faceIcons.xbox]
  if (FaceIcon) return <FaceIcon aria-hidden="true" className="size-6 shrink-0 text-primary" strokeWidth={1.75} />
  const name = playstation ? ({ LB: "L1", RB: "R1", LT: "L2", RT: "R2" } as Record<string, string>)[token] ?? token : token
  const isDpad = Object.hasOwn(dpadPaths, name)
  const paths = isDpad ? Object.values(dpadPaths) : icons[name]
  if (!paths) return null
  return <svg aria-hidden="true" className="size-7 shrink-0 text-primary" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    {paths.map((path, index) => <path key={path} d={path} strokeWidth={index > 0 && ["LB", "RB", "L1", "R1"].includes(name) ? 1.2 : undefined} fill={isDpad && Object.keys(dpadPaths)[index] === name ? "currentColor" : undefined} />)}
  </svg>
}
import {
  IconPlaystationCircle, IconPlaystationSquare, IconPlaystationTriangle, IconPlaystationX,
  IconXboxA, IconXboxB, IconXboxX, IconXboxY,
} from "@tabler/icons-react"

const faceIcons = {
  xbox: { A: IconXboxA, B: IconXboxB, X: IconXboxX, Y: IconXboxY },
  playstation: { A: IconPlaystationX, B: IconPlaystationCircle, X: IconPlaystationSquare, Y: IconPlaystationTriangle },
}

