# Tauri 桌面版任务 5 窗口与应用信息结果

执行日期：2026-06-02

## 变更内容

已在 `src-tauri/tauri.conf.json` 中明确主窗口与图标配置：

- 主窗口 `label`：`main`
- 主窗口标题：`长图处理工具`
- 初始内容宽度：`1280`
- 初始内容高度：`800`
- 最小内容宽度：`1024`
- 最小内容高度：`700`
- 窗口居中：`center: true`
- 允许调整大小：`resizable: true`
- Bundle 图标：`icons/icon.ico`

应用基础信息保持为：

- `productName`：`Long Image Tool`
- `identifier`：`com.gadget.long-image-tool`
- `version`：`0.0.0`

## 验证结果

### `cargo check`

结果：通过。

说明 Tauri 配置与 Rust 工程可被构建脚本正常解析。

### `npm run test`

结果：通过。

- Test Files：`6 passed`
- Tests：`23 passed`

### `npm run build`

结果：通过。

仍存在接入前已知的非阻塞警告：

- `node_modules/@vueuse/core/dist/index.js` 中的 `/* #__PURE__ */` 注释位置无法被 Rolldown 解释。
- 部分 chunk 压缩后超过 500 kB。

### `npm run build:single`

结果：通过。

### `npm run desktop:build -- --no-bundle`

结果：通过。

产物位置：

- `src-tauri/target/release/long-image-tool.exe`

### Release 窗口探针

短暂启动 `src-tauri/target/release/long-image-tool.exe` 后读取窗口信息：

- 主窗口标题：`长图处理工具`
- 主窗口句柄：可用
- 窗口外框尺寸：约 `1296x839`

说明窗口标题已生效，窗口尺寸符合 `1280x800` 内容区加系统边框的预期。探针结束后已关闭该进程。

## 结论

任务 5 已完成。桌面应用基础信息、主窗口标题、尺寸、最小尺寸、可调整大小和占位图标均已配置并通过构建与窗口启动验证。
