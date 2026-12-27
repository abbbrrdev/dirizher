import { addAgent, setSettings, useStore, type Settings } from '../store'

const OPTIONS: [keyof Settings, string, string][] = [
  ['notifications', 'Уведомления Mac', 'Когда агент закончил или ждёт, а окно не активно'],
  ['sound', 'Звук', 'Короткий сигнал'],
  ['island', 'Island', 'Маленькое окно поверх всех сверху экрана'],
  ['conductor', 'Дирижёр', 'Кнопка, которая делит задачу между агентами'],
]

export function SettingsPage() {
  const { settings, detected, project } = useStore()
  return (
    <div className="page">
      <div className="bar"><b>Настройки</b></div>
      <div className="scroll pad narrow">
        <h3>Агенты на этом компьютере</h3>
        {(['claude', 'codex', 'gemini', 'ollama'] as const).map((k) => (
          <div key={k} className="setting"><span className="mono">{k}</span><span className={detected?.[k] ? 'green' : 'muted'}>{detected ? (detected[k] ? 'найден' : 'не найден') : 'ищу…'}</span></div>
        ))}
        <h3>Приложение</h3>
        {OPTIONS.map(([key, title, hint]) => (
          <label key={key} className="setting">
            <span>{title}<div className="muted">{hint}</div></span>
            <input type="checkbox" checked={settings[key] as boolean} onChange={(e) => setSettings({ [key]: e.target.checked })} />
          </label>
        ))}
        <h3>GitHub MCP</h3>
        <div className="setting">
          <span>Подключить GitHub к Claude Code<div className="muted">Откроется терминал с готовой командой: проверьте её и нажмите Enter</div></span>
          <button className="b" disabled={!project || !detected?.claude} onClick={() => { useStore.setState({ view: 'terminals' }); void addAgent('shell', { type: 'claude mcp add --transport http github https://api.githubcopilot.com/mcp/' }) }}>Открыть</button>
        </div>
      </div>
    </div>
  )
}
