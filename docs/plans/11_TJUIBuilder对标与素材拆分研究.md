# TJUIBuilder 对标与素材拆分研究

2026-11-26 · 调研结论。交付目标为从一张游戏 UI 效果图得到可独立使用的透明素材和可在 Photoshop 继续编辑的分层文档。实施范围见 [12 素材拆分与 PSD 交付实施规划](12_素材拆分与PSD交付实施规划.md)。

## 证据范围

| 资料 | 核对结果 | 对 UI Slice 的参考价值 |
| --- | --- | --- |
| 团结引擎手册 UI Builder | UI Toolkit 的可视化编辑器，用于创建、编辑 UXML 和 USS。 | 图层树、画布选区和属性联动适合作为编辑交互参考。 [引擎手册](https://docs.unity.cn/cn/tuanjiemanual/Manual/UIBuilder.html) |
| TJUIBuilder 官方介绍 | Codely 扩展。参考图路线组合了专用检测、OCR、去字、整图递归切割和可选布局校正。其主要终点是引擎 UI、图片资产和预览场景。 | 借鉴参考图提取与人工校正，保留 AI Canvas 和 Photoshop 作为编辑及交付入口。 [产品介绍 §02、§05、§06](https://f.tuanjie.cn/features/ui-builder/readme.html) |
| 本地 `D:\Edge浏览器下载\TJUIBuilder` | `gemini-extension.json` 为 1.1.2，内嵌 `cn.tuanjie.create.ui` 的 `package.json` 为 1.0.3。`ReleaseNote.md` 说明两条版本线独立演进。本地流程文档记载了服务接口、状态与产物。若干提取脚本的 `.py` 是 `.pyc` 加载入口。 | 本文以本地包描述核对流程细节。模型内部算法、实际识别精度、授权和服务可用性仍需独立验证。 |
| 本地 TJUIBuilder PSD 工具 | `Docs/PSD导入工具.md` 记录的是 **已有 PSD → UGUI Prefab**。按图层命名和原生元数据识别，可保存人工覆盖，优先用 PSD 原生图层 ID 匹配。明显艺术字默认走图片，保留文字转写与降级回执。 | 借鉴稳定对象 ID、人工覆盖优先、艺术字分流和逐层回执。自有路线是 **效果图 → 工作包 → Photoshop → PSD**。 |

核对方式为阅读关联调研、复核团结引擎手册、静态检查本地文件和现有交接 ZIP、读取示例 PSD 文件头。再核对 Microsoft、PaddleOCR 和 Adobe 的公开接口。TJUIBuilder 产品介绍的公开链接在本次在线复核中无法读取，提取链路以本地 1.1.2 的分阶段文档为证据。TJUIBuilder、TJGenerators 和 Photoshop 实机待验证。已有的开源项目、商业产品、Web／应用和高星项目各 20 项材料见 [80 项对标](10_UI文字识别_80项对标与实施决策.md)。

## TJUIBuilder 的可借鉴流程

本地证据位于 `skills/unity-ui-builder/modules/ui-layer-extractor/`。公开页将链路概述为专用检测／OCR及递归切割。本地 1.1.2 的流程文档进一步说明部分阶段仍调用生成式服务，尤其是去字、分层候选和背景升级。这意味着切出的候选需要独立对账与像素验证。

| 阶段 | 本地设计和产物 | UI Slice 落点 |
| --- | --- | --- |
| 识字并区分文字用途 | `stages/01-text-extract/SKILL.md`。先用 OCR 记录文字与区域，再区分普通文字、动态值和艺术字。小字可用分块补检。 | OCR 从原图取证。保留字形区域、效果覆盖区、正文和父层建议。价值在于先确定哪些像素要保留、要从底板去除，或将来要换字。 |
| 产生去字工作基图 | `stages/02-base-image/SKILL.md`。普通字进入遮除清单，保留艺术字。去字结果过漂移、残留等检查。 | 源图保持只读。对单个承载面局部修补，检查笔画、描边、阴影残留及掩膜外像素。保留修补前后，并允许恢复。 |
| 建立候选树和叠放序 | `stages/03-detect-tree/SKILL.md`、`stages/03.5-structure-review/SKILL.md`。检测框、包含关系、补检及重挂、拆并、漏检审校分别记录。 | 把原位取样框、父子分组和遮挡顺序作为可审核的数据。框包含只提供线索，独立叠层仍应由像素和场景语义校验。 |
| 切除、对账和补检 | `stages/04-cut-reconcile/SKILL.md`、`shared/contracts.md`。整图首轮切割、预期叶子与输出候选全局一对一核对。合层再拆，多余层经裁定补入，缺项进入单片提取或降级。 | 建立预期资产表，检查合切、重复、弱匹配、未覆盖叶子和误切。限定递归范围，保住整块插画、弹窗板和全屏底。重复按钮实例保留各自位置。 |
| 回贴源像素、另做背景 | `stages/06-export/SKILL.md`。默认用候选 α 回贴工作基图，复杂背景单独走擦除与修复。底图可见证据过少时记为 `unmeasured`。 | 把来源、透明度估计、修复区域与可信度写到资产级。有覆盖物的截图 RGB 已经混色，需要额外检查软边、色边和透叠。背景用合成差异与移除前景后的可见结果分别验收。 |
| 人工校正及可恢复运行 | `stages/06.5-layout-refinement/SKILL.md`、`stages/07-output/SKILL.md`。布局校正走 IntentBoard，阶段落盘，任务可恢复，最终从产物合成报告。这条提取路线的可选画板阶段处理布局。 | 保存人工设定及阶段产物。重识别只加候选，按受影响的层重跑。工作台另外提供独立的轮廓、软蒙版和擦除域编辑。 |

`references/service-api.md` 将包里的识别、OCR、生成分别落在 TJGenerators MCP 的 `yolo_detect`、`yolo_ocr`、`generate_image`、`generate_image_layers` 等调用。本地流程将 `seedream_pro` 用于主分层。产品文档有联网及积分要求。AI Canvas 采用自己的原生裁切和现有模型入口，先用可离线的人工校正与可验证资产完成交付，再将模型作为可替换的候选来源。

## UI Slice 和 PS-Tidy 基线

2026-12-01 复核的 UI Slice 清单版本为 0.6.16，源码现由独立插件仓库维护。实际启用版本和命名交互仍须在 Tauri 桌面端核对。复核时 PS-Tidy 使用另行检出的工作树，含未提交的互通改动。

| 环节 | 静态确认 | 对交付的影响 |
| --- | --- | --- |
| 识别与编辑 | 已有手工矩形和套索、拆片、图文重排。0.6.16 能预填整图提示词、放大待切原图、用四种命名格式提出英文名，以及对改选区的逐片字段打开复核弹窗。保存、另存和完整工作包导出先输入自定义文件名，再选择目录；Windows OCR 有灰度降采样、行级矩形证据和文字校对。 | 复用现有工作台。命名交互、取消、同名保护和失败保留待 Tauri/Photoshop 实机验收，独立摆放、父子分组和遮挡关系再随 V2 接入。 [工作台](../ui.js) · [Windows OCR](../../../source/src-tauri/src/plugins/ui_slice_ocr.rs) |
| 原生切图及 ZIP | 发布逐片从规范原图按矩形／硬边多环取像素，PNG 有回读校验。条目为 `exact-composite-rect` 或 `masked-source`，素材与实例按列表顺序生成 ID，实例 `rect` 复用取样框。可包入 `source.png`、`review.json`、素材及缺项。 | 这条路径可证明裁片从截图取样一致。软 α、可编辑蒙版、去字底板、局部修复结果、独立摆放和跨版本稳定 ID 需要新增双方都理解的数据。 [像素实现](../../../source/src-tauri/src/plugins/ui_slice_pixels.rs) · [工作包](../../../source/src-tauri/src/plugins/ui_slice.rs) |
| 工作包互通 | `ai-canvas-ui-slice/1` 当前用于传统裁片清单。`ui-slice-workpack/1` 扩有 `review.json` 的 `textWorkpack`。`beforeImage` 表达文字与栅格的线性次序。两个旧格式草稿的规范原图均是 96 × 64，各只有一张裁片和一项底板待补。历史夹具不随文档迁移。 | 保留两个旧格式。现成小包可用作旧格式迁移夹具。整屏质量、可重用素材和组树需要更完整的样本。 [文字合同实现](https://github.com/lalanbv/AI-Canvas-tauri/blob/master/src-tauri/src/plugins/ui_slice_text.rs) · [互通方案](07_PS-Tidy与AI-Canvas切图工作包互通.md) |
| Photoshop | 本地 PS-Tidy `lib/slice-workflow.js` 读包、排序、跳过未批准文字。`host/main.jsx` 有原位栅格层、原生文字、字体预检、原图参考、保存和重开检查。当前文字包构建路径缺字体会停止。原图在有可见内容时隐藏。 | 延续 CEP 入口，在两端增加图层树、底板依赖、缺字降级和逐层回执。现有重开检查可扩展到尺寸、蒙版和三类输出的结果比对。 [Photoshop 文字方案](09_UI文字识别与Photoshop还原实施方案.md) |

## 按角色确定能交付的像素

对已合成的边缘，在线性光近似下有 `C = αF + (1 − α)B`。一张截图通常只提供 `C`。已知轮廓仍可能缺少前景色 `F`、底色 `B` 或实际 `α`。因此可见核心从源图保真提取，混色边缘、遮挡像素与背景洞根据证据恢复并记录来源。比如把已混入深色背景的图标 RGB 直接乘新 α，放到白底上容易出现暗圈。需要确认底色后估计边缘前景色，或把结果留在待审。

| 角色 | 优先路线和降级 | 成品检验 |
| --- | --- | --- |
| 按钮背景 | 先查其它状态图、同皮肤按钮的可见区域及原始图层。在确定支持共享时复用干净皮肤。小块普通字或覆盖图标用受限掩膜擦除。圆角、外描边和来自按钮本身的阴影写入轮廓与效果范围。纹理缺失较大时保留裁片参考及待补底板。 | 隐藏全部文字、图标和角标后能独立使用。换一段文案时无旧字或重影。普通尺寸、拉伸尺寸都能检查边角，九宫格仅在人工确认边界后输出。 |
| 图标、角标 | 无混色且轮廓明确时从源裁切，保留镂空。毛边、发光、半透明走估计 A8 和边缘去底色。与底板深度交融时保留组合素材或调整遮罩。位置以实际实例分别记录。 | 棋盘格、黑底、白底看孔洞、白边／暗边、光晕截断和邻片污染。移动图标后原位无重复图标。 |
| 弹窗底 | 主壳作为独立面处理，边框、装饰和阴影按素材复用需求保留或分层。内容、关闭按钮、文字和场景遮罩单独建模。优先从重复模板、对称区或可对齐参考恢复，再用局部修补。 | 隐藏所有子层后板面完整，四角和边框连贯。允许单独移动弹窗组、改标题、隐藏遮罩，原画面没有重复边框或背景残影。 |
| 全屏背景 | 单独建立前景并集擦除掩膜和已知可见区。另有真实无 UI 背景时优先对齐复用，其次评估小范围确定性填补，再评估补洞模型。大面积遮挡或残留不可测时保留待审。半透明全屏压暗层独立保存。 | 全部前景关掉后检查文字、边框、人物、角标鬼影和拉抹纹理。受保护可见区单独核对。大遮挡区域只记录候选的设计可用性与审核结论。 |
| 普通字与艺术字 | 普通字转写及拟合为原生文本候选，关联干净承载面。纹理字、弯曲 Logo、复杂渐变或显著变形优先保留独立可见栅格外观，同时保存转写和可选隐藏文字。原生 PSD 参考可读取原文字和样式。 | 普通字在 Photoshop 编辑正文与字体后仍可保存重开。艺术字移动和隐藏时外观保持。任一活跃分支内同一文字只有一套可见像素。 |

同一尺寸、外观一致且来源证据充分时，重复按钮可共享皮肤资产。文案、状态、位移、父级和层序归实例。包含完整立绘的插画按设计用途作为一片保留，避免把头发、武器或装饰误判成独立按钮。每个页底可有若干不同职责的层，例如场景背景、压暗蒙层和弹窗背景。

## 备选技术与取舍

| 路线 | 可验证能力 | 采用条件 |
| --- | --- | --- |
| 现有 Rust 原图取样、人工轮廓与轻量几何方法 | 矩形、多环、可见核心和精确像素证据稳定。可为纯色、规则渐变提供可控修补。 | 作为离线基线及异常兜底。仅用于证据覆盖的部分。 |
| 检测／视觉语义提议，配合局部 SAM 2 掩膜候选 | 分割组件可利用框、点及区域提示给出目标轮廓候选。相似边框、极小图标、辉光仍需 UI 专项对照。 | 用同一份人工标注和硬边基线比较轮廓、透明边与操作耗时。SAM 2 输出先作蒙版提议，软边估计独立处理。 [Meta SAM 2](https://github.com/facebookresearch/sam2) |
| Windows OCR、PP-OCR 与 Tesseract | Windows `OcrEngine` 按设备可用语言返回行／词及位置。PaddleOCR 于 2026-06-11 随 v3.7.0 发布 PP-OCRv6。比较轻量 v5、v6 和 Tesseract 的实际出包与运行成本。 | Windows OCR 作为 P0 本地基线。P2 固定模型与字表，先测本机可部署性，再比较简中、英文、关键金额、描边小字及人工复核耗时。供应商基准单列，只以本项目留出集结果决定默认引擎。 [Microsoft OcrEngine](https://learn.microsoft.com/en-us/uwp/api/windows.media.ocr.ocrengine) · [PaddleOCR 发布记录](https://github.com/PaddlePaddle/PaddleOCR/releases/tag/v3.7.0) · [官方流水线](https://www.paddleocr.ai/main/en/version3.x/pipeline_usage/OCR.html) · [Tesseract 命令文档](https://tesseract-ocr.github.io/tessdoc/Command-Line-Usage.html) |
| 受限补洞，按需对照 LaMa 类方法及已有图生图通道 | 可比较洞内残余、纹理和接缝。输出仅在授权擦除域合回原面板，域外从输入锁定。 | 大面积补洞与多层模型作为后续升级项。使用有真值的遮挡样本定量，真实无底稿样本靠证据与审核。 [LaMa 论文](https://openaccess.thecvf.com/content/WACV2022/html/Suvorov_Resolution-Robust_Large_Mask_Inpainting_With_Fourier_Convolutions_WACV_2022_paper.html) |
| PS-Tidy CEP 与 Photoshop UXP | 现有 CEP 工作树已有上下文和导包入口。Adobe UXP `Document.createTextLayer` 标注最低 24.2。Photoshop 的原生图层蒙版可单独编辑和重新显示图层像素。 | 先在现有 CEP 验证文字和图层对应。软蒙版在 P2 用原生蒙版重开及单独编辑验收。UXP 用同一工作包和夹具单独评估。 [Adobe Document](https://developer.adobe.com/photoshop/uxp/2022/ps-reference/classes/document) · [Adobe TextItem](https://developer.adobe.com/photoshop/uxp/2022/ps_reference/classes/textitem/) · [Adobe executeAsModal](https://developer.adobe.com/photoshop/uxp/2022/ps_reference/media/executeasmodal/) · [Adobe 图层蒙版](https://helpx.adobe.com/photoshop/using/masking-layers.html) |

## 首屏样本

- `tools/photoshop/Scene Store.psd`。静态文件头为 640 × 1136、RGB、8 位。用已有分层数据与导出的合成图组成同一张图的双路线夹具。优先验收带价签的按钮、图标位置与普通文字。购价内容和字体以打开后的样本为准。
- `tools/photoshop/UGUI Controls Test.psd`。静态文件头为 1440 × 1080、RGB、8 位。用于组树、层序、同名层与控件型嵌套。先在 Photoshop 确认实际有可用真值的角色和蒙版。
- 本地两个 96 × 64 工作稿反复导入以验证旧包及待补项。工程已有首充与 PS 往返的背景材料见 [07 首个可复现样本](07_PS-Tidy与AI-Canvas切图工作包互通.md#3-当前实现及兼容落点)。补一张可自由复现的首充弹窗基准，明确包含全屏底、半透明蒙层、弹窗底、带字按钮和小图标。

第三方示例在本机用于分析。共享或签入样本前核对素材授权，可用结构等价的自制样本替代。截图提取的效果、当前模型服务与 Photoshop 实机兼容性留待实施验收。
