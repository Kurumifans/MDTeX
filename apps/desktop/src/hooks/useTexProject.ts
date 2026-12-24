import { useEffect, useRef, useState } from 'react'
import { loadTexProject, normalizeTexPath, type TexProjectFile, type TexProjectSnapshot } from '../lib/texProject'

export function useTexProject(source: string, path: string | null, enabled: boolean, openFiles: TexProjectFile[]) {
  const [resolved, setResolved] = useState<{ source: string; path: string; project: TexProjectSnapshot } | null>(null)
  const [revision, setRevision] = useState(0)
  const fileCache = useRef(new Map<string, Promise<TexProjectFile>>())
  const assetCache = useRef(new Map<string, Promise<boolean>>())
  const requestId = useRef(0)
  const lastInputs = useRef<{ source: string; path: string | null; enabled: boolean; openFiles: TexProjectFile[]; revision: number } | null>(null)
  useEffect(() => () => { requestId.current++; lastInputs.current = null }, [])
  useEffect(() => {
    if (!enabled) return
    const refresh = () => { fileCache.current.clear(); assetCache.current.clear(); setRevision(value => value + 1) }
    window.addEventListener('focus', refresh)
    window.addEventListener('mdtex:reopen-document', refresh)
    return () => {
      window.removeEventListener('focus', refresh)
      window.removeEventListener('mdtex:reopen-document', refresh)
    }
  }, [enabled])
  useEffect(() => {
    const previous = lastInputs.current
    if (previous && previous.source === source && previous.path === path && previous.enabled === enabled && previous.revision === revision &&
        previous.openFiles.length === openFiles.length && previous.openFiles.every((file, i) => file.path === openFiles[i].path && file.content === openFiles[i].content)) return
    lastInputs.current = { source, path, enabled, openFiles, revision }
    const request = ++requestId.current
    if (!enabled || !path || !window.mdtex || !/\\(?:input|include|includegraphics|bibliography)\b/.test(source)) return
    if (fileCache.current.size > 256) fileCache.current.clear()
    if (assetCache.current.size > 2048) assetCache.current.clear()
    void loadTexProject({ path, content: source }, async (entryPath, targetPath) => {
      const key = `${entryPath}::${targetPath}`
      let pending = fileCache.current.get(key)
      if (!pending) {
        pending = window.mdtex!.readTextFile({ documentPath: entryPath, targetPath })
        fileCache.current.set(key, pending)
        // Failed reads may become available on the next project edit.
        void pending.catch(() => fileCache.current.delete(key))
      }
      const file = await pending
      return openFiles.find(open => normalizeTexPath(open.path) === normalizeTexPath(file.path)) ?? file
    }, async (entryPath, targetPath) => {
      const key = `${entryPath}::${targetPath}`
      let pending = assetCache.current.get(key)
      if (!pending) {
        pending = window.mdtex!.getPathInfo({ documentPath: entryPath, targetPath }).then(info => info.isFile)
        assetCache.current.set(key, pending)
        void pending.catch(() => assetCache.current.delete(key))
      }
      return pending
    }).then(project => {
      if (request === requestId.current) setResolved({ source, path, project })
    })
  }, [source, path, enabled, openFiles, revision])
  const relevant = enabled && path && typeof window.mdtex !== 'undefined' && /\\(?:input|include|includegraphics|bibliography)\b/.test(source)
  const ready = relevant && resolved?.source === source && resolved.path === path
  return { project: ready ? resolved.project : null, pending: Boolean(relevant && !ready) }
}
