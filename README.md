# AI Canvas · UI 切图再生

在 AI Canvas 桌面端识别整页 UI、校对图文选区、按需再生裁片，并导出素材 ZIP 或可在 Photoshop 中还原图层的工作包。

## 安装

需要 AI Canvas 桌面版 0.11.12 或更新版本，并提供 `image.uiSlice` 能力。图文工作包、生成历史和自定义文件名取决于宿主支持；Photoshop 工作包可用 PS-Tidy 0.8.2 导入。

1. 从 [`packages/`](packages/) 下载插件 ZIP 并解压。
2. 在 AI Canvas「设置 → 插件」中选择解压出的 `ui-slice` 文件夹并启用插件。
3. 在图片节点工具栏打开「UI 切图再生」，具体操作见[使用说明](docs/使用说明.md)。

也可以直接在插件设置中选择本仓库根目录。更新插件前请保存打开的草稿。

## 目录结构

```text
├── manifest.json              插件清单和宿主能力声明
├── main.js                    插件工具入口
├── ui.js                      自包含的插件界面
├── 一键打包.cmd               Windows 双击打包
├── packages/                  可直接解压安装的插件包
├── docs/
│   ├── 使用说明.md             操作指南
│   ├── 开发与发布.md           目录约定和发布检查
│   └── licenses/              上游许可原文
├── scripts/package.py         校验并生成安装包
├── tests/                     插件回归测试
├── .github/ISSUE_TEMPLATE/    问题反馈模板
├── CONTRIBUTING.md            贡献指南
└── package.json               开发依赖和测试命令
```

`manifest.json`、`main.js` 和 `ui.js` 保留在根目录，以支持 AI Canvas 直接安装单插件仓库。

## 开发

在本仓库根目录，使用 Node.js 24.15+（24.x）运行：

```sh
npm ci
npm test
```

在 Windows 上双击 `一键打包.cmd`，工具会查找用户目录或磁盘根目录下的 `AI Canvas Tauri/source`；找不到时可输入实际目录。也可设置 `AI_CANVAS_SOURCE` 环境变量，或在仓库根目录手动指定：

```sh
python scripts/package.py "<AI Canvas 源码目录>"
```

需要 Python 3、Node.js 和已安装 Node.js 依赖的 AI Canvas 源码目录。打包脚本先运行宿主校验器，通过后输出 `packages/ui-slice-v<版本号>.zip`；再次打包相同版本时更新该版本的 ZIP，不覆盖其他版本或已有的 `ui-slice.zip`。测试依赖不随安装包分发。详细流程见[贡献指南](CONTRIBUTING.md)和[开发与发布](docs/开发与发布.md)。

## 许可状态

插件包含原 [AI Canvas Tauri](https://github.com/Tenney95/AI-Canvas-tauri) 项目中的代码，[上游许可原文](docs/licenses/AI-Canvas-Tauri-LICENSE.txt)为源码可用许可，并非 OSI 定义的开源许可证。本独立插件的许可及再授权方式仍待版权方确认。
