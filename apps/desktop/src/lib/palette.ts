export type Palette = {
  name: string
  bg: string
  fg: string
  chrome: string
  accent: string
  keyword: string
  comment: string
  str: string
  num: string
  selection?: string
  cursor?: string
  line?: string
  panel?: string
  border?: string
}
const preset = (
  name: string,
  bg: string,
  fg: string,
  chrome: string,
  accent: string,
  keyword: string,
  comment: string,
  str: string,
  num: string,
  selection?: string,
  cursor?: string,
): Palette => ({ name, bg, fg, chrome, accent, keyword, comment, str, num, selection, cursor })
export const presets: Record<string, Palette> = {
  snow: preset(
    '云白',
    '#ffffff',
    '#232426',
    '#f7f7f8',
    '#146c5b',
    '#6752ad',
    '#70777c',
    '#087458',
    '#b65921',
  ),
  slate: preset(
    '石墨',
    '#212121',
    '#ededed',
    '#191919',
    '#75d9bf',
    '#c5afff',
    '#a2a6ab',
    '#91d8b5',
    '#f6b88c',
  ),
  ivory: preset(
    '暖纸',
    '#fffdf8',
    '#38332d',
    '#f7f4ef',
    '#976138',
    '#97528a',
    '#8b7566',
    '#397454',
    '#b55030',
  ),
  warm: preset(
    '雾绿',
    '#fbfcf9',
    '#29352e',
    '#f1f3ef',
    '#2d6652',
    '#534db0',
    '#6b7c70',
    '#267759',
    '#aa523c',
  ),
  graphite: preset(
    '松墨',
    '#202a27',
    '#e3eae4',
    '#151c1b',
    '#8ed9ac',
    '#d4bbf7',
    '#8aa197',
    '#92d586',
    '#ffbf8d',
  ),
  // Editor and syntax swatches sampled from the bundled VS Code color themes.
  lightplus: preset(
    'Light+',
    '#ffffff',
    '#000000',
    '#f3f3f3',
    '#0067b8',
    '#0000ff',
    '#008000',
    '#a31515',
    '#098658',
    '#add6ff',
  ),
  darkplus: preset(
    'Dark+',
    '#1e1e1e',
    '#d4d4d4',
    '#252526',
    '#69b8f8',
    '#569cd6',
    '#6a9955',
    '#ce9178',
    '#b5cea8',
    '#264f78',
  ),
  monokai: preset(
    'Monokai',
    '#272822',
    '#f8f8f2',
    '#1e1f1c',
    '#a6e22e',
    '#f92672',
    '#88846f',
    '#e6db74',
    '#ae81ff',
    '#878b9180',
  ),
  sun: preset(
    'Solarized Light',
    '#fdf6e3',
    '#657b83',
    '#eee8d5',
    '#147778',
    '#859900',
    '#93a1a1',
    '#2aa198',
    '#d33682',
    '#eee8d5',
  ),
  sea: preset(
    'Solarized Dark',
    '#002b36',
    '#839496',
    '#00212b',
    '#41bbc2',
    '#859900',
    '#586e75',
    '#2aa198',
    '#d33682',
    '#274642',
    '#d30102',
  ),
  blue: preset(
    'Tomorrow Night Blue',
    '#002451',
    '#ffffff',
    '#001c40',
    '#99ffff',
    '#ebbbff',
    '#7285b7',
    '#d1f1a9',
    '#ffc58f',
    '#003f8e',
  ),
}
export function hex(s: unknown) {
  if (typeof s !== 'string' || !/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(s)) return
  return s.length <= 5 ? '#' + [...s.slice(1)].map((x) => x + x).join('') : s
}
function luma(c: string) {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(c.slice(i, i + 2), 16) / 255)
    .map((n) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4))
  return r * 0.2126 + g * 0.7152 + b * 0.0722
}
export const dark = (p: Palette) => luma(p.bg) < 0.18
export function contrast(a: string, b: string) {
  const x = luma(a),
    y = luma(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}
export function safePalette(value: unknown): Palette {
  if (!value || typeof value !== 'object') throw Error('主题数据无效')
  const p = value as Palette
  if (typeof p.name !== 'string' || !p.name.trim()) throw Error('缺少主题名称')
  const result: Palette = { ...presets.snow, name: p.name.trim().slice(0, 64) }
  for (const k of [
    'bg',
    'fg',
    'chrome',
    'accent',
    'keyword',
    'comment',
    'str',
    'num',
    'selection',
    'cursor',
    'line',
    'panel',
    'border',
  ] as const) {
    const color = hex(p[k])
    if (!color && !['selection', 'cursor', 'line', 'panel', 'border'].includes(k))
      throw Error('缺少必要的配色')
    if (color) result[k] = color
  }
  if (contrast(result.fg, result.bg) < 2) throw Error('文字与背景对比度过低')
  return result
}
type Rule = { scope?: string | string[]; settings?: { foreground?: string } }
export type ThemeFile = {
  name?: string
  type?: string
  include?: string
  colors?: Record<string, string>
  tokenColors?: Rule[] | string
}
export function fromVscode(data: ThemeFile, filename: string) {
  const c = data.colors ?? {}
  const rules = Array.isArray(data.tokenColors) ? data.tokenColors : []
  const token = (pattern: RegExp) =>
    rules.reduce<string | undefined>((color, r) => {
      const scopes = [r?.scope ?? ''].flat().join(',').split(',')
      return scopes.some((s) => pattern.test(s.trim())) ? (hex(r?.settings?.foreground) ?? color) : color
    }, undefined)
  const bg = hex(c['editor.background'])?.slice(0, 7)
  const fg = hex(c['editor.foreground'])?.slice(0, 7)
  if (!bg && !fg && !rules.length) throw Error('请选择 VS Code 颜色主题文件')
  const base = (bg ? luma(bg) < 0.18 : data.type ? data.type !== 'light' : fg ? luma(fg) > 0.4 : true)
    ? presets.darkplus
    : presets.lightplus
  const kw = token(/^(?:keyword|storage.type|support.function.general.tex|keyword.control(?:.latex)?)$/)
  const p = safePalette({
    name:
      typeof data.name === 'string' && !data.name.startsWith('%')
        ? data.name
        : filename.replace(/(?:-color-theme)?\.jsonc?$/i, ''),
    bg: bg ?? base.bg,
    fg: fg ?? base.fg,
    chrome:
      hex(c['sideBar.background'])?.slice(0, 7) ??
      hex(c['titleBar.activeBackground'])?.slice(0, 7) ??
      bg ??
      base.chrome,
    accent:
      hex(c['textLink.foreground']) ??
      hex(c.focusBorder) ??
      hex(c['button.background']) ??
      kw ??
      base.accent,
    keyword: kw ?? base.keyword,
    comment: token(/^comment(?:\.line.*)?$/) ?? base.comment,
    str: token(/^string(?:\.quoted)?$/) ?? base.str,
    num: token(/^constant.numeric/) ?? base.num,
    selection: hex(c['editor.selectionBackground']),
    cursor: hex(c['editorCursor.foreground']),
    line: hex(c['editor.lineHighlightBackground']),
    panel: hex(c['editorWidget.background'])?.slice(0, 7),
    border: hex(c['panel.border']),
  })
  if (contrast(p.fg, p.chrome) < 3) p.chrome = p.bg
  if (p.panel && contrast(p.fg, p.panel) < 3) p.panel = p.bg
  return p
}
