/** Tool icons drawn with the actual diagram symbols so the toolbar teaches the notation. */
export type Tool = 'select' | 'route' | 'run' | 'block' | 'motion' | 'blitz' | 'zone' | 'man'

export function ToolIcon({ tool, className = 'size-6' }: { tool: Tool; className?: string }) {
  const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      {tool === 'select' && <path {...common} d="M5 3l13 7.5-5.6 1.6L15.8 19l-2.6 1.4-3.4-6.9L5 17z" fill="currentColor" fillOpacity={0.15} />}
      {tool === 'route' && (<><path {...common} d="M5 20V9l9-5" /><path d="M16.5 2.6l-1 5-3.7-3.3z" fill="currentColor" /></>)}
      {tool === 'run' && (<><path {...common} strokeWidth={3} d="M6 20c0-6 3-9 8-12" /><path d="M18.5 5.5l-2.2 5.2-3.6-4.3z" fill="currentColor" /></>)}
      {tool === 'block' && (<><path {...common} d="M12 21V7" /><path {...common} strokeWidth={2.6} d="M6 6h12" /></>)}
      {tool === 'motion' && <path {...common} d="M3 14l2.5-4 2.5 4 2.5-4 2.5 4 2.5-4 2.5 4H21" />}
      {tool === 'blitz' && (<><path {...common} d="M5 3l11 13" /><path d="M19 19.5l-5.5-.6 3.6-4.2z" fill="currentColor" /><path {...common} d="M3 6l4 4M7 6l-4 4" strokeWidth={1.6} /></>)}
      {tool === 'zone' && <ellipse {...common} cx={12} cy={12} rx={9} ry={6} strokeDasharray="3 2.4" />}
      {tool === 'man' && (<><path {...common} d="M5 19L18 6" strokeDasharray="2 2.6" /><circle {...common} cx={19} cy={5} r={2.4} /><path {...common} d="M3 17l4 4M7 17l-4 4" strokeWidth={1.6} /></>)}
    </svg>
  )
}

export const TOOL_INFO: Record<Tool, { label: string; key: string; hint: string }> = {
  select: { label: 'Move', key: 'V', hint: 'Drag players to align. Tap a route to edit its points.' },
  route: { label: 'Route', key: 'R', hint: 'Drag from a receiver to draw a route, or tap the player then tap each cut.' },
  run: { label: 'Run', key: 'U', hint: 'Drag from the ball carrier along the run path.' },
  block: { label: 'Block', key: 'B', hint: 'Drag from a blocker toward the defender or landmark.' },
  motion: { label: 'Motion', key: 'M', hint: 'Pre-snap motion. Drag from the player to where they are at the snap.' },
  blitz: { label: 'Rush', key: 'K', hint: 'Drag from a defender to draw a rush, stunt or blitz path.' },
  zone: { label: 'Zone', key: 'Z', hint: 'Drag from a defender to the center of their zone drop.' },
  man: { label: 'Man', key: 'N', hint: 'Drag from a defender to the receiver they cover.' },
}

export const TOOLS_BY_SIDE: Record<'O' | 'D' | 'ST', Tool[]> = {
  O: ['select', 'route', 'run', 'block', 'motion'],
  D: ['select', 'blitz', 'zone', 'man', 'motion'],
  ST: ['select', 'route', 'run', 'block', 'blitz', 'zone'],
}
