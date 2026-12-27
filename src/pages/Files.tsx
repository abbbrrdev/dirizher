import { LanguageDescription } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { Compartment, EditorState } from '@codemirror/state'
import { keymap } from '@codemirror/view'
import { basicSetup, EditorView } from 'codemirror'
import { useEffect, useRef, useState } from 'react'
import { api, confirm, type Entry } from '../api'
import { FileIcon } from '../icons'
import { kindOf, Preview } from './Preview'
import { refreshGit, setSettings, toast, useStore } from '../store'
import { codeTheme, installTheme, themes } from '../themes'

const isSecret = (p: string) => /(^|\/)\.env(\.|$)/.test(p)

export function Files() {
  const { openFile, project, settings, git } = useStore()
  const [entries, setEntries] = useState<Entry[]>([])
  const [open, setOpen] = useState(new Set<string>(['src', 'lib']))
  const [reveal, setReveal] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [error, setError] = useState('')
  const [link, setLink] = useState('')
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const theme = useRef(new Compartment())
  const hidden = !!openFile && isSecret(openFile) && !reveal
  const [asCode, setAsCode] = useState(false)
  const kind = openFile ? kindOf(openFile) : null
  const preview = !!kind && !hidden && !(kind === 'svg' && asCode)

  useEffect(() => void api.tree().then(setEntries), [project?.path, git?.changes.length])
  useEffect(() => {
    setReveal(false)
    setAsCode(false)
  }, [openFile])

  useEffect(() => {
    useStore.setState({ unsaved: dirty })
    return () => useStore.setState({ unsaved: false })
  }, [dirty])
  // папки над открытым файлом раскрываются, чтобы он был виден в дереве
  useEffect(() => {
    const parts = openFile?.split('/').slice(0, -1)
    if (parts?.length) setOpen((now) => new Set([...now, ...parts.map((_, i) => parts.slice(0, i + 1).join('/'))]))
  }, [openFile])

  const saveFile = async () => {
    const v = view.current
    if (!v || !openFile) return
    try {
      await api.writeFile(openFile, v.state.doc.toString())
      setDirty(false)
      void refreshGit()
    } catch (e) {
      toast(e)
    }
  }
  const saver = useRef(saveFile)
  saver.current = saveFile

  useEffect(() => {
    setDirty(false)
    setError('')
    if (!openFile || hidden || preview) return
    let cancelled = false
    void (async () => {
      try {
        const doc = await api.readFile(openFile)
        const found = LanguageDescription.matchFilename(languages, openFile.split('/').pop()!)
        const lang = found ? await found.load() : []
        if (cancelled) return
        view.current = new EditorView({
          parent: host.current!,
          state: EditorState.create({
            doc,
            extensions: [
              keymap.of([{ key: 'Mod-s', run: () => (void saver.current(), true) }]),
              basicSetup,
              lang,
              theme.current.of(codeTheme(useStore.getState().settings.theme)),
              EditorView.updateListener.of((u) => u.docChanged && setDirty(true)),
            ],
          }),
        })
      } catch (e) {
        if (!cancelled) setError(String(e))
      }
    })()
    return () => {
      cancelled = true
      view.current?.destroy()
      view.current = null
    }
  }, [openFile, hidden, preview])

  useEffect(() => view.current?.dispatch({ effects: theme.current.reconfigure(codeTheme(settings.theme)) }), [settings.theme])

  const pick = async (path: string) => {
    if (dirty && !(await confirm('Есть несохранённые изменения. Открыть другой файл без сохранения?'))) return
    useStore.setState({ openFile: path })
  }
  const changed = new Set(git?.changes.map((c) => c.path))
  const visible = entries.filter((e) => e.path.split('/').slice(0, -1).every((_, i, a) => open.has(a.slice(0, i + 1).join('/'))))

  return (
    <div className="page">
      <div className="bar">
        <b>Файлы</b><span className="grow" />
        {openFile && <FileIcon path={openFile} />}
        <span className="mono muted">{openFile}{dirty ? ' · не сохранено' : ''}</span>
        {openFile && isSecret(openFile) && <button className="b" onClick={() => setReveal(!reveal)}>{reveal ? 'Скрыть секреты' : 'Показать секреты'}</button>}
        {kind === 'svg' && <button className="b" onClick={async () => { if (!dirty || (await confirm('Есть несохранённые изменения. Переключить без сохранения?'))) setAsCode(!asCode) }}>{asCode ? 'Просмотр' : 'Код'}</button>}
        {openFile && <button className="b" onClick={() => void api.reveal(openFile).catch(toast)}>Показать в Finder</button>}
        <button className="b" disabled={!dirty} onClick={() => void saveFile()}>Сохранить</button>
      </div>
      <div className="split">
        <div className="tree">
          {visible.map((e) => (
            <button key={e.path} title={e.path} className={[e.path === openFile ? 'on' : '', changed.has(e.path) ? 'mod' : ''].join(' ')} style={{ paddingLeft: 8 + (e.path.split('/').length - 1) * 14 }}
              onClick={() => {
                if (!e.dir) return void pick(e.path)
                const next = new Set(open)
                if (!next.delete(e.path)) next.add(e.path)
                setOpen(next)
              }}>
              <span className="chev">{e.dir ? (open.has(e.path) ? '▾' : '▸') : ''}</span>
              <FileIcon path={e.path} dir={e.dir} open={open.has(e.path)} />
              <span className="name">{e.path.split('/').pop()}</span>
            </button>
          ))}
        </div>
        <div className="editor">
          {!openFile && <div className="welcome"><p className="muted">Выберите файл слева</p></div>}
          {hidden && <div className="welcome"><p>Здесь могут быть ключи и пароли, поэтому файл скрыт.</p><button className="b" onClick={() => setReveal(true)}>Показать секреты</button></div>}
          {preview && <Preview key={openFile} path={openFile!} version={git?.changes.length ?? 0} />}
          {error && <div className="welcome"><p>{error}</p></div>}
          <div ref={host} className="cm-host" style={{ display: openFile && !hidden && !preview && !error ? 'block' : 'none' }} />
        </div>
        <aside className="themes">
          <h3>Темы кода</h3>
          {themes().map((t) => (
            <button key={t.name} className={t.name === settings.theme ? 'row on' : 'row'} onClick={() => setSettings({ theme: t.name })}>
              <span className="grow">{t.name}</span>{[t.keyword, t.string, t.fn].map((c, i) => <span key={i} className="dot" style={{ background: c }} />)}
            </button>
          ))}
          <h3>Установить с GitHub</h3>
          <input value={link} placeholder="https://github.com/…/theme.json" onChange={(e) => setLink(e.target.value)} />
          <button className="primary" disabled={!link.trim()} onClick={() => void installTheme(link).then((name) => { setSettings({ theme: name }); setLink('') }).catch(toast)}>Скачать и применить</button>
          <p className="muted">Ссылка на файл темы в формате VS Code.</p>
        </aside>
      </div>
    </div>
  )
}
