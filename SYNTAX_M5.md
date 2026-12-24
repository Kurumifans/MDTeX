# MDTeX M5 Hybrid Editing

M5 开始进入 Typora 式编辑体验路线，但当前只实现第一批“局部内嵌渲染”能力，而不是完整整篇 WYSIWYG。

## 当前已实现

- 行内公式在编辑区中会折叠为渲染结果
- 块公式在编辑区中会折叠为 block widget
- 图片语法 `![Caption](./path.png){#fig:label}` 会在编辑区中折叠为 figure widget
- 图片语法也支持 `![Caption](./path.png){#fig:label width=72% align=center}`
- 带 caption 的表格块会在编辑区中折叠为 table widget
- `@eq:...`、`@fig:...`、`@tbl:...` 会在编辑区中折叠为 cross-reference widget
- `[@key]` 和 `[@key1; @key2]` 会在编辑区中折叠为 citation widget
- 点击公式或 citation widget，会重新选中原始 Markdown 源码，便于继续编辑
- 点击块公式、图片、表格 widget，也会重新选中对应源码范围
- 图片 widget 提供 `Caption / Path / Label / Width / Align` 按钮，直接回写 Markdown 源码
- 表格 widget 提供 `+ Row / + Col / Caption` 句柄，且可点击单元格直接回写 Markdown 源码
- xref widget 提供 hover 提示和 `Jump` 按钮，可直接定位到目标源码块
- 右侧预览仍然保持完整的科研语义渲染：
  - 公式编号
  - 图表编号
  - 交叉引用
  - bibliography
  - CSL 样式

## 当前未实现

- 编辑区内的图表交叉引用跳转提示
- 接近 Typora 的整篇原地编辑体验
- 表格的单元格级直接编辑交互
- 图片的拖拽缩放、浮动布局与属性面板

## 推荐验收样例

- `samples/m5-hybrid-editing.md`

该样例用于确认：

- 行内公式是否在源码区自动折叠
- 块公式是否以 block widget 形式显示
- 图片是否以 figure widget 形式显示
- 表格是否以 table widget 形式显示
- 交叉引用是否以 xref widget 形式显示
- citation cluster 是否在源码区自动折叠
- 点击 widget 后是否回到原始 Markdown
- 图片属性按钮是否能直接修改源码，包括 `Width / Align`
- 表格句柄是否能直接新增行列，单元格点击是否能直接修改内容
- xref 的 `Jump` 是否能直接定位到目标源码
- 右侧预览与 PDF 导出是否继续保持科研语义完整

## 当前设计取舍

这一阶段优先保证：

- 纯文本源码始终可控
- 编辑器稳定，不因为多行替换破坏 CodeMirror 约束
- 预览和导出链路继续可用

因此，当前的实现优先采用稳定的 block replacement widget，而不是更激进的整篇 WYSIWYG 方案。
