# MDTeX M2 Syntax Freeze

M2 固定的最小科研语义语法如下。

## 公式

带编号块级公式：

```md
$$
\vec{E} = -\frac{\partial \vec{A}}{\partial t} - \nabla \phi
$$ {#eq:maxwell-faraday}
```

交叉引用：

```md
由 @eq:maxwell-faraday 可知……
```

规则：

- 只有带 `eq:` 标签的块级公式会自动编号
- 行内公式仍使用 `$...$`

## 图片

```md
![Field sketch](./assets/field-sketch.svg){#fig:field-sketch}
```

交叉引用：

```md
参见 @fig:field-sketch
```

规则：

- `Caption` 使用图片的 Markdown alt 文本
- M2 只支持标准本地路径或可直接访问的 URL

## 表格

表格后紧跟标题与标签行：

```md
| Symbol | Meaning |
| --- | --- |
| $\phi$ | Scalar potential |
| $\vec{A}$ | Vector potential |
Table: Electromagnetic quantities {#tbl:fields}
```

交叉引用：

```md
如 @tbl:fields 所示……
```

规则：

- 只有带 `tbl:` 标签的表格才会获得编号和交叉引用目标
- M2 表格采用 GFM pipe table

## 诊断

M2 当前会报告：

- 未定义交叉引用
- 重复标签

M2 当前还不会报告：

- 不受支持的 KaTeX 命令
- 图像文件缺失
- `.bib` 引用问题
