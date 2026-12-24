type MdtexDocument = {
  path: string
  content: string
}

type MdtexSavePayload = {
  draftName?: string
  path: string | null
  content: string
  format?: 'markdown' | 'tex'
  expectedContent?: string
}

type MdtexReadTextFilePayload = {
  documentPath: string | null
  targetPath: string
}

type MdtexResolvedTextFile = {
  path: string
  content: string
}

type MdtexResolvedBinaryFile = {
  path: string
  data: Uint8Array
}

type MdtexPathInfoPayload = {
  documentPath: string | null
  targetPath: string
}

type MdtexPathInfo = {
  path: string
  exists: boolean
  isFile: boolean
}

type MdtexToolStatus = {
  available: boolean
  version: string | null
  error: string | null
  path?: string | null
}

type MdtexExportToolStatus = {
  pandoc: MdtexToolStatus
  pandocCrossref: MdtexToolStatus
  tectonic: MdtexToolStatus
}

type MdtexPdfExportPayload = {
  documentPath: string | null
  content: string
}

type MdtexPdfPrintPayload = {
  documentPath: string | null
  title: string
  html: string
  themeMode: import('./lib/themes').ThemeMode | 'paper'
  mode: 'export' | 'preview' | 'printer' | 'save'
  pdf?: Uint8Array
  tex?: boolean
  token?: string
  en: boolean
}

type MdtexExportDiagnostic = {
  severity: 'error' | 'warning'
  code: string
  message: string
  line?: number | null
  path?: string | null
}

type MdtexPdfExportResult =
  | {
      ok: true
      outputPath: string
      log: string
      stdout?: string
      stderr?: string
      command?: string
      diagnostics?: MdtexExportDiagnostic[]
    }
  | {
      ok: false
      reason:
        | 'user-cancelled'
        | 'missing-document-path'
        | 'missing-dependencies'
        | 'preflight-failed'
        | 'export-failed'
      message: string
      details?: string
      dependencies?: MdtexExportToolStatus
      stdout?: string
      stderr?: string
      command?: string
      diagnostics?: MdtexExportDiagnostic[]
    }

type MdtexPdfPrintResult =
  | {
      ok: true
      outputPath: string
      log: string
      stdout?: string
      stderr?: string
      command?: string
      diagnostics?: MdtexExportDiagnostic[]
    }
  | {
      ok: false
      reason: 'user-cancelled' | 'missing-preview' | 'print-failed'
      message: string
      details?: string
      stdout?: string
      stderr?: string
      command?: string
      diagnostics?: MdtexExportDiagnostic[]
    }

interface Window {
  mdtex?: {
    paste: () => void
    imageAction: (id:string,path:string|null,request:{action:string;src:string;x?:number;y?:number})=>Promise<string|undefined>
    pasteImage: (id: string, path: string | null, data: Uint8Array) => Promise<string>
    chooseImage: (documentPath: string | null) => Promise<string | null>
    openDocuments: () => Promise<MdtexDocument[] | null>
    openDocumentPaths: (paths: string[]) => Promise<MdtexDocument[]>
    consumeExternalOpenPaths: () => Promise<string[]>
    onOpenDocumentPaths: (callback: (paths: string[]) => void) => () => void
    loadBundledDemoDocument: () => Promise<MdtexDocument>
    saveDocument: (payload: MdtexSavePayload) => Promise<MdtexDocument | null>
    saveDocumentAs: (payload: MdtexSavePayload) => Promise<MdtexDocument | null>
    readTextFile: (payload: MdtexReadTextFilePayload) => Promise<MdtexResolvedTextFile>
    readBinaryFile: (payload: MdtexReadTextFilePayload) => Promise<MdtexResolvedBinaryFile>
    getPathInfo: (payload: MdtexPathInfoPayload) => Promise<MdtexPathInfo>
    getExportToolStatus: () => Promise<MdtexExportToolStatus>
    exportPdf: (payload: MdtexPdfExportPayload) => Promise<MdtexPdfExportResult>
    printPdf: (payload: MdtexPdfPrintPayload) => Promise<MdtexPdfPrintResult | {ok: true; pdf: Uint8Array} | {ok:true; printed:true}>
    windowControls?: {
      minimize: () => Promise<void>
      toggleMaximize: () => Promise<boolean>
      close: () => Promise<void>
      isMaximized: () => Promise<boolean>
      onMaximizedChange: (callback: (isMaximized: boolean) => void) => () => void
    }
    resolveAssetUrl: (documentPath: string, assetPath: string) => string
  }
}
