# AI Canvas · UI 切图再生

在 AI Canvas 桌面端识别整页 UI、校对图文选区、按需再生裁片，并导出素材 ZIP 或可在 Photoshop 中还原图层的工作包。

## 安装

1. 下载本仓库的 [`ui-slice.zip`](ui-slice.zip) 并解压。
2. 在 AI Canvas「设置 → 插件」中选择解压出的 `ui-slice` 文件夹并启用插件。
3. 在图片节点工具栏打开「UI 切图再生」。操作详见[使用说明](使用说明.md)。

需要 AI Canvas 桌面版 0.11.12 或更新版本，并提供 `image.uiSlice` 能力。图文工作包、生成历史和自定义文件名取决于宿主支持。Photoshop 工作包可用 PS-Tidy 0.8.2 导入。

## 测试与打包

在本仓库根目录用 Node.js 24.15+（24.x）运行：

```sh
npm ci
npm test
```

使用 Python 3 和已安装 Node.js 依赖的 AI Canvas 源码目录重建安装包：

```sh
python package.py "<AI Canvas 源码目录>"
```

脚本调用宿主的 `scripts/plugin-dev.mjs` 检查清单、入口和界面摘要，通过后才更新 `ui-slice.zip`。测试依赖不随安装包分发。
