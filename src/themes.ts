import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'
import { load, save } from './store'

export interface Theme { name: string; bg: string; fg: string; comment: string; keyword: string; string: string; number: string; fn: string; type: string }

const make = (name: string, c: string): Theme => {
  const [bg, fg, comment, keyword, string, number, fn, type] = c.split(' ').map((x) => '#' + x)
  return { name, bg, fg, comment, keyword, string, number, fn, type }
}
const builtin = [
  make('One Dark', '282C34 ABB2BF 7F848E C678DD 98C379 D19A66 61AFEF E5C07B'),
  make('Dracula', '282A36 F8F8F2 6272A4 FF79C6 F1FA8C BD93F9 50FA7B 8BE9FD'),
  make('Tokyo Night', '1A1B26 A9B1D6 565F89 BB9AF7 9ECE6A FF9E64 7AA2F7 2AC3DE'),
  make('Nord', '2E3440 D8DEE9 616E88 81A1C1 A3BE8C B48EAD 88C0D0 8FBCBB'),
]

export const themes = () => [...builtin, ...load('dirizher.themes', { list: [] as Theme[] }).list]

export function codeTheme(name: string) {
  const c = themes().find((x) => x.name === name) ?? builtin[0]
  return [
    EditorView.theme(
      {
        '&': { backgroundColor: c.bg, color: c.fg, height: '100%' },
        '.cm-content': { caretColor: c.fg },
        '.cm-gutters': { backgroundColor: c.bg, color: c.comment, border: 'none' },
        '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: '#ffffff0a' },
        '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: '#ffffff22' },
      },
      { dark: true },
    ),
    syntaxHighlighting(
      HighlightStyle.define([
        { tag: t.comment, color: c.comment },
        { tag: [t.keyword, t.modifier, t.operatorKeyword], color: c.keyword },
        { tag: [t.string, t.special(t.string), t.regexp], color: c.string },
        { tag: [t.number, t.bool, t.null, t.atom], color: c.number },
        { tag: [t.function(t.variableName), t.function(t.propertyName)], color: c.fn },
        { tag: [t.typeName, t.className, t.tagName], color: c.type },
      ]),
    ),
  ]
}

/** JSON с комментариями и лишними запятыми, как в темах VS Code. */
export function parseJsonc(text: string) {
  const bare = text.replace(/("(?:\\.|[^"\\])*")|\/\/.*|\/\*[\s\S]*?\*\//g, (_, s) => s ?? '')
  return JSON.parse(bare.replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (_, s) => s ?? ''))
}

export async function installTheme(link: string): Promise<string> {
  const m = link.trim().match(/^https:\/\/(?:github\.com\/([^/]+\/[^/]+)\/blob\/|raw\.githubusercontent\.com\/([^/]+\/[^/]+)\/)(.+\.json)$/)
  if (!m) throw new Error('Нужна ссылка на .json файл темы на GitHub')
  const res = await fetch(`https://raw.githubusercontent.com/${m[1] ?? m[2]}/${m[3]}`)
  if (!res.ok) throw new Error(`GitHub ответил ${res.status}`)
  const json = parseJsonc(await res.text())
  const colors = json.colors ?? {}
  const rules: { scope?: string | string[]; settings?: { foreground?: string } }[] = json.tokenColors ?? []
  const base = builtin[0]
  const pick = (scope: string, fallback: string) =>
    rules.find((r) => [r.scope ?? []].flat().join(',').split(',').some((s) => s.trim() === scope || s.trim().startsWith(scope + '.')))?.settings?.foreground ?? fallback
  if (!colors['editor.background']) throw new Error('Это не тема VS Code: нет цвета фона')
  const theme: Theme = {
    name: String(json.name ?? m[3].split('/').pop()!.replace('.json', '')),
    bg: colors['editor.background'],
    fg: colors['editor.foreground'] ?? base.fg,
    comment: pick('comment', base.comment),
    keyword: pick('keyword', base.keyword),
    string: pick('string', base.string),
    number: pick('constant.numeric', pick('constant', base.number)),
    fn: pick('entity.name.function', pick('support.function', base.fn)),
    type: pick('entity.name.type', pick('support.type', base.type)),
  }
  const list = load('dirizher.themes', { list: [] as Theme[] }).list.filter((x) => x.name !== theme.name)
  save('dirizher.themes', { list: [...list, theme] })
  return theme.name
}
