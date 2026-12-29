const compact = matchMedia('(max-width: 60rem)')
const tools = document.getElementById('tools')!
const tabs = Array.from(tools.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
const panels = tabs.map((tab) => document.getElementById(tab.getAttribute('aria-controls')!)!)
let active = 0

// Reuse the same inputs in both layouts so rotation never discards unfinished edits.
function select(index: number) {
  active = index
  tools.hidden = !compact.matches
  tabs.forEach((tab, i) => {
    tab.setAttribute('aria-selected', String(i === index))
    tab.tabIndex = i === index ? 0 : -1
    const panel = panels[i]
    panel.hidden = compact.matches && i !== index
    if (compact.matches) {
      panel.setAttribute('role', 'tabpanel')
      panel.setAttribute('aria-labelledby', tab.id)
    } else if (panel.id === 'timeline') {
      panel.setAttribute('role', 'group')
      panel.setAttribute('aria-labelledby', 'trimTitle')
    } else {
      panel.removeAttribute('role')
      panel.removeAttribute('aria-labelledby')
    }
  })
}

export function revealTool(element: HTMLElement) {
  const index = panels.findIndex((panel) => panel.contains(element))
  if (index !== -1) select(index)
}

function activate(index: number) {
  select(index)
  tabs[index].focus({ preventScroll: true })
  document.getElementById('editor')!.scrollIntoView({ block: 'start' })
}

tabs.forEach((tab, i) => {
  tab.onclick = () => activate(i)
  tab.onkeydown = (event) => {
    const keys: Record<string, number> = {
      ArrowRight: (i + 1) % tabs.length,
      ArrowLeft: (i + tabs.length - 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }
    if (!(event.key in keys)) return
    event.preventDefault()
    event.stopPropagation()
    activate(keys[event.key])
  }
})

compact.onchange = () => {
  const focus = document.activeElement
  const focused = panels.findIndex((panel) => panel.contains(focus))
  select(focused < 0 ? active : focused)
  if (tools.contains(focus) && !compact.matches) {
    panels[active].querySelector<HTMLElement>('input:enabled, button:enabled, select:enabled')?.focus()
  }
}
select(0)
