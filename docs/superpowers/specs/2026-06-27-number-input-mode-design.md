# Number Input Mode Design

**Date:** 2026-06-27
**Status:** Approved

## Overview

Replace the current uniform `el-slider` + `show-input` pattern for numeric settings with a mode that adapts to the value span: narrow spans (≤ 100) use a slider-only with value display; wide spans (> 100) use a number input box only.

## Rule

| Span (max - min) | Component | Step | Value display |
|---|---|---|---|
| ≤ 100 | `el-slider` only | 1 (or keep existing fine step for fractional configs) | Inline `<span>` next to slider |
| > 100 | `el-input-number` only | 1 (or with `:precision` for fractional) | Built-in input display |
| Dynamic | Keep existing `el-slider` + `show-input` | As-is | Built-in |

## Affected Configs

### Slider-only (span ≤ 100, step=1)

| Config | Range | Span |
|---|---|---|
| 模块边框宽度 `moduleBorderWidth` | 0–40 | 40 |
| 列数 `columns` | 1–6 | 5 |
| 图片间距 `imageGap` | 0–100 | 100 |
| 图片圆角 `imageRadius` | 0–80 | 80 |
| 图片边框宽度 `imageBorderWidth` | 1–20 | 19 |
| 头图过渡高度 `headerTransitionHeight` | 8–20 | 12 |
| 尾图过渡高度 `footerTransitionHeight` | 10–100 | 90 |

### Number-input only (span > 100)

| Config | Range | Span |
|---|---|---|
| 页面左边距 `padding.left` | 0–200 | 200 |
| 页面右边距 `padding.right` | 0–200 | 200 |
| 头图与模块间距 `headerModuleGap` | 0–200 | 200 |
| 模块与尾图间距 `moduleFooterGap` | 0–200 | 200 |
| 模块间距 `moduleGap` | 0–200 | 200 |
| 统一圆角 `moduleRadius` | 0–200 | 200 |
| 四角独立圆角 ×4 | 0–200 | 200 |
| 斜切距离 `moduleChamferDistance` | 0–200 | 200 |
| 模块四向内边距 ×4 | 0–200 | 200 |
| 尾部四向内边距 ×4 | 0–200 | 200 |
| 标题高度 `titleHeight` | 32–200 | 168 |
| 标题圆角 `titleRadius` | 0–120 | 120 |
| 标题字号 `titleFontSize` | 12–120 | 108 |
| 图片宽度 `imageWidth` | 120–1200 | 1080 |
| 文本框字号 `fontSize` | 8–200 | 192 |
| 目标文件体积 `targetFileSizeMb` | 1–200 | 199 |

### Unchanged

| Config | Reason |
|---|---|
| 模块顺序 | Dynamic range (1 ~ module count) |
| 尾图缩放比例 `footerImageScale` | Fine step (0.05), fractional values |
| 行裁切比例 `rowCropRatio.ratio` | Fine step (0.05), fractional values |

## Slider Value Display Pattern

```html
<div style="display:flex;align-items:center;gap:8px">
  <el-slider style="flex:1" v-model="..." :min="..." :max="..." :step="1" />
  <span style="min-width:3ch;text-align:right;font-variant-numeric:tabular-nums">{{ ... }}</span>
</div>
```

The value span uses `font-variant-numeric: tabular-nums` for stable width as values change.

## Number Input Pattern

```html
<el-input-number
  v-model="..."
  :min="..."
  :max="..."
  :step="1"
  controls-position="right"
/>
```

Uses `controls-position="right"` for consistency with existing usage in row crop panel.

## Implementation

Single file change: [src/components/ControlPanel.vue](../src/components/ControlPanel.vue) — replace each affected `el-slider` with the appropriate new component.
