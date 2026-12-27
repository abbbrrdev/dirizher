import { open } from '@tauri-apps/plugin-dialog'
import { useEffect, useState } from 'react'
import { api, type DataFile } from '../api'
import { toast, useStore } from '../store'

export function Data() {
  const project = useStore((s) => s.project)
  const [files, setFiles] = useState<DataFile[]>([])
  const [built, setBuilt] = useState('')
  const reload = () => void api.dataList().then(setFiles).catch(toast)
  useEffect(reload, [project?.path])
  const add = async () => {
    const paths = await open({ multiple: true, filters: [{ name: 'Данные', extensions: ['jsonl', 'csv', 'md', 'txt'] }] })
    if (paths) await api.dataAdd(paths).catch(toast)
    reload()
  }
  return (
    <div className="page">
      <div className="bar">
        <b>Данные для обучения</b><span className="grow" />
        <button className="b" onClick={() => void add()}>Добавить файлы</button>
        <button className="primary" disabled={!files.length} onClick={() => void api.dataBuild().then(([path, n]) => setBuilt(`${n} записей → ${path}`)).catch(toast)}>Собрать набор</button>
      </div>
      <div className="scroll pad">
        <p className="muted">JSONL, CSV, MD и TXT. Приложение проверяет строки, убирает дубли и собирает один JSONL. Само обучение модели пока не подключено: для него нужен ваш API.</p>
        <table>
          <thead><tr><th>Файл</th><th>Записей</th><th>Дублей</th><th>Битых</th><th>Размер</th></tr></thead>
          <tbody>
            {files.map((f) => (
              <tr key={f.name}><td className="mono">{f.name}</td><td>{f.records}</td><td className={f.duplicates ? 'amber' : ''}>{f.duplicates}</td><td className={f.broken ? 'red' : ''}>{f.broken}</td><td>{Math.ceil(f.bytes / 1024)} КБ</td></tr>
            ))}
          </tbody>
        </table>
        {!files.length && <p>Файлов пока нет.</p>}
        {built && <p className="mono">{built}</p>}
      </div>
    </div>
  )
}
