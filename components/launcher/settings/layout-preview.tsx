import { templateButtonStyle, type AndroidControlLayout } from "@/lib/android-game-settings"
import { cn } from "@/lib/utils"

export function LayoutPreview({ layout, className }: { layout: AndroidControlLayout; className?: string }) {
  const scale = 1.8 * layout.buttonScale / 100
  const stick = layout.joystick
  const radius = stick.size * scale / 2
  return <svg aria-hidden viewBox="0 0 360 180" className={cn("rounded-xl border border-border bg-background text-foreground", className ?? "mb-3 w-full")}>
    <path d="M174 90h12 M180 84v12" stroke="currentColor" opacity=".45" />
    <g opacity={layout.controlsOpacity / 100}>
      {stick.visible && <g className="text-primary" opacity={stick.opacity / 100}
        transform={`translate(${stick.x*3.6 + (layout.template ? radius*(1-stick.x/50) : 0)} ${stick.y*1.8 + (layout.template ? radius*(1-stick.y/50) : 0)})`}>
        <circle r={radius} fill="currentColor" fillOpacity=".12" stroke="currentColor"/>
        <circle r={radius*.42} fill="currentColor" />
      </g>}
      {layout.buttons.map(button => {
        if (!button.visible) return null
        const style = button.template ? templateButtonStyle(button.id) : undefined
        const h = button.size * scale
        const w = h * (style?.ratio ?? 1)
        const x = button.x * 3.6 - w * (style ? button.x / 100 : .5)
        const y = button.y * 1.8 - h * (style ? button.y / 100 : .5)
        return <g key={button.id} opacity={button.opacity / 100}>
          <rect x={x} y={y} width={w} height={h} rx={style ? h*.2 : h/2} className="fill-secondary stroke-primary/60"/>
          <text x={x+w/2} y={y+h/2} textAnchor="middle" dominantBaseline="central" fill="currentColor"
            fontSize={Math.min(h*.42, w*1.45/Math.max(1,button.label.length))}>{button.label}</text>
        </g>
      })}
    </g>
  </svg>
}
