# 贡献指南

欢迎通过 GitHub Issue 反馈问题或提出改进建议。提交前请先查看[使用说明](docs/使用说明.md)，并检查是否已有相关 Issue。

## 环境准备

- Node.js 24.15 或更新的 24.x 版本；其他受支持版本见 `package.json` 的 `engines`。
- Python 3，用于生成安装包。
- 打包时需要 AI Canvas 源码目录，且该目录已安装 Node.js 依赖，以运行宿主校验器。

在仓库根目录安装开发依赖并运行测试：

```sh
npm ci
npm test
```

## 修改与验证

- 根据[目录约定](docs/开发与发布.md)修改文件，保持插件清单和入口位于仓库根目录。
- 修改 `ui.js` 后重新计算其 SHA-256，并同步更新 `manifest.json` 的 `ui.integrity`。
- 对行为变化补充或更新适当的测试，运行 `npm test`。
- 更新用户可见行为时同步修改[使用说明](docs/使用说明.md)。
- 需要更新安装包时，在 Windows 双击 `一键打包.cmd`，或在仓库根目录运行 `python scripts/package.py "<AI Canvas 源码目录>"`；脚本先执行宿主校验，再输出到 `packages/`。
- 涉及 AI Canvas 桌面能力、模型调用或 Photoshop 工作包的变更，还需在对应环境进行实机验证，并在提交说明中记录结果。

反馈问题时，请提供宿主和插件版本、复现步骤、预期结果与实际结果。上传截图或日志前请移除密钥、私人图片和敏感路径。

## 许可

请保留现有来源和[上游许可原文](docs/licenses/AI-Canvas-Tauri-LICENSE.txt)。独立插件的许可及再授权方式尚待版权方确认；请勿在未经确认时为其添加新的开源许可证声明。
