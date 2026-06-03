# Tauri 桌面版任务 4 连接配置结果

执行日期：2026-06-01

## 变更内容

已在 `vite.config.ts` 中固定 Vite 开发服务端口：

- `server.port`: `1420`
- `server.strictPort`: `true`

`src-tauri/tauri.conf.json` 中已有如下配置，本次无需修改：

- `build.devUrl`: `http://localhost:1420`
- `build.beforeDevCommand`: `npm run dev`
- `build.beforeBuildCommand`: `npm run build`
- `build.frontendDist`: `../dist`

## 问题原因

Tauri 开发模式会先执行 `beforeDevCommand`，再等待 `devUrl` 可访问。此前 Vite 使用默认端口 `5173` 启动，而 Tauri 等待的是 `1420`，因此会持续输出等待 `http://localhost:1420/` 的提示。

## 验证结果

### `npm run test`

结果：通过。

- Test Files：`6 passed`
- Tests：`23 passed`

### `npm run build`

结果：通过。

### `npm run build:single`

结果：通过。

### Vite 开发端口探针

结果：通过。

临时启动 `npm run dev` 后，Vite 输出：

- `Local: http://localhost:1420/`

说明 Tauri 的 `devUrl` 和 Vite 实际开发服务端口已对齐。

## 2026-06-02 复核

再次确认当前配置：

- `vite.config.ts` 已固定 `server.port` 为 `1420`，并开启 `server.strictPort`。
- `src-tauri/tauri.conf.json` 的 `build.devUrl` 为 `http://localhost:1420`。
- `src-tauri/tauri.conf.json` 的 `build.frontendDist` 为 `../dist`。

复核验证结果：

- `npm run test`：通过，`6 passed`、`23 passed`。
- `npm run build`：通过，生产产物输出到 `dist/`。
- `npm run build:single`：通过，单文件产物输出到 `dist-single/index.html`。
- `npm run desktop:build -- --no-bundle`：通过，已完成 Tauri 生产构建链路，产物为 `src-tauri/target/release/long-image-tool.exe`。

## 结论

任务 4 已完成。后续执行 `npm run desktop:dev` 时，Tauri 不应再因 Vite 跑在 `5173` 而持续等待 `1420`。
