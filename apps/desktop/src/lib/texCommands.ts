// Input-dialog captions are plain text; selected editor text remains raw TeX.
export function escapeTexPlainText(value: string): string {
  const replacements: Record<string, string> = {
    '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', '%': '\\%',
    '&': '\\&', '#': '\\#', '_': '\\_', '$': '\\$',
    '~': '\\textasciitilde{}', '^': '\\textasciicircum{}',
  }
  return value.replace(/[\\{}%&#_$~^]/g, (character) => replacements[character])
}

export function buildTexFigure(filePath: string, caption: string): string {
  const normalizedPath = filePath.replace(/\\/g, '/')
  if (/[{}%#\r\n]/.test(normalizedPath)) {
    throw new Error('Image paths containing %, #, braces or line breaks cannot be inserted safely. Rename the image or edit Raw TeX. / 图片路径含 %、#、花括号或换行，无法安全插入；请重命名图片或在 Raw TeX 中编辑。')
  }
  return `\\begin{figure}\n\\includegraphics{${normalizedPath}}\n\\caption{${escapeTexPlainText(caption)}}\n\\end{figure}`
}

// Templates operate on selected SOURCE, never on the translated Markdown.
export const TEX_COMMAND_WRAPPERS: Record<string, readonly [string, string, string]> = {
  bold: ['\\textbf{', '}', 'text'],
  italic: ['\\emph{', '}', 'text'],
  'inline-code': ['\\texttt{', '}', 'code'],
  paragraph: ['\n\n', '\n\n', ''],
  'heading-1': ['\\section{', '}', 'Heading'],
  'heading-2': ['\\subsection{', '}', 'Heading'],
  'heading-3': ['\\subsubsection{', '}', 'Heading'],
  'heading-4': ['\\paragraph{', '}', 'Heading'],
  'heading-5': ['\\subparagraph{', '}', 'Heading'],
  blockquote: ['\\begin{quote}\n', '\n\\end{quote}', ''],
  'bullet-list': ['\\begin{itemize}\n\\item ', '\n\\end{itemize}', 'Item'],
  'ordered-list': ['\\begin{enumerate}\n\\item ', '\n\\end{enumerate}', 'Item'],
  'insert-code-block': ['\\begin{verbatim}\n', '\n\\end{verbatim}', ''],
  'insert-formula-block': ['\\begin{equation}\n', '\n\\end{equation}', 'E=mc^2'],
  'insert-rule': ['\n\\noindent\\rule{\\linewidth}{0.4pt}\n', '', ''],
  'insert-table': ['\\begin{table}\n\\begin{tabular}{ll}\n', '\n\\end{tabular}\n\\caption{Caption}\n\\end{table}', 'Column 1 & Column 2 \\\\\nValue & Value \\\\'],
}
