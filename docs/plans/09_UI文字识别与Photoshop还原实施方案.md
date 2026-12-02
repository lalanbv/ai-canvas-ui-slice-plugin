# UI 文字识别与 Photoshop 还原实施方案

2026-11-26 · 设计评审稿。承接 [07 切图工作包互通](07_PS-Tidy与AI-Canvas切图工作包互通.md)与 [08 Photoshop 双向协作](08_Photoshop双向协作实施补充.md)。核对 AI Canvas `13e8c9fa` 及 UI Slice 0.5.1 工作树，以及 `D:/PSD2UI/PS-Tidy` 的 `e4aef4f` 和当前未提交的切图互通改动。本文涉及的新增能力待实施。

## 1. 交付与识别边界

在 UI Slice 切图列表中新增可确认的文字行。文字与图片共用层树和底到顶顺序，能设置父组、原位坐标、图层名及显隐。保存草稿后可继续校对。PS-Tidy 导入后在同尺寸 PSD 生成独立的 Photoshop 文字层，用户可直接修改文字、字体和可支持的图层样式。原始参考像素随工作包保存，用于比对与回退。

| 来源 | 可承诺的结果 |
| --- | --- |
| 有原 PSD 且仍有原生文字层 | 读取正文、字体 PostScript 名、字符与段落范围、变换及可支持的样式。以文档和图层身份关联原始参数。在 PSD 内保真复制时优先用 Photoshop 原生复制，检查关联的字体、图层和效果依赖。 |
| 只有合成截图 | OCR 给出转写及区域。字号、字体、跟踪、描边与投影是可调整的拟合值。原字面高、基线、文字旋转、底板和效果覆盖范围分别提供证据。遮挡、不可辨认字符与特效歧义进入人工审核。 |
| 特效、字体或底板无法可靠重建 | 原位保留用户确认的栅格参考。可同时创建隐藏的可编辑候选。导入回执逐层报告缺字体、布局偏差、未应用的样式及启用的显示方式。 |

PS 英文图层名、正文和游戏官方英文名分别保存。原始英文、中文、日文或数字照实转写。名称可用 `Game Title - Purchase Price`，正文仍是 `¥6.00`。官方游戏名沿用人工填写或可核对的标题。识别器返回的疑似专名须由用户确认。

## 2. 对标与技术选型

| 对标 | 实际可借鉴的能力 | 本项目决定 |
| --- | --- | --- |
| PS-Tidy CEP | 已有“从 AI Canvas ZIP 生成图层”、原位 PNG 复制、独立 PSD、单次历史封装。宿主已有 `readTextEffects`、`applyEffects` 和文字内容读取。 | **先用 CEP 创建原生文字层**。复用已有的文档创建、入层及错误清理，新增白名单文字参数到 Action Manager 的映射。 [导入流程](<D:/PSD2UI/PS-Tidy/lib/slice-workflow.js#L280>) · [宿主文字效果](<D:/PSD2UI/PS-Tidy/host/main.jsx#L227>) |
| PaddleOCR 与 RapidOCR | PaddleOCR 的检测和识别结果包含多边形、转写和分数。RapidOCR 提供基于 ONNX Runtime 的实现可作对照。 | **实施时首选 PP-OCR 检测和识别模型**，以实际兼容的 ONNX 模型接入 AI Canvas 现有原生 worker。固定模型、字表、前后处理、授权和 SHA-256。模型体积、CPU 性能和游戏截图准确率过门后再启用。 [PaddleOCR](https://www.paddleocr.ai/main/en/version3.x/pipeline_usage/OCR.html) · [RapidOCR](https://github.com/RapidAI/RapidOCR) |
| Tesseract | 提供 TSV、不同页面分割模式与局部文本识别。 | 离线对照用同一批 ROI 测数字与中英文。若首选模型暂无法发布，首轮用人工录入与已有视觉模型提出候选，保留同样的审核和 PSD 输出合同。 [Tesseract 文档](https://tesseract-ocr.github.io/tessdoc/Command-Line-Usage.html) |
| Image To Slice | 从整页图片提议层结构，并以结构化数据驱动 Figma 图层生成。 | 借鉴分层提议、原位预览和手工审核。Photoshop 由自己的宿主适配器创建文字和样式。 [固定提交](https://github.com/50kg/image-to-slice/tree/ecc184c982a000c815796864ecce034fc0030c31) |
| Adobe Photoshop UXP | `Document.createTextLayer` 自 24.2 提供。文字公开接口可写字符和段落属性。Action 描述符可通过 Photoshop 录制，模态 API 提供历史提交与取消。 | 保留第二宿主适配实现。CEP 首轮针对现有 Photoshop 24.0.0，UXP 和 CEP 共用归一化数据及黄金夹具。以版本探测和能力实测分别启用。 [Document](https://developer.adobe.com/photoshop/uxp/2022/ps_reference/classes/document/) · [TextItem](https://developer.adobe.com/photoshop/uxp/2022/ps_reference/classes/textitem/) · [batchPlay](https://developer.adobe.com/photoshop/uxp/2022/ps_reference/media/batchplay/) · [历史控制](https://developer.adobe.com/photoshop/uxp/2022/ps_reference/media/executeasmodal/) |
| ag-psd 与 psd-tools | ag-psd 的文字写入文档说明新建文字层可能要求 Photoshop 重绘，psd-tools 可读文字、字体、变换与文本引擎数据。 | 用于样本检查、比较及离线研发。原生可编辑 PSD 的发布由 Photoshop 保存并重开验证。 [ag-psd](https://github.com/Agamnentzar/ag-psd#writing-text-layers) · [psd-tools](https://psd-tools.readthedocs.io/en/latest/reference/psd_tools.api.layers.html) |

## 3. 数据合同

采用 07 的 `ui-slice-workpack/1` 工作包，增加 `textLayers/1` 必需能力及类型为 `text` 的节点。先冻结最小结构、共享校验向量和 PS 读回定义。旧的 `ai-canvas-ui-slice/1` 草稿会严格校验条目及字段，旧包按现有格式读写。旧包迁移只创建实际存在的图像节点。在新版工作包保存已审文字。旧版兼容交付由用户选「导出原始 PNG ZIP」，新版工作包按文件原样保留供之后继续编辑。

| 字段 | 语义与约束 |
| --- | --- |
| `id`、`name`、`kind` | 使用工作包稳定 UUID。正文编辑、更名、重排及移动保持 ID。复制或拆分创建新 ID。每个节点在 `rootOrder` 或一个组的 `childOrder` 出现一次。 |
| `source` | 绑定规范图像素摘要，记录原图半开矩形、可选四点定位框和参考资产 ID。细分文字区域、字面范围与效果覆盖范围。源坐标是左上原点的原图像素。 |
| `text`、`transcript` | 已确认内容及原始识别证据分存。Unicode 保留空格、大小写、标点和换行。工作包换行统一为 LF，写入和读回时适配 PS 换行。首版单层单种字符样式。混合字体、颜色或字号保留证据并标待支持，可人工拆成数个文字层。 |
| `layout` | `kind: point / paragraph`，含放置锚点或段落框、基线、对齐、字号、行距和字距。所有长度有单一像素单位，允许有界小数。右对齐和居中由明确锚点定义。旋转以画布顺时针度数记录，首版可编辑导入覆盖水平文本。旋转、竖排和弯曲文字能保存证据，使用受支持后端复核后开放。 |
| `style` | 字体 PostScript 名和明确确认过的替换名，sRGB RGBA 填色，字号 `sizePx`，`trackingEm1000` 使用每 em 的千分之一，`leadingPx` 存显式行距或默认自动。单独保存字面高度，禁止用 OCR 框高度直接充当字号。 |
| `effects` | 有序白名单数组。首版每种至多一项。描边记录颜色、宽度、内/中/外位、透明度。投影记录颜色、透明度、位移向量、扩展和 Photoshop 模糊参数。用于拟合的软边宽度与映射后的 PS 模糊值分别保留。首版效果以显式局部光向创建并读回，避免修改全局光。 |
| `review` | 每项有字段级来源 `ps-native / ocr / pixel-fit / vision / manual`、可选置信度和备注。记录当前编辑版本、批准的版本和决定。内容、样式、排版或底板修改后，相关确认失效。重排保留内容审核，重新校验图层与底板关系。 |
| `appearance` | 关联 `referenceAssetId`、`baseLayerId` 和可选已审核的干净底板资产。显示策略明确记录 `editable` 或 `raster-reference`，可派生 PS 图层显隐，分组时同样校验。 |

同一实例中 `source` 记录取证位置，`layout` 记录最终摆放。移动文本只改摆放。解析器限制画布、字符串、效果和图层数量，校验数字有限性、尺寸、ID 唯一性、缺失引用以及锚点模式。JSON 验证结构，原生层验证语义及 PNG 摘要。首版建议保留现有切图像素预算，文字和图片合计最多 128 个可交付层，文字元数据最多 512 KiB、每层正文最多 512 个 Unicode 标量。截断前在 UI 提示，校验失败保留当前可编辑状态。预算作为初始设计参数，在 128 层实测后冻结。

价格文字节点的字段示例。完整工作包另外包含源图摘要、图层树、资产条目及审核来源。

```json
{
  "id": "b7119168-b870-4b0e-a9e1-1a648634555e",
  "kind": "text",
  "name": "Example Game - Purchase Price",
  "text": "¥6.00",
  "transcript": { "text": "¥6.OO", "confidence": 0.87 },
  "source": { "rect": [118, 489, 190, 517] },
  "layout": { "kind": "point", "baselineAnchorPx": [154, 512], "align": "center" },
  "style": { "fontPostScriptName": "Arial-BoldMT", "sizePx": 24, "trackingEm1000": 0, "fillSrgb": [255, 248, 213, 255] },
  "effects": [
    { "kind": "stroke", "widthPx": 2, "position": "outside", "colorSrgb": [48, 34, 24, 255], "opacity": 1 },
    { "kind": "dropShadow", "offsetPx": [1, 2], "blurPx": 2, "spread": 0, "colorSrgb": [16, 11, 8, 255], "opacity": 0.35 }
  ],
  "appearance": { "mode": "raster-reference", "referenceAssetId": "3dbacd3a-7747-48cc-9a00-3bc9c5c7cbe5" },
  "review": { "status": "confirmed", "editVersion": 3, "approvedVersion": 3 }
}
```

示例中的正文已从 `¥6.OO` 人工修正。工作包仍能创建可编辑文字层。由于原卡片带字，导入时显示原参考并隐藏文字层，直到用户提供干净底板。

## 4. UI Slice 识别、校对和预览

1. 从当前规范化原图启动「识别文字」。先按固定尺寸规则检测整图，将多边形通过精确逆变换投到原图。识别器从原图按 ROI 复采样，小字可放大识别。保存预处理的缩放、方向和 padding。识别错误或超时只影响本次识别，用户仍可新增文字行。
2. 用文字四边形与现有切图片的实际可见轮廓做空间归属。多个卡片都命中或遮挡关系不明时，提议候选父层并标记需核对。跨切图重复命中的同一处文字去重，内容相同而几何独立的两个按钮分别保留。文本检测建议与视觉模型的层级建议如有冲突，保留两份证据直到人工确认。
3. 样式参数在 ROI 上估计。先从字形内部的稳定颜色区采样，排除抗锯齿边界，再从字周围分环估计描边宽度和颜色，从阴影覆盖区估计方向与距离。渐变、纹理、模糊、透明叠加或背景过近时标需确认。字号、基线和跟踪以可用字体候选渲染配准，比较宽高、底边及轮廓差异。无可用字体时保留原始参考。OCR 分数只评价转写。 [Photoshop 样式参数](https://helpx.adobe.com/photoshop/using/layer-effects-styles.html)
4. 文字行沿用现有列表，显示定位、正文、英文层名、可用字体与审核状态。点开后显示 1:1 原图及重建预览，提供吸管、字号、定位与效果控件。仅在明确确认正文、排版、样式及显示策略后通过审核。修改本行显示即时预览，提交只更新该行。支持只重识别当前区域，保留用户已确认字段，新的 OCR 和拟合作为可比较的建议。
5. PSD 原生文字层先走直接读取，OCR 用于栅格层和缺失区域。PS 字体预检可回传匹配结果。AI Canvas 的浏览器渲染用于估算，最终准绳为 Photoshop 读回与栅格化预览。透明背景、使用的字体与字号单位在预览中可查看。 [Photoshop CharacterStyle](https://developer.adobe.com/photoshop/uxp/2022/ps_reference/classes/characterstyle/) · [TextFont](https://developer.adobe.com/photoshop/uxp/2022/ps_reference/classes/textfont/)

## 5. 解决重复文字和遮挡

| 图片层条件 | PSD 输出策略 |
| --- | --- |
| 源 PSD 已有干净底板，或背景图本身没有字 | 原位显示干净底板与可编辑文字。校验最终画布内只出现一套字。 |
| 扁平截图的底板自带旧字，暂无可验证干净素材 | 默认保留完整基准栅格，文字层隐藏。保留原始依赖和一键定位。用户替换合格底板后可以切换显示。 |
| 已完成去字并由用户确认 | 创建独立的派生资产，保留去字掩膜、效果边界和原始参考。使用干净底板与可编辑文字，把完整原图参考作为隐藏组。 |

第一版允许手工指定干净底板。第二阶段在纯色或简单连续底纹上提供局部修补，遮罩覆盖文字、描边和投影，遮罩外逐像素保持一致。纹理和半透明交叠等区域要求人工复核。传统修补恢复的是周界延伸，复原像素单独标注。 [OpenCV inpaint](https://docs.opencv.org/4.x/d7/d8b/group__photo__inpaint.html)

## 6. 接入点和事务

| 工程位置 | 要实施的变更 |
| --- | --- |
| AI Canvas `plugins/ui-slice/ui.js` | 将现有以图片选区对象为单位的行状态扩展为共同节点 ID。保留 0.5.1 快捷排序、勾选和缩略图缓存。新增文字行、确认、原位预览和可选择的工作包导出。列表图片生图只含图片节点，文字进入依赖描述和 Photoshop 导出。 |
| AI Canvas `pluginUiSliceService.ts`、原生 `plugins/ui_slice.rs` | 宿主检查来源与租约，引入版本化工作包入口。复用规范图像素、路径授权、暂存和回读。旧 `readItems` 继续处理旧格式。新层树先全量校验，再冻结资产计划和语义摘要。文字识别使用限定输入类型、快照引用和坐标的原生 effect。 |
| AI Canvas `media/onnx/worker.rs` | 按当前 worker 调度方式新增有界 OCR 请求。按规范图摘要、ROI、模型和预处理版本缓存。默认 CPU，GPU 通过同样证据后启用。拒绝不受支持平台的自动能力并保留人工编辑。 |
| PS-Tidy `native/crates/worker/src/slice.rs`、`lib/slice-workflow.js` | 原生层读取并校验工作包，产出排序后的图像/文字命令。PS 面板读取预检回执，显示缺字体、未确认和降级项。导出所选时闭合所需父组、底板和参考依赖，将实际自动纳入的项预览给用户。 |
| PS-Tidy `host/main.jsx`、`lib/host-bridge.js` | 首轮在暂存的新 PSD 中创建分组、图片和文字层。CEP 调用固定命令及验证后的 JSON 数据。复用宿主字体清单、已定位图层的效果读写，按当前适配器映射样式。确认段落、颜色、几何和文字参数后读回，再保存并重开。第二轮验证添加到当前 PSD 的历史回退与回传。 |

导入工作包默认创建原图尺寸的 sRGB RGB 8 位副本，分辨率明确为 72 ppi。文字样式长度以源画布像素保存，目标使用点单位时按 `pt = px × 72 / ppi` 换算。PS 适配器按接口自身的单位契约传值。字距以 em 比例保存，效果距离和模糊按宿主样式单位验证。通过 72 与 300 ppi 的同像素文档夹具读回，防止二次换算。位置校验使用逻辑锚点与不含效果的字面边界，另存含效果边界用于比对。文档颜色模式与配置由宿主核对。 [Photoshop CharacterStyle](https://developer.adobe.com/photoshop/uxp/2022/ps_reference/classes/characterstyle/)

`预检 → 冻结计划 → 写入暂存文档 → 读回 → 保存并重开 → 发布回执`。绑定 `operationId + workpackDigest + 目标文档`。检测源图、更换草稿、目标文档、模型版本及关闭会话。OCR 回包时核对请求身份和文字节点编辑版本。过期候选丢弃，保持用户的编辑。PS 写入遭遇取消、字体不可用或中途失败时关闭未提交副本，并清理暂存资源。宿主回包丢失进入结果待核对，按操作 ID 和回执确认实际状态后再重试。首轮仅创建副本，后续向当前文档添加采用历史提交、回滚和文档身份校验。

工作包数据只进入严格校验后的参数。字串作为文字，不拼进 JSX、Shell 或动作命令。禁止包内字体安装、任意动作描述符及外部路径。ZIP 检查条目白名单、限额和 SHA-256，模型包验证权重及字表摘要，OCR 默认本地。样式需云模型判断时由用户通过现有模型入口选用相应 ROI。

性能基线为整图一次检测、ROI 批次大小和队列有界、OCR 会话复用、变更行复用 DOM 和参考纹理、像素热循环预分配缓冲。标记解码、检测、识别、拟合、归档及 PS 写入的 p50/p95 与峰值内存。原生循环可用分配计数器验收热循环零分配。浏览器、JSON、OCR Runtime 和 Photoshop 各自记录分配及资源峰值。

## 7. 实施顺序与放行条件

| 阶段 | 完成条件 | 失败处理 |
| --- | --- | --- |
| **P0 · 证明 Photoshop 能还原** | 用手写的最小文字计划，在现有 Windows x64、Photoshop 24.0.0 和当前 PS-Tidy 上导入 5 个文字样本，覆盖数字价格、中英混排、段落、描边、投影。保留源 PSD、目标 PSD、测量结果及宿主版本。24.0.0 与团队现用新版分别验收。检查文本可编辑、72/300 ppi 单位一致、保存重开无重绘提示。 | 若特效不能稳定读回，则该效果在本宿主只保留参考和参数。若 PS 文本模式失败，保留工作包和栅格，继续排查适配器。 |
| **P1 · 审核持久化与导入** | 用少量人工文字先完成 UI Slice 内编辑、按层序排序、保存、重开、审核及 PS-Tidy 导入。原始 PNG ZIP 可从旧路径读取和输出。校验缺字体、取消、坏包、丢失引用、重复导入及带字底板。 | 各端按 `textLayers/1` 能力开关启用。撤回时继续导出既有 PNG ZIP，并可备份已经生成的新版工作包。 |
| **P2 · OCR 与样式候选** | 用同一黄金样本对比 PP-OCR 与 Tesseract，记录漏检、误检、逐脚本字符错误率、候选样式采纳率、耗时、峰值内存和人工修改量。默认先覆盖简中、英文和数字。小字、日文、韩文与风格字按各自样本放行。超时、无权重、掉进程和关闭窗口均可重复验证。 | 先保留人工文字与已有视觉模型建议。单个语言或模型失败时可单独关闭对应自动能力。 |
| **P3 · 提升视觉保真与双向编辑** | 开放已审核的局部去字、渐变/外发光、分段样式、旋转和竖排。原 PSD 样式读取先于截图拟合。通过 PS 重开、回采 ID、效果读回及工作包往返后逐项放行。 | 未覆盖样式保留源证据与已渲染参考，并输出逐层回执。 |

发布夹具采用现有首充图和带原 PSD 的素材，再加四组可复现小样。第一组覆盖全大写、价格、小数点、中日韩、两行文本和相同正文重复出现。第二组覆盖透明底、描边、投影、缺字体及带文字的底板。第三组覆盖 72/300 ppi、半透明边缘、原位组内层序和 PSD、工作包重开。第四组覆盖 128 层、失败注入、过期回包、关闭再开及旧草稿。

- 对原生支持的基准夹具，已确认文本、换行、字体名及顺序读回逐项相等。计划锚点读回偏差不超过 0.5 px，决定性 PNG 原位位置偏差为 0。带效果和替代字体分别核对，不共用字体像素阈值。
- 双分支的最终 PSD 无正常可见的重影。原图与修补掩膜外的像素逐行摘要一致。保存、关闭、重开后每个批准的文字层仍能用文字工具修改。
- OCR 只在小样和代表性真实游戏截图的保留集上设门。建议首轮收集至少 30 张、200 条可读文字，逐脚本报告区域召回率、字符错误率、字号/位置拟合误差和点击确认次数。置信阈值由保留集校准。最终发布门槛以人工确认交付和可复现实机通过为准。
- 阶段交付材料包括共享 JSON Schema、迁移与拒收样例、Photoshop 前后对照 PSD、逐层导入回执、两端版本矩阵、性能记录和回退操作。

## 8. 首版实现和验收

1. 从已保存的 PNG 或 JPEG 节点打开 UI 切图再生。用「AI 分层并切图」获得图片候选，或用「打开原图并手工切图」开始离线工作。Windows 的「本地识别文字」调用已安装的系统 OCR，复用宿主原图权限、摘要、取消租约和单任务队列。截图超出引擎尺寸时等比缩小，识别框回投原图坐标。首版选用系统 OCR，PP-OCR 与 Tesseract 的模型对照保留在后续验收。
2. 在列表定位原图文字，校对转写、字体 PostScript 名、像素字号、锚点、对齐、点文字或段落文字、RGB 填色、外描边和投影。视觉模型给出的外观与按框高初始化的字号都属于候选。准备好干净底板后可显式勾选重建文字可见。改动裁片几何会清除该确认。
3. 用列表箭头按从底到顶调整图文顺序，共享 128 层上限。填写经核对的游戏英文名和来源后保存 PS 工作包。工作包保存规范原图、裁片、从底到顶的层序、文字审核结果、素材英文名、逐片填写的描述和要求，以及传给生图模型的完整提示词。可从「打开草稿」继续审核。只需要 PNG 时使用原有导出入口。
4. 更新 PS-Tidy worker 后，从 PS-Tidy 的「从 AI Canvas ZIP 生成图层」选择工作包。缺字体时返回具体字体名。待审文字不生成，确认的文字按审定顺序建立，游戏英文名和来源写入文档信息。用文字工具检查可编辑性并手动保存。用旧版 PNG ZIP 做一轮回归。新版工作包的审核和修改继续在 AI Canvas 进行。

本次在 PS-Tidy 运行了 `node --test tests/slice.test.js` 和 `npm run check`，在 `native` 运行 `cargo test --locked -p psd2ui-worker slice::tests`。在 PS-Tidy 根目录可用 `npm run build:dedupe` 更新面板调用的 worker。

AI Canvas 本次未运行测试，待用户验收。授权后在 AI Canvas 的 `src-tauri` 运行 `cargo check --locked` 与 `cargo test --locked ui_slice`，然后按上述步骤从 Tauri 实机验证内容摘要、坏包、纯文字、混排、取消和重开。Photoshop 的 24.0.0、2026、72/300 ppi 和特效读回均需实机验收。原生零分配、OCR 精度和性能需测量。首版采用平面图层顺序，嵌套组、原 PSD 样式直读、去字和双向回采仍待实施。
