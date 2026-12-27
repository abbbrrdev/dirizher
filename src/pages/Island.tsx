import { emitTo, listen } from '@tauri-apps/api/event'
import { getCurrentWindow, LogicalSize } from '@tauri-apps/api/window'
import { useEffect, useState } from 'react'
import type { IslandState } from '../store'

export function Island() {
  const [s, setState] = useState<IslandState>({ working: 0, total: 0, ask: null, done: null })
  useEffect(() => {
    const un = listen<IslandState>('island-state', (e) => setState(e.payload))
    void un.then(() => emitTo('main', 'island-ready'))
    return () => void un.then((f) => f())
  }, [])
  const tall = !!(s.ask || s.done)
  useEffect(() => void getCurrentWindow().setSize(new LogicalSize(460, tall ? 120 : 56)), [tall])
  const done = !s.ask && s.done
  const close = (open: boolean) => void emitTo('main', 'island-done', { open })
  const act = (allow: boolean) => void emitTo('main', 'island-action', { id: s.ask!.id, allow })
  return (
    <div className="island" data-tauri-drag-region>
      <div className="row" data-tauri-drag-region>
        <span className="dot" style={{ background: s.ask ? '#D9A55B' : s.working ? '#6E9BD8' : '#73B98A' }} />
        <b data-tauri-drag-region>{s.ask ? `${s.ask.name} ждёт вас` : done ? `${done.name} закончил` : s.working ? `в работе: ${s.working} из ${s.total}` : s.total ? `агентов: ${s.total}, все свободны` : 'агентов нет'}</b>
      </div>
      {s.ask && (
        <>
          <div className="mono ellipsis">{s.ask.detail}</div>
          <div className="row"><button className="primary" onClick={() => act(true)}>Разрешить</button><button className="b" onClick={() => act(false)}>Отклонить</button></div>
        </>
      )}
      {done && (
        <>
          <div className="mono ellipsis">{done.detail}</div>
          <div className="row"><button className="primary" onClick={() => close(true)}>Дать задачу</button><button className="b" onClick={() => close(false)}>Позже</button></div>
        </>
      )}
    </div>
  )
}
