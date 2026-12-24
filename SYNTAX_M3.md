# MDTeX M3.5 Syntax Freeze

M3.5 在 M2 的基础上，新增 `.bib` 文献读取、`[@key]` 引用、导出前预检和 PDF 导出链路。

## YAML Front Matter

使用 Pandoc 风格 YAML front matter 指定文献文件：

```md
---
title: Electromagnetic Notes
bibliography: ./refs.bib
---
```

也可以使用数组：

```md
---
bibliography:
  - ./refs-main.bib
  - ./refs-extra.bib
---
```

## 文献引用

M3 预览当前固定支持最小引用语法：

```md
[@einstein1905]
[@einstein1905; @maxwell1865]
```

说明：

- 这是对 Pandoc citation syntax 的最小子集实现
- M3 预览暂不实现定位符、前后缀和 author-in-text 语法
- PDF 导出仍交给 Pandoc，所以更复杂的 Pandoc citation 语法未来可以逐步补齐预览

## 参考文献列表

如果文档中出现文献引用，预览会在文末自动追加参考文献列表。

Pandoc 风格的固定放置点也支持：

```md
::: {#refs}
:::
```

如果存在该占位块，预览会把 bibliography 放到这里。

## PDF 导出

M3.5 默认导出链路：

- `pandoc`
- `--citeproc`
- `pandoc-crossref`
- `tectonic`

前提：

- MDTeX 会优先使用 `tools/` 目录下的项目内置工具；如果不存在，再回退到系统 `PATH`
- Markdown 文件本身必须已保存到磁盘，便于解析相对路径的图片和 `.bib`

导出前会执行预检：

- 检查 bibliography 文件是否存在且可读
- 检查 `[@key]` 是否能在 `.bib` 中找到
- 检查图片路径是否存在
- 如果图片为 `.svg`，会自动查找同名 `.pdf` / `.png` / `.jpg` 回退资源

交叉引用在 PDF 导出时会重写为 LaTeX 引用：

```md
@eq:maxwell-faraday -> \eqref{eq:maxwell-faraday}
@fig:lissajous -> \ref{fig:lissajous}
@tbl:symbols -> \ref{tbl:symbols}
```

这样可以避免 `citeproc` 把交叉引用误判成文献引用。

## 当前限制

- 预览中的 bibliography 样式固定为数值制近似样式
- 自定义 `csl:` 文件会在 PDF 导出时生效，但预览暂不完全复刻
- `.bib` 预览当前聚焦外部文件，不处理 YAML 内联 `references`
- SVG 不能直接交给 LaTeX 引擎，必须依赖同名 `.pdf` / `.png` / `.jpg` 回退资源
