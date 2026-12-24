# MDTeX M4 Syntax Freeze

M4 在 M3.5 的基础上，把引用预览收敛到真正的 `CSL` 样式。

## CSL 文件

通过 YAML front matter 指定 `csl:`：

```md
---
bibliography: ./refs.bib
csl: ../styles/csl/apa.csl
---
```

预览会读取同一个 `CSL` 文件，并尽量与 Pandoc PDF 导出保持一致。

## 内置回退

如果没有指定 `csl:`，预览默认回退到数值制样式。

如果只写了 `citation-style:`，当前预览只内建支持：

- `apa`
- `vancouver`
- `harvard` / `harvard1`

任意其他样式请使用 `csl:` 文件路径。

## 当前范围

- 支持 `[@key]` 和 `[@key1; @key2]`
- 支持 bibliography 自动插入和 `::: {#refs}` 占位
- 支持自定义 `CSL` 文件驱动的 inline citation 和 references preview
- 仍不支持 Pandoc 全量 citation 前后缀语法

## 样例

- `samples/m4-csl-google-scholar-apa.md`
- `samples/m4-csl-google-scholar-ieee.md`
- `samples/m4-csl-inspirehep-aps.md`
