<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import {
  ArrowDown,
  ArrowUp,
  Box,
  Download,
  FolderOpened,
  Histogram,
  MagicStick,
  Picture,
  Refresh,
  Setting,
  UploadFilled,
} from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import { useWorkspaceStore } from './stores/workspace'
import { assessCanvasExportRisk, exportCanvasToFile } from './utils/canvasExport'
import { renderLongImageToCanvas } from './utils/canvasRenderer'
import type { ImportSlot } from './types/workspace'

const store = useWorkspaceStore()
const {
  appliedSettings,
  assetStats,
  errors,
  estimatedCanvasWidth,
  estimatedCanvasHeight,
  estimatedLayoutRows,
  imageCount,
  imports,
  longImageLayout,
  moduleCount,
  modules,
  moduleDecorationImage,
  progress,
  settings,
  hasPendingSettings,
} = storeToRefs(store)

const importCards: Array<{
  slot: ImportSlot
  title: string
  description: string
  accept?: string
  directory?: boolean
}> = [
  {
    slot: 'header',
    title: '头部模板',
    description: '导入长图顶部固定模板图',
    accept: 'image/*',
  },
  {
    slot: 'footer',
    title: '尾部模板',
    description: '导入长图底部固定模板图',
    accept: 'image/*',
  },
  {
    slot: 'assetsFolder',
    title: '素材文件夹',
    description: '按模块文件夹组织活动图片',
    accept: 'image/*',
    directory: true,
  },
  {
    slot: 'assetsArchive',
    title: '素材 ZIP',
    description: '支持 ZIP，其他格式会提示转换',
    accept: '.zip,.7z,.rar,.tar,.gz,.tgz,application/zip',
  },
  {
    slot: 'config',
    title: '历史配置',
    description: '可选，恢复头尾图和样式配置',
    accept: '.json,application/json',
  },
]

const formatLabel = computed(() => settings.value.exportFormat.toUpperCase())
const appliedFormatLabel = computed(() => appliedSettings.value.exportFormat.toUpperCase())
const estimatedMegaPixels = computed(() =>
  assetStats.value ? (assetStats.value.estimatedPixels / 1_000_000).toFixed(2) : '0.00',
)
const rowCropRatioText = ref(formatRowCropRatios(settings.value.rowCropRatios))
const previewScale = ref(0.58)
const previewCanvas = ref<HTMLCanvasElement | null>(null)
const isExporting = ref(false)
const isConfigExporting = ref(false)
const hasRenderablePreview = computed(() => estimatedCanvasWidth.value > 0 && estimatedCanvasHeight.value > 0)
const renderSignature = computed(() =>
  JSON.stringify({
    layout: longImageLayout.value,
    settings: appliedSettings.value,
  }),
)
const canvasViewportStyle = computed(() => ({
  width: `${Math.max(1, estimatedCanvasWidth.value * previewScale.value)}px`,
  height: `${Math.max(1, estimatedCanvasHeight.value * previewScale.value)}px`,
}))
const canvasElementStyle = computed(() => ({
  width: `${estimatedCanvasWidth.value}px`,
  height: `${estimatedCanvasHeight.value}px`,
  transform: `scale(${previewScale.value})`,
}))

let activeRenderController: AbortController | null = null
let renderSequence = 0

watch(
  () => settings.value.rowCropRatios,
  (value) => {
    rowCropRatioText.value = formatRowCropRatios(value)
  },
  { deep: true },
)

watch(
  renderSignature,
  () => {
    void renderPreview()
  },
  { flush: 'post' },
)

onBeforeUnmount(() => {
  activeRenderController?.abort()
})

async function handleFileChange(event: Event, slot: ImportSlot) {
  const input = event.target as HTMLInputElement
  try {
    await store.recordImport(slot, input.files)
  } finally {
    input.value = ''
  }
}

async function handleDecorationFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  try {
    await store.importModuleDecorationImage(input.files)
  } finally {
    input.value = ''
  }
}

function applySettings() {
  store.applySettings()
  ElMessage.success('配置已应用到 Canvas 预览')
}

function formatRowCropRatios(ratios: Record<string, number>) {
  return Object.entries(ratios)
    .filter(([, value]) => Number.isFinite(value) && value > 0)
    .sort(([firstRow], [secondRow]) => Number(firstRow) - Number(secondRow))
    .map(([row, ratio]) => `${row}:${ratio}`)
    .join(', ')
}

function updateRowCropRatios(value: string) {
  rowCropRatioText.value = value
  const trimmedValue = value.trim()
  if (!trimmedValue) {
    settings.value.rowCropRatios = {}
    return
  }

  const nextRatios: Record<string, number> = {}
  const tokens = trimmedValue
    .split(/[\n,，]+/)
    .map((item) => item.trim())
    .filter(Boolean)

  for (const token of tokens) {
    const match = token.match(/^(\d+)\s*[:=：]\s*(\d+(?:\.\d+)?)$/)
    if (!match) {
      ElMessage.warning('行级裁剪比例格式示例：1:0.75, 2:0.6')
      return
    }

    const rowNumber = Number(match[1])
    const ratio = Number(match[2])
    if (!Number.isInteger(rowNumber) || rowNumber < 1 || !Number.isFinite(ratio) || ratio <= 0) {
      ElMessage.warning('行号需大于 0，裁剪比例需大于 0')
      return
    }

    nextRatios[String(rowNumber)] = ratio
  }

  settings.value.rowCropRatios = nextRatios
}

async function renderPreview() {
  activeRenderController?.abort()
  const controller = new AbortController()
  activeRenderController = controller
  const currentSequence = renderSequence + 1
  renderSequence = currentSequence
  await nextTick()

  if (!previewCanvas.value || !hasRenderablePreview.value) {
    return
  }

  try {
    store.updateRenderProgress(4, '正在初始化 Canvas 预览')
    await renderLongImageToCanvas(previewCanvas.value, longImageLayout.value, appliedSettings.value, {
      signal: controller.signal,
      batchSize: 8,
      onProgress: (percent, message) => store.updateRenderProgress(percent, message),
    })

    if (currentSequence === renderSequence && !controller.signal.aborted) {
      store.completeRender(`Canvas 预览已更新：${estimatedCanvasWidth.value} × ${estimatedCanvasHeight.value}px`)
    }
  } catch (error) {
    if (controller.signal.aborted) {
      return
    }
    store.failRender(error instanceof Error ? error.message : 'Canvas 预览渲染失败')
  }
}

async function exportLongImage() {
  if (isExporting.value) {
    return
  }

  if (!previewCanvas.value || !hasRenderablePreview.value) {
    ElMessage.warning('请先导入头尾模板和素材，生成预览后再导出')
    return
  }

  try {
    isExporting.value = true
    const initialRisk = assessCanvasExportRisk(previewCanvas.value)
    if (initialRisk.level === 'blocked') {
      store.failRender(initialRisk.message)
      ElMessage.error(initialRisk.message)
      return
    }

    activeRenderController?.abort()
    await nextTick()
    store.updateRenderProgress(8, '正在准备导出画布')
    await renderLongImageToCanvas(previewCanvas.value, longImageLayout.value, appliedSettings.value, {
      batchSize: 10,
      onProgress: (percent, message) => store.updateRenderProgress(Math.min(88, percent), message),
    })

    const risk = assessCanvasExportRisk(previewCanvas.value)
    if (risk.level === 'blocked') {
      store.failRender(risk.message)
      ElMessage.error(risk.message)
      return
    }

    if (risk.level === 'warning') {
      ElMessage.warning(risk.message)
    }

    store.updateRenderProgress(92, `正在生成 ${appliedSettings.value.exportFormat.toUpperCase()} 文件`)
    const result = await exportCanvasToFile(previewCanvas.value, {
      format: appliedSettings.value.exportFormat,
      fileName: appliedSettings.value.exportFileName,
      jpegQuality: appliedSettings.value.jpegQuality,
    })
    const fileSize = (result.size / 1024 / 1024).toFixed(2)
    store.completeRender(`导出完成：${result.fileName}（${fileSize} MB）`)
    ElMessage.success(`已导出 ${result.fileName}`)
  } catch (error) {
    const message = error instanceof Error ? error.message : '长图导出失败'
    store.failRender(message)
    ElMessage.error(message)
  } finally {
    isExporting.value = false
  }
}

async function exportConfigFile() {
  if (isConfigExporting.value) {
    return
  }

  try {
    isConfigExporting.value = true
    await store.exportWorkspaceConfig()
    ElMessage.success('配置文件已导出')
  } catch (error) {
    const message = error instanceof Error ? error.message : '配置文件导出失败'
    store.failRender(message)
    ElMessage.error(message)
  } finally {
    isConfigExporting.value = false
  }
}
</script>

<template>
  <el-config-provider size="default">
    <main class="app-shell">
      <aside class="control-panel" aria-label="长图配置面板">
        <section class="panel-header">
          <div>
            <p class="eyebrow">Long Image Tool</p>
            <h1>长图处理工具</h1>
          </div>
          <el-tag type="success" effect="light">阶段八</el-tag>
        </section>

        <el-scrollbar class="panel-scroll">
          <section class="section-block">
            <div class="section-title">
              <el-icon><UploadFilled /></el-icon>
              <h2>导入</h2>
            </div>
            <div class="import-grid">
              <label
                v-for="item in importCards"
                :key="item.slot"
                class="import-card"
                :class="{ 'is-ready': imports[item.slot] }"
              >
                <input
                  class="sr-only"
                  type="file"
                  :accept="item.accept"
                  :multiple="item.slot === 'assetsFolder'"
                  :webkitdirectory="item.directory ? '' : undefined"
                  @change="handleFileChange($event, item.slot)"
                />
                <span class="import-card__icon">
                  <el-icon v-if="item.slot === 'assetsFolder'"><FolderOpened /></el-icon>
                  <el-icon v-else-if="item.slot === 'assetsArchive'"><Box /></el-icon>
                  <el-icon v-else><Picture /></el-icon>
                </span>
                <span>
                  <strong>{{ item.title }}</strong>
                  <small>{{ imports[item.slot]?.name || item.description }}</small>
                </span>
              </label>
            </div>
            <el-alert
              v-if="errors.length > 0"
              class="inline-alert"
              type="warning"
              :closable="false"
              show-icon
              :title="errors[0]"
            />
          </section>

          <section class="section-block">
            <div class="section-title">
              <el-icon><Histogram /></el-icon>
              <h2>导入统计</h2>
            </div>
            <div class="stats-list">
              <span>总文件 <strong>{{ assetStats?.totalFiles ?? 0 }}</strong></span>
              <span>有效图片 <strong>{{ assetStats?.imageFiles ?? 0 }}</strong></span>
              <span>已忽略 <strong>{{ assetStats?.ignoredFiles ?? 0 }}</strong></span>
              <span>估算像素 <strong>{{ estimatedMegaPixels }} MP</strong></span>
            </div>
          </section>

          <section class="section-block">
            <div class="section-title">
              <el-icon><FolderOpened /></el-icon>
              <h2>模块管理</h2>
            </div>
            <div v-if="modules.length > 0" class="module-list">
              <div v-for="moduleItem in modules" :key="moduleItem.id" class="module-editor">
                <div class="module-editor__order">
                  <el-form label-position="top">
                    <el-form-item label="顺序">
                      <el-input-number
                        :model-value="moduleItem.order"
                        :min="1"
                        :max="modules.length"
                        controls-position="right"
                        @change="(value) => store.updateModuleOrder(moduleItem.id, Number(value))"
                      />
                    </el-form-item>
                  </el-form>
                </div>
                <div class="module-editor__main">
                  <el-form label-position="top">
                    <el-form-item label="模块名称">
                      <el-input
                        :model-value="moduleItem.title"
                        :placeholder="moduleItem.sourceName"
                        @input="(value) => store.updateModuleTitle(moduleItem.id, value)"
                      />
                    </el-form-item>
                  </el-form>
                  <p>{{ moduleItem.sourceName }} · {{ moduleItem.images.length }} 张图片 · 图片顺序按文件名自动排序</p>
                </div>
                <div class="module-editor__actions">
                  <el-button
                    :icon="ArrowUp"
                    :disabled="moduleItem.order === 1"
                    circle
                    aria-label="上移模块"
                    @click="store.moveModule(moduleItem.id, 'up')"
                  />
                  <el-button
                    :icon="ArrowDown"
                    :disabled="moduleItem.order === modules.length"
                    circle
                    aria-label="下移模块"
                    @click="store.moveModule(moduleItem.id, 'down')"
                  />
                </div>
              </div>
            </div>
            <el-empty v-else description="导入素材后可编辑模块名称和顺序" :image-size="64" />
          </section>

          <section class="section-block">
            <div class="section-title">
              <el-icon><Setting /></el-icon>
              <h2>页面配置</h2>
            </div>
            <el-form label-position="top" class="settings-form">
              <el-form-item label="页面背景色">
                <el-color-picker v-model="settings.backgroundColor" show-alpha />
              </el-form-item>
              <div class="form-grid">
                <el-form-item label="上边距">
                  <el-input-number v-model="settings.padding.top" :min="0" :step="4" controls-position="right" />
                </el-form-item>
                <el-form-item label="右边距">
                  <el-input-number v-model="settings.padding.right" :min="0" :step="4" controls-position="right" />
                </el-form-item>
                <el-form-item label="下边距">
                  <el-input-number v-model="settings.padding.bottom" :min="0" :step="4" controls-position="right" />
                </el-form-item>
                <el-form-item label="左边距">
                  <el-input-number v-model="settings.padding.left" :min="0" :step="4" controls-position="right" />
                </el-form-item>
              </div>
            </el-form>
          </section>

          <section class="section-block">
            <div class="section-title">
              <el-icon><MagicStick /></el-icon>
              <h2>模块配置</h2>
            </div>
            <el-form label-position="top" class="settings-form">
              <div class="form-grid">
                <el-form-item label="模块间距">
                  <el-input-number v-model="settings.moduleGap" :min="0" :step="4" controls-position="right" />
                </el-form-item>
                <el-form-item label="模块圆角">
                  <el-input-number v-model="settings.moduleRadius" :min="0" :step="2" controls-position="right" />
                </el-form-item>
              </div>
              <el-form-item label="模块背景色">
                <el-color-picker v-model="settings.moduleBackgroundColor" show-alpha />
              </el-form-item>
              <div class="form-grid">
                <el-form-item label="模块上内边距">
                  <el-input-number v-model="settings.modulePadding.top" :min="0" :step="4" controls-position="right" />
                </el-form-item>
                <el-form-item label="模块右内边距">
                  <el-input-number v-model="settings.modulePadding.right" :min="0" :step="4" controls-position="right" />
                </el-form-item>
                <el-form-item label="模块下内边距">
                  <el-input-number v-model="settings.modulePadding.bottom" :min="0" :step="4" controls-position="right" />
                </el-form-item>
                <el-form-item label="模块左内边距">
                  <el-input-number v-model="settings.modulePadding.left" :min="0" :step="4" controls-position="right" />
                </el-form-item>
              </div>
              <label class="decoration-upload" :class="{ 'is-ready': moduleDecorationImage }">
                <input class="sr-only" type="file" accept="image/*" @change="handleDecorationFileChange" />
                <span class="import-card__icon">
                  <el-icon><Picture /></el-icon>
                </span>
                <span>
                  <strong>模块头部装饰图</strong>
                  <small>{{ moduleDecorationImage?.name || '所有模块共用，等比完整显示' }}</small>
                </span>
              </label>
            </el-form>
          </section>

          <section class="section-block">
            <div class="section-title">
              <el-icon><Setting /></el-icon>
              <h2>标题配置</h2>
            </div>
            <el-form label-position="top" class="settings-form">
              <div class="form-grid">
                <el-form-item label="标题高度">
                  <el-input-number v-model="settings.titleHeight" :min="32" :step="4" controls-position="right" />
                </el-form-item>
                <el-form-item label="标题圆角">
                  <el-input-number v-model="settings.titleRadius" :min="0" :step="2" controls-position="right" />
                </el-form-item>
                <el-form-item label="标题字号">
                  <el-input-number v-model="settings.titleFontSize" :min="12" :step="1" controls-position="right" />
                </el-form-item>
              </div>
              <el-form-item label="标题字体">
                <el-input v-model="settings.titleFontFamily" />
              </el-form-item>
              <div class="form-grid">
                <el-form-item label="标题颜色">
                  <el-color-picker v-model="settings.titleColor" show-alpha />
                </el-form-item>
                <el-form-item label="标题背景色">
                  <el-color-picker v-model="settings.titleBackgroundColor" show-alpha />
                </el-form-item>
              </div>
            </el-form>
          </section>

          <section class="section-block">
            <div class="section-title">
              <el-icon><Picture /></el-icon>
              <h2>图片配置</h2>
            </div>
            <el-form label-position="top" class="settings-form">
              <div class="form-grid">
                <el-form-item label="列数">
                  <el-input-number v-model="settings.columns" :min="1" :max="6" controls-position="right" />
                </el-form-item>
                <el-form-item label="图片宽度">
                  <el-input-number v-model="settings.imageWidth" :min="120" :step="20" controls-position="right" />
                </el-form-item>
                <el-form-item label="图片间距">
                  <el-input-number v-model="settings.imageGap" :min="0" :step="2" controls-position="right" />
                </el-form-item>
                <el-form-item label="图片圆角">
                  <el-input-number v-model="settings.imageRadius" :min="0" :step="2" controls-position="right" />
                </el-form-item>
              </div>
              <el-form-item label="行级裁剪比例">
                <el-input
                  v-model="rowCropRatioText"
                  placeholder="例如：1:0.75, 2:0.6"
                  clearable
                  @change="updateRowCropRatios"
                  @clear="updateRowCropRatios('')"
                />
              </el-form-item>
            </el-form>
          </section>

          <section class="section-block">
            <div class="section-title">
              <el-icon><Download /></el-icon>
              <h2>导出</h2>
            </div>
            <el-form label-position="top" class="settings-form">
              <el-form-item label="导出格式">
                <el-segmented v-model="settings.exportFormat" :options="['png', 'jpg']" />
              </el-form-item>
              <el-form-item v-if="settings.exportFormat === 'jpg'" label="JPG 图片质量">
                <el-slider v-model="settings.jpegQuality" :min="0.5" :max="1" :step="0.01" />
              </el-form-item>
              <el-form-item label="导出文件名">
                <el-input v-model="settings.exportFileName" placeholder="activity-long-image" />
              </el-form-item>
              <el-form-item label="配置文件名">
                <el-input v-model="settings.configExportFileName" placeholder="long-image-config" />
              </el-form-item>
              <el-button class="wide-action" :icon="Download" :loading="isConfigExporting" @click="exportConfigFile">
                导出配置文件
              </el-button>
            </el-form>
          </section>
        </el-scrollbar>
      </aside>

      <section class="workspace">
        <header class="workspace-toolbar">
          <div>
            <p class="toolbar-kicker">布局尺寸</p>
            <strong>{{ estimatedCanvasWidth }} × {{ estimatedCanvasHeight }} px</strong>
          </div>
          <div class="toolbar-actions">
            <div class="preview-zoom" aria-label="预览缩放">
              <span>{{ Math.round(previewScale * 100) }}%</span>
              <el-slider v-model="previewScale" :min="0.25" :max="1" :step="0.05" />
            </div>
            <el-tag v-if="hasPendingSettings" type="warning" effect="light">有未应用配置</el-tag>
            <el-button :icon="Refresh" @click="store.resetSettings()">重置</el-button>
            <el-button type="primary" :icon="Setting" @click="applySettings">应用配置</el-button>
            <el-button type="success" :icon="Download" :loading="isExporting" @click="exportLongImage">
              导出 {{ appliedFormatLabel }}
            </el-button>
          </div>
        </header>

        <section class="preview-stage" :style="{ backgroundColor: appliedSettings.backgroundColor }">
          <div v-if="hasRenderablePreview" class="canvas-preview" :style="canvasViewportStyle">
            <canvas
              ref="previewCanvas"
              class="canvas-preview__surface"
              :style="canvasElementStyle"
              aria-label="长图 Canvas 预览"
            />
          </div>
          <el-empty v-else class="preview-empty" description="导入头尾模板和素材后生成 Canvas 预览" :image-size="96" />
        </section>

        <footer class="status-bar">
          <div class="stat-group">
            <span>模块 {{ moduleCount }}</span>
            <span>图片 {{ imageCount }}</span>
            <span>布局行 {{ estimatedLayoutRows }}</span>
            <span>{{ progress.message }}</span>
          </div>
          <el-progress :percentage="progress.percent" :stroke-width="8" :show-text="false" />
        </footer>
      </section>
    </main>
  </el-config-provider>
</template>
