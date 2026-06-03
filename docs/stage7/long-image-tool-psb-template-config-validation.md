# 长图处理工具阶段 7 PSB 模板配置生成验证记录

验证日期：2026-06-03

关联规划：`docs/stage7/long-image-tool-psb-template-config-plan.md`

## 1. 验证结论

TASK-S7-010 已补齐文档说明和验证记录。Web 构建、单文件构建和桌面构建均已通过；README 已更新为阶段 7 的 PSB 模板配置生成口径，并明确 PSB 图片导出的 MVP 保真边界。

## 2. 构建验证

| 命令 | 结果 | 备注 |
|------|------|------|
| `npm run build` | 通过 | Rolldown 输出第三方包 pure annotation 和 chunk size warning，不影响构建产物 |
| `npm run build:single` | 通过 | 产物生成到 `dist-single/index.html` |
| `npm run desktop:build` | 通过 | 生成 Tauri 桌面 exe、MSI 和 NSIS 安装包 |

桌面构建产物：

- `src-tauri/target/release/long-image-tool.exe`
- `src-tauri/target/release/bundle/msi/Long Image Tool_0.0.0_x64_en-US.msi`
- `src-tauri/target/release/bundle/nsis/Long Image Tool_0.0.0_x64-setup.exe`

说明：首次并行执行多个构建命令时，`npm run build` 曾出现 `EPERM` 删除 `dist/assets` 的错误，原因是 `npm run desktop:build` 内部也会触发前端构建并同时清理 `dist`。随后单独重跑 `npm run build` 已通过，因此该问题判定为并行构建目录竞争，不是阶段 7 功能或发布链路失败。

## 3. 回归测试

| 命令 | 结果 |
|------|------|
| `npm run test` | 45 个前端测试通过 |
| `cargo test` in `psb-forge` | 44 个库测试和 2 个二进制测试通过 |
| `cargo test` in `src-tauri` | 5 个测试通过 |

## 4. 文档更新范围

- README 功能概览已从“PSB/PSD 结构解析”更新为“PSB 模板配置生成”。
- README 核心实现已补充 `parse_psb`、`export_psb_layer_image`、图层名称匹配、配置 patch 应用和失败保留策略。
- README 已明确普通 raster 图层、可见 group 基础合成、透明 PNG 的支持范围。
- README 已明确不承诺完整还原混合模式、蒙版、调整图层、智能对象、文字渲染和复杂图层效果。
- README 已说明该能力限定桌面端，Web/单文件构建不包含 PSB 模板生成入口。

## 5. 当前 MVP 边界

- 可导出并应用的图片范围：头图、尾图、模块标题饰图。
- 图片来源：普通 raster 图层或可见 group 的基础 alpha 合成。
- 不支持完整 Photoshop 渲染保真。
- 不把 PSB 图层转换为活动图素材 `ImageItem`。
- 不从 PSB 推导模块标题。
- 解析失败、图层缺失、图片导出失败或字段无法可靠推导时，保留当前工作区值。

