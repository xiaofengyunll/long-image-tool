# Tauri 桌面版任务 2 初始化结果

执行日期：2026-06-01

## 新增内容

已新增 `src-tauri/` Tauri v2 工程骨架：

- `src-tauri/Cargo.toml`
- `src-tauri/Cargo.lock`
- `src-tauri/build.rs`
- `src-tauri/src/lib.rs`
- `src-tauri/src/main.rs`
- `src-tauri/tauri.conf.json`
- `src-tauri/icons/icon.ico`
- `src-tauri/gen/schemas/*.json`
- `src-tauri/.gitignore`

## 配置摘要

- Rust package：`long-image-tool`
- Rust lib crate：`long_image_tool_lib`
- Tauri 版本：`2`
- `productName`：`Long Image Tool`
- `identifier`：`com.gadget.long-image-tool`
- 主窗口标题：`长图处理工具`
- 生产前端目录：`../dist`
- 开发入口暂设为：`http://localhost:1420`

说明：`devUrl` 和 Vite 固定端口会在任务 4 中继续对齐；`desktop:dev`、`desktop:build` 等 npm 脚本会在任务 3 中补齐。

## 验证结果

### `cargo check`

结果：通过。

首次在沙箱内运行时 Cargo 离线模式找不到 `tauri` crate；已通过联网重试拉取 Tauri v2 依赖。随后因缺少 Windows 资源图标失败一次，补充 `src-tauri/icons/icon.ico` 后再次执行通过。

### `npm run test`

结果：通过。

- Test Files：`6 passed`
- Tests：`23 passed`

### `npm run build`

结果：通过。

仍存在接入前已出现的非阻塞构建警告：

- `node_modules/@vueuse/core/dist/index.js` 中的 `/* #__PURE__ */` 注释位置无法被 Rolldown 解释。
- 部分 chunk 压缩后超过 500 kB。
- 本次构建额外出现 `vite:css-post` 插件耗时提示，不影响构建完成。

## 结论

任务 2 已完成。项目已包含可通过 `cargo check` 的标准 `src-tauri/` 工程结构，可继续执行任务 3“配置 npm 桌面脚本”。
