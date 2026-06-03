# Tauri 桌面版任务 3 脚本配置结果

执行日期：2026-06-01

## 变更内容

已在 `package.json` 中新增 Tauri CLI 开发依赖：

- `@tauri-apps/cli`: `^2.11.2`

已新增 npm 脚本：

- `tauri`: `tauri`
- `desktop:dev`: `tauri dev`
- `desktop:build`: `tauri build`

保留原有脚本：

- `dev`
- `build`
- `build:single`
- `preview`
- `test`

## 验证结果

### `npm run tauri -- --version`

结果：通过。

- Tauri CLI：`tauri-cli 2.11.2`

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

单文件产物输出到 `dist-single/index.html`。

### `npm run desktop:build -- --help`

结果：通过。

说明 `desktop:build` 能正确调用本地 Tauri CLI。

### `npm run desktop:build -- --no-bundle`

结果：通过。

该命令执行了 Tauri 的 `beforeBuildCommand`，完成前端生产构建和 Rust release 编译，并跳过安装包打包。产物位置：

- `src-tauri/target/release/long-image-tool.exe`

第一次在沙箱内运行该命令时，Vite 配置加载阶段出现 `spawn EPERM`；已按权限规则在沙箱外重试并通过。

## 未执行项

未直接执行 `npm run desktop:dev`，因为该命令会启动 GUI 桌面窗口，并且当前 `tauri.conf.json` 的 `devUrl` 与 Vite 固定端口对齐会在任务 4 继续处理。任务 4 完成后再进行真实桌面开发窗口验证。

## 结论

任务 3 已完成。团队现在可以通过 npm 脚本调用 Tauri CLI，且现有 Web 版、单文件版和测试脚本均保持可用。
