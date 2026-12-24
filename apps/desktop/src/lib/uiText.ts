import type { DocumentFormat } from './documentFormat'

export type LanguageMode = 'en' | 'zh'
export const LANGUAGE_STORAGE_KEY = 'mdtex-ui-language'

type UiText = {
  appName: string
  demoSuffix: string
  modeSource: string
  modeWriting: string
  modeReading: string
  documentMarkdown: string
  documentTex: string
  fileSection: string
  editSection: string
  paragraphSection: string
  insertSection: string
  viewSection: string
  aboutSection: string
  closeLabel: string
  previewLabel: string
  diagnosticsLabel: string
  readingLabel: string
  writingPreviewLabel: string
  translatedTexPreview: string
  renderedDocument: string
  liveRender: string
  noIssuesDetected: string
  reviewIssues: string
  inspectLabel: string
  metricEq: string
  metricFig: string
  metricTbl: string
  metricXref: string
  metricCite: string
  metricBib: string
  metricRaw: string
  loadingPdfPreview: string
  pdfFigureLabel: string
  pdfPreviewUnavailable: string
  openLabel: string
  downloadLabel: string
  copyLinkLabel: string
  copyTextLabel: string
  copyLatexLabel: string
  jumpTargetLabel: string
  imageLabel: string
  tableLabel: string
  codeBlockLabel: string
  formulaBlockLabel: string
  inlineFormulaLabel: string
  citationLabel: string
  crossReferenceLabel: string
  horizontalRuleLabel: string
  paragraphLabel: string
  quoteLabel: string
  bulletListLabel: string
  orderedListLabel: string
  taskListLabel: string
  headingLabel: (level: number) => string
  languageShort: string
  languageEnglish: string
  languageChinese: string
  rawTeX: string
  adapterView: string
  diagnosticsShort: string
  translatedBody: string
  macros: string
  labelMapping: string
  translatedBlocks: string
  unsupportedBlocks: string
  allDiagnostics: string
  exportLabel: string
  referencesLabel: string
  figurePrefix: string
  tablePrefix: string
  equationPrefix: string
  bridgeBrowserWarning: string
  adapterEmptyMacros: string
  adapterEmptyLabels: string
  adapterEmptyUnsupported: string
  adapterEmptyDiagnostics: string
  diagnosticsEmpty: string
  currentDocument: string
  currentMode: string
  newMarkdown: string
  newTex: string
  openDocument: string
  loadDemo: string
  save: string
  saveAs: string
  exportPdf: string
  printPdf: string
  printPdfPreparing: string
  lastPrintSucceeded: string
  printPdfBridgeUnavailable: string
  printPdfPreviewMissing: string
  closeTab: string
  closeOthers: string
  undo: string
  redo: string
  cut: string
  copy: string
  paste: string
  pastePlain: string
  selectAll: string
  bold: string
  italic: string
  inlineCode: string
  insertLink: string
  promptLinkUrl: string
  promptImagePath: string
  promptAltText: string
  promptCitationKey: string
  promptReferenceTarget: string
  texSourceLeftPane: string
  rightPane: string
  saved: string
  unsaved: string
  commandNeedsEditor: string
  closeUnsavedOtherTabs: (count: number) => string
  closeUnsavedTab: (name: string) => string
  figureSourceUnavailable: string
  previewTargetUnavailable: string
  previewTargetMissing: string
  downloadUnavailable: string
  equationLatexUnavailable: string
  copyUnavailable: string
  copyFailed: (reason: string) => string
  lastExportSucceeded: string
  lineLabel: string
  linesRange: (start: number, end: number) => string
  severityError: string
  severityWarning: string
  openApplicationMenu: string
  dropOpenTitle: string
  dropOpenCopy: string
  dropOpenCount: (count: number) => string
  dropUnsupported: (count: number) => string
}

export const UI_TEXT: Record<LanguageMode, UiText> = {
  en: {
    appName: 'MDTeX',
    demoSuffix: '(demo)',
    modeSource: 'Source',
    modeWriting: 'Writing',
    modeReading: 'Reading',
    documentMarkdown: 'Markdown document',
    documentTex: 'TeX document',
    fileSection: 'File',
    editSection: 'Edit',
    paragraphSection: 'Paragraph',
    insertSection: 'Insert',
    viewSection: 'View',
    aboutSection: 'Shortcuts',
    closeLabel: 'Close',
    previewLabel: 'Preview',
    diagnosticsLabel: 'Diagnostics',
    readingLabel: 'Reading',
    writingPreviewLabel: 'Writing preview',
    translatedTexPreview: 'Translated .tex preview',
    renderedDocument: 'Rendered document',
    liveRender: 'Live render',
    noIssuesDetected: 'No issues detected',
    reviewIssues: 'Review unresolved items',
    inspectLabel: 'Inspect',
    metricEq: 'eq',
    metricFig: 'fig',
    metricTbl: 'tbl',
    metricXref: 'xref',
    metricCite: 'cite',
    metricBib: 'bib',
    metricRaw: 'raw',
    loadingPdfPreview: 'Loading PDF preview...',
    pdfFigureLabel: 'PDF figure',
    pdfPreviewUnavailable: 'PDF preview unavailable',
    openLabel: 'Open',
    downloadLabel: 'Download',
    copyLinkLabel: 'Copy Link',
    copyTextLabel: 'Copy Text',
    copyLatexLabel: 'Copy LaTeX',
    jumpTargetLabel: 'Jump to Target',
    imageLabel: 'Image',
    tableLabel: 'Table',
    codeBlockLabel: 'Code Block',
    formulaBlockLabel: 'Formula Block',
    inlineFormulaLabel: 'Inline Formula',
    citationLabel: 'Citation',
    crossReferenceLabel: 'Cross Reference',
    horizontalRuleLabel: 'Horizontal Rule',
    paragraphLabel: 'Paragraph',
    quoteLabel: 'Quote',
    bulletListLabel: 'Bullet List',
    orderedListLabel: 'Ordered List',
    taskListLabel: 'Task List',
    headingLabel: (level) => `Heading ${level}`,
    languageShort: "Language",
    languageEnglish: 'English',
    languageChinese: '简体中文',
    rawTeX: 'TeX Source',
    adapterView: 'Translation',
    diagnosticsShort: 'diag',
    translatedBody: "Converted Markdown",
    macros: 'Macros',
    labelMapping: 'Label Mapping',
    translatedBlocks: 'Translated Blocks',
    unsupportedBlocks: "Content omitted from preview",
    allDiagnostics: 'All Diagnostics',
    exportLabel: 'Export',
    referencesLabel: 'References',
    figurePrefix: 'Figure',
    tablePrefix: 'Table',
    equationPrefix: 'Eq.',
    bridgeBrowserWarning:
      "Open MDTeX to open or save files and load bibliography files.",
    adapterEmptyMacros: "No macros found.",
    adapterEmptyLabels: "No label mappings.",
    adapterEmptyUnsupported: "No content omitted.",
    adapterEmptyDiagnostics: "No issues found.",
    diagnosticsEmpty:
      "No issues found.",
    currentDocument: 'Current document',
    currentMode: 'Mode',
    newMarkdown: 'New Markdown',
    newTex: 'New TeX',
    openDocument: 'Open…',
    loadDemo: 'Load Demo',
    save: 'Save',
    saveAs: 'Save As…',
    exportPdf: 'Export PDF',
    printPdf: 'Print and export…',
    printPdfPreparing: "Preparing PDF…",
    lastPrintSucceeded: "PDF created.",
    printPdfBridgeUnavailable: "Open MDTeX to print to PDF.",
    printPdfPreviewMissing: "No preview available to print.",
    closeTab: 'Close Tab',
    closeOthers: 'Close Others',
    undo: 'Undo',
    redo: 'Redo',
    cut: 'Cut',
    copy: 'Copy',
    paste: 'Paste',
    pastePlain: 'Paste Plain Text',
    selectAll: 'Select All',
    bold: 'Bold',
    italic: 'Italic',
    inlineCode: 'Inline Code',
    insertLink: 'Insert Link',
    promptLinkUrl: 'Enter link URL',
    promptImagePath: 'Image path',
    promptAltText: 'Alt text',
    promptCitationKey: 'Citation key',
    promptReferenceTarget: 'Reference target (eq:label / fig:label / tbl:label)',
    texSourceLeftPane: 'TeX Source Left Pane',
    rightPane: 'Right Pane',
    saved: 'Saved',
    unsaved: 'Unsaved',
    commandNeedsEditor: "Switch to Source or Writing to edit.",
    closeUnsavedOtherTabs: (count) => `Close ${count} unsaved tab(s) without saving their changes?`,
    closeUnsavedTab: (name) => `Close ${name} without saving the current changes?`,
    figureSourceUnavailable: 'Figure source link is unavailable for copying.',
    previewTargetUnavailable: 'The preview target is unavailable.',
    previewTargetMissing: "Reference target not found in the preview.",
    downloadUnavailable: 'A downloadable asset is not available for this figure.',
    equationLatexUnavailable: 'LaTeX source is unavailable for this equation.',
    copyUnavailable: 'Nothing is available to copy for this item.',
    copyFailed: (reason) => `Copy failed: ${reason}`,
    lastExportSucceeded: 'Last export succeeded.',
    lineLabel: 'Line',
    linesRange: (start, end) => `Lines ${start}-${end}`,
    severityError: 'error',
    severityWarning: 'warning',
    openApplicationMenu: 'Open application menu',
    dropOpenTitle: 'Open in new tab',
    dropOpenCopy: "Supports .md, .markdown, .tex and .txt",
    dropOpenCount: (count) => `Will open ${count} file${count === 1 ? '' : 's'}`,
    dropUnsupported: (count) =>
      `Skipped ${count} unsupported item${count === 1 ? '' : 's'}.`,
  },
  zh: {
    appName: 'MDTeX',
    demoSuffix: '（示例）',
    modeSource: '源码',
    modeWriting: '写作',
    modeReading: '阅读',
    documentMarkdown: 'Markdown 文档',
    documentTex: 'TeX 文档',
    fileSection: '文件',
    editSection: '编辑',
    paragraphSection: '段落',
    insertSection: '插入',
    viewSection: '视图',
    aboutSection: '快捷键',
    closeLabel: '关闭',
    previewLabel: '预览',
    diagnosticsLabel: '诊断',
    readingLabel: '阅读',
    writingPreviewLabel: '写作预览',
    translatedTexPreview: '.tex 转译预览',
    renderedDocument: '渲染结果',
    liveRender: '实时渲染',
    noIssuesDetected: '未发现问题',
    reviewIssues: '检查未解决项',
    inspectLabel: '检查',
    metricEq: '式',
    metricFig: '图',
    metricTbl: '表',
    metricXref: '交引',
    metricCite: '引用',
    metricBib: '文献',
    metricRaw: '原块',
    loadingPdfPreview: '正在加载 PDF 预览…',
    pdfFigureLabel: 'PDF 图像',
    pdfPreviewUnavailable: 'PDF 预览不可用',
    openLabel: '打开',
    downloadLabel: '下载',
    copyLinkLabel: '复制链接',
    copyTextLabel: '复制文本',
    copyLatexLabel: '复制 LaTeX',
    jumpTargetLabel: '跳转目标',
    imageLabel: '图像',
    tableLabel: '表格',
    codeBlockLabel: '代码块',
    formulaBlockLabel: '公式块',
    inlineFormulaLabel: '行内公式',
    citationLabel: '引用',
    crossReferenceLabel: '交叉引用',
    horizontalRuleLabel: '分割线',
    paragraphLabel: '正文',
    quoteLabel: '引用块',
    bulletListLabel: '无序列表',
    orderedListLabel: '有序列表',
    taskListLabel: '任务列表',
    headingLabel: (level) => `${level} 级标题`,
    languageShort: "语言",
    languageEnglish: 'English',
    languageChinese: '简体中文',
    rawTeX: 'TeX源码',
    adapterView: '转译',
    diagnosticsShort: '诊断',
    translatedBody: "转换后的 Markdown",
    macros: '宏',
    labelMapping: '标签映射',
    translatedBlocks: '转译块',
    unsupportedBlocks: "预览中省略的内容",
    allDiagnostics: '全部诊断',
    exportLabel: '导出',
    referencesLabel: '参考文献',
    figurePrefix: '图',
    tablePrefix: '表',
    equationPrefix: '式',
    bridgeBrowserWarning: "请在 MDTeX 中打开，以使用文件读写和文献预览。",
    adapterEmptyMacros: "未找到宏定义。",
    adapterEmptyLabels: "无标签映射。",
    adapterEmptyUnsupported: "无省略内容。",
    adapterEmptyDiagnostics: "未发现问题。",
    diagnosticsEmpty: "未发现问题。",
    currentDocument: '当前文档',
    currentMode: '模式',
    newMarkdown: '新建 Markdown',
    newTex: '新建 TeX',
    openDocument: '打开…',
    loadDemo: '载入示例',
    save: '保存',
    saveAs: '另存为…',
    exportPdf: '导出 PDF',
    printPdf: '打印与导出…',
    printPdfPreparing: "正在生成 PDF…",
    lastPrintSucceeded: "PDF 已生成。",
    printPdfBridgeUnavailable: "请在 MDTeX 中打印 PDF。",
    printPdfPreviewMissing: "暂无可打印的预览。",
    closeTab: '关闭标签',
    closeOthers: '关闭其他',
    undo: '撤销',
    redo: '重做',
    cut: '剪切',
    copy: '复制',
    paste: '粘贴',
    pastePlain: '粘贴纯文本',
    selectAll: '全选',
    bold: '加粗',
    italic: '斜体',
    inlineCode: '行内代码',
    insertLink: '插入链接',
    promptLinkUrl: '输入链接地址',
    promptImagePath: '图像路径',
    promptAltText: '替代文本',
    promptCitationKey: '引用键',
    promptReferenceTarget: '引用目标（eq:label / fig:label / tbl:label）',
    texSourceLeftPane: 'TeX 左栏',
    rightPane: '右栏',
    saved: '已保存',
    unsaved: '未保存',
    commandNeedsEditor: "请切换到源码或写作模式后再操作。",
    closeUnsavedOtherTabs: (count) => `有 ${count} 个未保存标签，仍要直接关闭吗？`,
    closeUnsavedTab: (name) => `要在不保存修改的情况下关闭 ${name} 吗？`,
    figureSourceUnavailable: "图像链接不可用。",
    previewTargetUnavailable: '当前预览目标不可用。',
    previewTargetMissing: "预览中未找到引用目标。",
    downloadUnavailable: "图像文件不可下载。",
    equationLatexUnavailable: "没有可复制的公式源码。",
    copyUnavailable: "没有可复制的内容。",
    copyFailed: (reason) => `复制失败：${reason}`,
    lastExportSucceeded: '上次导出成功。',
    lineLabel: '行',
    linesRange: (start, end) => `第 ${start}-${end} 行`,
    severityError: '错误',
    severityWarning: '警告',
    openApplicationMenu: '打开应用菜单',
    dropOpenTitle: '在新标签中打开',
    dropOpenCopy: "支持 .md、.markdown、.tex 和 .txt",
    dropOpenCount: (count) => `将打开 ${count} 个文件`,
    dropUnsupported: (count) => `已跳过 ${count} 个不支持的项目。`,
  },
}

export function getStoredLanguageMode(): LanguageMode {
  if (typeof window === 'undefined') {
    return 'en'
  }

  const value = window.localStorage.getItem(LANGUAGE_STORAGE_KEY)
  return value === 'en' ? 'en' : 'zh'
}

export function getDocumentTypeLabel(format: DocumentFormat, languageMode: LanguageMode) {
  const ui = UI_TEXT[languageMode]
  return format === 'tex' ? ui.documentTex : ui.documentMarkdown
}
