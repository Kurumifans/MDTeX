# Completion sources and adaptation

- Engine/UI: @codemirror/autocomplete 6.20.1 (MIT), https://github.com/codemirror/autocomplete.
- TeX: LaTeX Workshop data/commands.json and data/environments.json, commit a259abf355c722f8b7b2f0865bbc9029e0464189. https://github.com/James-Yu/LaTeX-Workshop. License: LaTeX-Workshop-LICENSE.txt.
- Markdown: microsoft/vscode extensions/markdown-basics/snippets/markdown.code-snippets, commit bd34077c033ee0ae8dcc428400ab90f56f831799. https://github.com/microsoft/vscode. License: VSCode-LICENSE.txt.

The originals are retained alongside generated completions.json. Run `node scripts/generate-completion-data.mjs` from the app root to regenerate. The adapter converts TextMate tab stops to CodeMirror snippet fields, maps final stop 0 to 999, inserts a final stop when absent, and adapts selected-text placeholders to editable fields. Quote transform becomes a single editable quote. Choice placeholders use their first choice. This is not a general TextMate interpreter.

MDTeX context routing, current-document label/macro indexing and loaded-BibTeX key completion are local integrations, not a port of LaTeX Workshop's language service. It does not scan arbitrary project includes or load every LaTeX package. Candidate UI is offline and makes no runtime network calls.

Markdown templates open automatically only after a slash prefix at the beginning of a line, such as `/link`, `/image`, or `/code`. Ordinary prose (`code`, `image`, etc.) does not open template suggestions. Press Ctrl+Space or Alt+/ to request templates explicitly with or without a slash; Enter/Tab accepts a candidate, and Esc closes the popup.
