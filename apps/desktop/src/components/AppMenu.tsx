import { memo, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { AppIcon, type AppIconName } from './AppIcon'
import './AppMenu.css'
import documentMenuIcons from '../lib/documentMenuIcons.html?raw'
import { dismissMenus, documentMenu } from '../lib/menus'
import { useSelectionIndicators } from '../hooks/useSelectionIndicators'
import type { EffectsMode } from '../lib/visualEffects'
import type { DocumentFormat } from '../lib/documentFormat'
import { UI_TEXT, type LanguageMode } from '../lib/uiText'
import type {ThemeMode} from '../lib/themes'
import {showAppearance} from '../lib/appearance'

type WorkspaceMode = 'source' | 'writing' | 'reading'
type TexSourceViewMode = 'raw' | 'adapter' | 'diagnostics'
type PreviewPaneMode = 'preview' | 'diagnostics'
type AppMenuSection = 'file' | 'edit' | 'paragraph' | 'insert' | 'view' | 'appearance' | 'about'
type UiText = (typeof UI_TEXT)[LanguageMode]

export type AppMenuEditorCommandId =
  | 'undo'
  | 'redo'
  | 'cut'
  | 'copy'
  | 'paste'
  | 'paste-plain'
  | 'select-all'
  | 'bold'
  | 'italic'
  | 'inline-code'
  | 'link'
  | 'paragraph'
  | 'heading-1'
  | 'heading-2'
  | 'heading-3'
  | 'heading-4'
  | 'heading-5'
  | 'heading-6'
  | 'blockquote'
  | 'bullet-list'
  | 'ordered-list'
  | 'task-list'
  | 'insert-image'
  | 'insert-table'
  | 'insert-code-block'
  | 'insert-formula-block'
  | 'insert-inline-formula'
  | 'insert-citation'
  | 'insert-xref'
  | 'insert-rule'

type AppMenuProps = {
  ui: UiText
  activeTabId: string
  canRunSemanticCommands: boolean
  getDisabledCommands: () => string[]
  currentPreviewPaneMode: PreviewPaneMode
  documentFormat: DocumentFormat
  isTexSourceMode: boolean
  languageMode: LanguageMode
  texSourceViewMode: TexSourceViewMode
  themeLabel: string
  effectsMode: EffectsMode
  onSetEffectsMode: (mode: EffectsMode) => void
  themeMode: ThemeMode
  workspaceMode: WorkspaceMode
  onCloseOtherTabs: () => void
  onCloseTab: (tabId: string) => void
  onCreateNewDocument: (format: DocumentFormat) => void
  onPrintPdf: () => void | Promise<void>

  onOpenDocuments: () => void | Promise<void>
  onRunEditorCommand: (command: AppMenuEditorCommandId) => void
  onSaveDocument: () => void | Promise<void>
  onSaveDocumentAs: () => void | Promise<void>
  onSetLanguageMode: (mode: LanguageMode) => void

  onSwitchPreviewPaneMode: (mode: PreviewPaneMode) => void
  onSwitchTexSourceViewMode: (mode: TexSourceViewMode) => void
  onSwitchWorkspaceMode: (mode: WorkspaceMode) => void
}

const MENU_SECTIONS: AppMenuSection[] = ['file', 'edit', 'paragraph', 'insert', 'view', 'appearance', 'about']
const SECTION_ICONS: Record<AppMenuSection, AppIconName> = {
  file: 'document', edit: 'writing', paragraph: 'paragraph', insert: 'plus', view: 'view', appearance: 'sun', about: 'info',
}

type MenuAction = {
  label: string
  icon: AppIconName
  action: () => void
  shortcut?: string
  disabled?: boolean
  title?: string
}

function ActionGroup({ actions }: { actions: MenuAction[] }) {
  return (
    <div className="app-command-group">
      {actions.map(({ label, icon, action, shortcut, disabled, title }) => (
        <button type="button" className="app-command-row" key={label} aria-label={label}
          aria-keyshortcuts={shortcut?.replace('Ctrl', 'Control').replaceAll(' ', '+')}
          disabled={disabled} title={title} onClick={action}>
          <AppIcon name={icon} />
          <span className="app-command-row-label">{label}</span>
          {shortcut ? <kbd>{shortcut}</kbd> : null}
        </button>
      ))}
    </div>
  )
}

export const AppMenu = memo(function AppMenu({
  getDisabledCommands, effectsMode, onSetEffectsMode, ui, activeTabId, canRunSemanticCommands, currentPreviewPaneMode, documentFormat,
  isTexSourceMode, languageMode, texSourceViewMode, themeLabel, themeMode, workspaceMode,
  onCloseOtherTabs, onCloseTab, onCreateNewDocument, onPrintPdf, onOpenDocuments,
  onRunEditorCommand, onSaveDocument, onSaveDocumentAs, onSetLanguageMode,
  onSwitchPreviewPaneMode, onSwitchTexSourceViewMode, onSwitchWorkspaceMode,
}: AppMenuProps) {
  const [disabledCommands, setDisabledCommands] = useState<string[]>([])
  const [menuOpen, setMenuOpen] = useState(false)
  const [menuSection, setMenuSection] = useState<AppMenuSection>('file')
  const [menuPosition, setMenuPosition] = useState({ top: 48, left: 12 })
  const menuRef = useRef<HTMLElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const dismiss = () => setMenuOpen(false)
    window.addEventListener('mdtex-dismiss',dismiss)
    return () => window.removeEventListener('mdtex-dismiss',dismiss)
  }, [])
  useSelectionIndicators(`${menuOpen}:${menuSection}:${themeMode}:${effectsMode}:${workspaceMode}:${texSourceViewMode}:${currentPreviewPaneMode}:${languageMode}`)
  const zh = languageMode === 'zh'

  useEffect(() => {
    if (!menuOpen) return
    const menu = menuRef.current
    if (!menu) return

    const getFocusable = () => Array.from(menu.querySelectorAll<HTMLElement>(
      'button:not([disabled]), a[href], input:not([disabled]), [tabindex="0"]',
    )).filter((element) => element.getClientRects().length > 0)

    menu.querySelector<HTMLElement>('.app-command-nav.active')?.focus()

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        setMenuOpen(false)
        triggerRef.current?.focus()
        return
      }
      if (event.key === 'Tab') {
        const focusable = getFocusable()
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        const active = document.activeElement
        if (!first || !last) {
          event.preventDefault()
          menu?.focus()
        } else if (!menu?.contains(active) || (event.shiftKey ? active === first : active === last)) {
          event.preventDefault()
          ;(event.shiftKey ? last : first).focus()
        }
      }
    }
    function updatePosition() {
      const rect = triggerRef.current?.getBoundingClientRect()
      if (rect) setMenuPosition({ top: rect.bottom + 6, left: Math.max(12, Math.min(rect.left, window.innerWidth - 572)) })
    }
    window.addEventListener('keydown', handleKeyDown, true)
    window.addEventListener('resize', updatePosition)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
      window.removeEventListener('resize', updatePosition)
    }
  }, [menuOpen])

  function openMenu() {
    if (window.desk && triggerRef.current) {
      documentMenu(triggerRef.current, onSaveDocumentAs, [
        ['tools', zh ? '编辑与插入…' : 'Edit and insert…', '', () => openCommands('edit')],
        ['print', ui.printPdf, 'Ctrl+P', () => void onPrintPdf()],
      ], zh ? '另存为…' : 'Save as…')
    } else openCommands('file')
  }
  function openCommands(section: AppMenuSection) {
    dismissMenus()
    setDisabledCommands(getDisabledCommands())
    const rect = triggerRef.current?.getBoundingClientRect()
    if (rect) setMenuPosition({ top: rect.bottom + 6, left: Math.max(12, Math.min(rect.left, window.innerWidth - 572)) })
    setMenuSection(section)
    setMenuOpen(true)
  }
  function closeMenu() {
    setMenuOpen(false)
    triggerRef.current?.focus()
  }
  const sections = window.desk ? MENU_SECTIONS.filter(section => !['file','appearance','about'].includes(section) && (section !== 'view' || workspaceMode === 'source')) : MENU_SECTIONS
  function navigateSection(event: ReactKeyboardEvent<HTMLButtonElement>, section: AppMenuSection) {
    const currentIndex = sections.indexOf(section)
    const nextIndex = event.key === 'Home' ? 0
      : event.key === 'End' ? sections.length - 1
      : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? (currentIndex + 1) % sections.length
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? (currentIndex + sections.length - 1) % sections.length
      : null
    if (nextIndex === null) return
    event.preventDefault()
    setMenuSection(sections[nextIndex])
    menuRef.current?.querySelectorAll<HTMLButtonElement>('.app-command-nav')[nextIndex]?.focus()
  }
  function runAndClose(action: () => void | Promise<void>) {
    closeMenu()
    void action()
  }
  function command(label: string, icon: AppIconName, id: AppMenuEditorCommandId, shortcut?: string): MenuAction {
    return { label, icon, shortcut, disabled: !canRunSemanticCommands || disabledCommands.includes(id), action: () => runAndClose(() => onRunEditorCommand(id)) }
  }
  function getMenuSectionLabel(section: AppMenuSection) {
    return ({ file: ui.fileSection, edit: ui.editSection, paragraph: ui.paragraphSection, insert: ui.insertSection, view: ui.viewSection, appearance: zh ? '外观' : 'Appearance', about: ui.aboutSection })[section]
  }

  const content = menuSection === 'file' ? (
    <>
      <ActionGroup actions={[
        { label: ui.newMarkdown, icon: 'file-plus', shortcut: 'Ctrl N', action: () => runAndClose(() => onCreateNewDocument('markdown')) },
        { label: ui.newTex, icon: 'tex', shortcut: 'Ctrl Shift N', action: () => runAndClose(() => onCreateNewDocument('tex')) },
        ...(window.desk ? [
          { label: zh ? '新建纯文本' : 'New Text File', icon: 'paragraph' as const, action: () => runAndClose(() => window.desk?.send('newText')) },
          { label: zh ? '新建 Word 文档' : 'New Word Document', icon: 'document' as const, action: () => runAndClose(() => window.desk?.send('newWord')) },
        ] : []),
        { label: ui.openDocument, icon: 'folder', shortcut: 'Ctrl O', action: () => runAndClose(onOpenDocuments) },

      ]} />
      <ActionGroup actions={[
        { label: ui.save, icon: 'save', shortcut: 'Ctrl S', action: () => runAndClose(onSaveDocument) },
        { label: ui.saveAs, icon: 'save-as', shortcut: 'Ctrl Shift S', action: () => runAndClose(onSaveDocumentAs) },
        { label: ui.printPdf, icon: 'print', shortcut: 'Ctrl P', action: () => runAndClose(onPrintPdf) },
      ]} />
      <ActionGroup actions={[
        { label: ui.closeTab, icon: 'close', shortcut: 'Ctrl W', action: () => runAndClose(() => onCloseTab(activeTabId)) },
        { label: ui.closeOthers, icon: 'close-others', action: () => runAndClose(onCloseOtherTabs) },
      ]} />
    </>
  ) : menuSection === 'edit' ? (
    <>
      <ActionGroup actions={[command(ui.undo, 'undo', 'undo', 'Ctrl Z'), command(ui.redo, 'redo', 'redo', 'Ctrl Shift Z')]} />
      <ActionGroup actions={[
        command(ui.cut, 'cut', 'cut', 'Ctrl X'), command(ui.copy, 'copy', 'copy', 'Ctrl C'),
        command(ui.paste, 'paste', 'paste', 'Ctrl V'), command(ui.pastePlain, 'paste', 'paste-plain', 'Ctrl Shift V'),
        command(ui.selectAll, 'select-all', 'select-all', 'Ctrl A'),
      ]} />
      <ActionGroup actions={[
        command(ui.bold, 'bold', 'bold'), command(ui.italic, 'italic', 'italic'),
        command(ui.inlineCode, 'source', 'inline-code'), command(ui.insertLink, 'link', 'link'),
      ]} />
    </>
  ) : menuSection === 'paragraph' ? (
    <>
      <ActionGroup actions={[command(ui.paragraphLabel, 'paragraph', 'paragraph')]} />
      <div className="app-command-group">
        <div role="group" aria-label={zh ? '标题级别' : 'Headings'} className="app-command-heading-grid" style={{ gridTemplateColumns: `repeat(${documentFormat === 'tex' ? 5 : 6}, 1fr)` }}>
          {(documentFormat === 'tex' ? [1, 2, 3, 4, 5] : [1, 2, 3, 4, 5, 6]).map((level) => (
            <button type="button" key={level} className="app-command-heading" aria-label={ui.headingLabel(level)}
              disabled={!canRunSemanticCommands}
              title={ui.headingLabel(level)}
              onClick={() => runAndClose(() => onRunEditorCommand(`heading-${level}` as AppMenuEditorCommandId))}>
              <span>H<small>{level}</small></span>
            </button>
          ))}
        </div>
      </div>
      <ActionGroup actions={[
        command(ui.quoteLabel, 'quote', 'blockquote'), command(ui.bulletListLabel, 'bullet-list', 'bullet-list'),
        command(ui.orderedListLabel, 'ordered-list', 'ordered-list'),
        ...(documentFormat === 'tex' ? [] : [command(ui.taskListLabel, 'task-list', 'task-list')]),
      ]} />
    </>
  ) : menuSection === 'insert' ? (
    <>
      <ActionGroup actions={[
        command(ui.imageLabel, 'image', 'insert-image'), command(ui.tableLabel, 'table', 'insert-table'),
        command(ui.codeBlockLabel, 'source', 'insert-code-block'),
      ]} />
      <ActionGroup actions={[
        command(ui.formulaBlockLabel, 'formula', 'insert-formula-block'), command(ui.inlineFormulaLabel, 'tex', 'insert-inline-formula'),
        command(ui.citationLabel, 'citation', 'insert-citation'), command(ui.crossReferenceLabel, 'xref', 'insert-xref'),
      ]} />
      <ActionGroup actions={[command(ui.horizontalRuleLabel, 'rule', 'insert-rule')]} />
    </>
  ) : menuSection === 'view' ? (
    <div className="app-command-settings">
      {!(window.desk) && <ActionGroup actions={[{
        icon: 'source',
        label: workspaceMode === 'source' ? (zh ? '返回正文' : 'Back to document') : (zh ? '查看源码' : 'View source'),
        action: () => runAndClose(() => onSwitchWorkspaceMode(workspaceMode === 'source' ? 'writing' : 'source')),
      }]} />}
      {isTexSourceMode ? (
        <section className="app-command-setting">
          <p className="app-command-caption">{ui.texSourceLeftPane}</p>
          <div className="app-command-segmented">
            {([{ mode: 'raw', label: ui.rawTeX }, { mode: 'diagnostics', label: ui.diagnosticsLabel }] as const).map(({ mode, label }) => (
              <button type="button" key={mode} className={texSourceViewMode === mode ? 'active' : ''} aria-pressed={texSourceViewMode === mode} onClick={() => onSwitchTexSourceViewMode(mode)}>{label}</button>
            ))}
          </div>
        </section>
      ) : null}
      {workspaceMode === 'source' && <section className="app-command-setting">
        <p className="app-command-caption">{ui.rightPane}</p>
        <div className="app-command-segmented">
          {([{ mode: 'preview', label: ui.previewLabel }, { mode: 'diagnostics', label: ui.diagnosticsLabel }] as const).map(({ mode, label }) => (
            <button type="button" key={mode} className={currentPreviewPaneMode === mode ? 'active' : ''} aria-pressed={currentPreviewPaneMode === mode} onClick={() => onSwitchPreviewPaneMode(mode)}>{label}</button>
          ))}
        </div>
      </section>}
    </div>
  ) : menuSection === 'appearance' ? (
    <div className="app-command-settings">
      <section className="app-command-setting">
        <p className="app-command-caption">{zh ? '显示效果' : 'Visual effects'}</p>
        <div className="app-command-segmented" role="group" aria-label={zh ? '显示效果' : 'Visual effects'}>
          <button type="button" className={effectsMode === 'performance' ? 'active' : ''} aria-pressed={effectsMode === 'performance'} onClick={() => onSetEffectsMode('performance')}>{zh ? '性能' : 'Performance'}</button>
          <button type="button" className={effectsMode === 'quality' ? 'active' : ''} aria-pressed={effectsMode === 'quality'} onClick={() => onSetEffectsMode('quality')}>{zh ? '质量' : 'Quality'}</button>
        </div>
      </section>
      {!window.desk && <section className="app-command-setting">
        <p className="app-command-caption">{zh ? '主题' : 'Theme'}</p>
        <button className="choose-appearance" onClick={()=>runAndClose(showAppearance)}><AppIcon name="moon" size={16}/>{themeLabel}<span>Ctrl + ,</span></button>
      </section>}
      <section className="app-command-setting">
        <p className="app-command-caption">{ui.languageShort}</p>
        <div className="app-command-segmented">
          <button type="button" className={languageMode === 'en' ? 'active' : ''} aria-pressed={languageMode === 'en'} onClick={() => onSetLanguageMode('en')}>{ui.languageEnglish}</button>
          <button type="button" className={languageMode === 'zh' ? 'active' : ''} aria-pressed={languageMode === 'zh'} onClick={() => onSetLanguageMode('zh')}>{ui.languageChinese}</button>
        </div>
      </section>
    </div>
  ) : (
    <>
      <section className="app-command-help" aria-label={zh ? '快捷操作' : 'Shortcuts'}>
        <div className="app-command-help-shortcuts">
          {window.desk && <>
          <span>{zh ? '下一标签' : 'Next tab'}</span><kbd>Ctrl Tab</kbd>
          <span>{zh ? '上一标签' : 'Previous tab'}</span><kbd>Ctrl Shift Tab</kbd>
          </>}
          <span>{zh ? '关闭标签' : 'Close tab'}</span><kbd>Ctrl W</kbd>
          <span>{zh ? '手动补全' : 'Show completions'}</span><span><kbd>Ctrl Space</kbd> / <kbd>Alt /</kbd></span>
          <span>{zh ? '接受候选' : 'Accept suggestion'}</span><span><kbd>Enter</kbd> / <kbd>Tab</kbd></span>
          <span>{zh ? '切换模板参数' : 'Template fields'}</span><span><kbd>Tab</kbd> / <kbd>Shift Tab</kbd></span>
          <span>{zh ? '查找' : 'Find'}</span><kbd>Ctrl F</kbd>
        </div>
      </section>
    </>
  )

  return (
    <>
      {window.desk ? (
        <button type="button" ref={triggerRef} id="document" className="document-menu-trigger" onClick={openMenu}
          aria-label={zh ? '文档菜单' : ui.openApplicationMenu} title={zh ? '文档菜单' : ui.openApplicationMenu}
          aria-expanded={false} aria-haspopup="menu" dangerouslySetInnerHTML={{ __html: documentMenuIcons }} />
      ) : (
      <button type="button" ref={triggerRef} id="document" className={`app-command-trigger ${menuOpen ? 'active' : ''}`} onClick={openMenu}
        aria-label={zh ? '文档菜单' : ui.openApplicationMenu} title={zh ? '文档菜单' : ui.openApplicationMenu} aria-expanded={menuOpen} aria-haspopup="dialog" aria-controls={menuOpen ? 'application-menu' : undefined}>
        <AppIcon name="document" size={19} /><span>MDTeX</span><AppIcon name="chevron-down" size={13} />
      </button>
      )}
      {menuOpen ? (
        <div className="app-command-overlay" onClick={closeMenu}>
          <aside id="application-menu" ref={menuRef} className="app-command-menu" role="dialog" aria-modal="true" tabIndex={-1}
            style={{ top: menuPosition.top, left: menuPosition.left, maxHeight: `calc(100vh - ${menuPosition.top + 12}px)` }}
            onClick={(event) => event.stopPropagation()} aria-label={ui.openApplicationMenu}>
            <div className="app-command-body">
              <nav className="app-command-rail" aria-label={zh ? '菜单分类' : 'Menu sections'}>
                {sections.map((section) => (
                  <button type="button" className={`app-command-nav ${menuSection === section ? 'active' : ''}`} key={section} data-section={section}
                    onClick={() => setMenuSection(section)} onKeyDown={(event) => navigateSection(event, section)} aria-pressed={menuSection === section}>
                    <AppIcon name={SECTION_ICONS[section]} /><span>{getMenuSectionLabel(section)}</span>
                  </button>
                ))}
              </nav>
              <div className="app-command-content" role="region" aria-label={getMenuSectionLabel(menuSection)} key={menuSection}>
                {content}
              </div>
            </div>
          </aside>
        </div>
      ) : null}
    </>
  )
})
