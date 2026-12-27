import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import { api } from './api'

interface Term { term: Terminal; fit: FitAddon; el: HTMLDivElement; opened: boolean }
const terms = new Map<number, Term>()

/** Терминал живёт всё время сессии, а к странице только подключается. */
export function createTerm(id: number) {
  const term = new Terminal({
    fontFamily: '"JetBrains Mono", "SF Mono", Menlo, "DejaVu Sans Mono", monospace',
    fontSize: 12,
    cursorBlink: true,
    scrollback: 5000,
    theme: { background: '#17181B', foreground: '#D4D6DB', selectionBackground: '#3D6CB066' },
  })
  const fit = new FitAddon()
  term.loadAddon(fit)
  term.onData((d) => void api.write(id, d))
  term.onResize(({ cols, rows }) => void api.resize(id, cols, rows))
  const el = document.createElement('div')
  el.className = 'xterm-host'
  terms.set(id, { term, fit, el, opened: false })
  return term
}

export const writeTerm = (id: number, data: Uint8Array) => terms.get(id)?.term.write(data)

export function disposeTerm(id: number) {
  const t = terms.get(id)
  t?.term.dispose()
  t?.el.remove()
  terms.delete(id)
}

export function mountTerm(id: number, box: HTMLElement) {
  const t = terms.get(id)
  if (!t) return () => {}
  box.appendChild(t.el)
  if (!t.opened) {
    t.term.open(t.el)
    t.opened = true
  }
  const fit = () => {
    if (box.clientWidth > 40 && box.clientHeight > 30) t.fit.fit()
  }
  const observer = new ResizeObserver(fit)
  observer.observe(box)
  fit()
  return () => {
    observer.disconnect()
    if (t.el.parentElement === box) box.removeChild(t.el)
  }
}

export const termSize = (id: number) => {
  const t = terms.get(id)?.term
  return { cols: t?.cols ?? 80, rows: t?.rows ?? 24 }
}

/** Вставляет текст так же, как ⌘V: многострочный промпт не отправляется по частям.
 *  term.paste() не годится: у ещё не показанного терминала он падает. */
export function pasteTerm(id: number, text: string) {
  const body = text.replace(/\r?\n/g, '\r').replaceAll('\x1b', '')
  const bracketed = terms.get(id)?.term.modes.bracketedPasteMode
  return api.write(id, bracketed ? `\x1b[200~${body}\x1b[201~` : body)
}
