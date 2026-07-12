<script setup lang="ts">
import { Download, Edit, Refresh, RefreshLeft, Setting } from '@element-plus/icons-vue'
import { useWorkspaceContext } from '../contexts/workspaceContext'

const {
  activeExportController,
  appliedFormatLabel,
  cancelExport,
  canvasElementStyle,
  canvasViewportStyle,
  editingTextBox,
  editingTextBoxId,
  editorOverlayStyle,
  editorText,
  editorTextareaRef,
  estimatedCanvasHeight,
  estimatedCanvasWidth,
  estimatedLayoutRows,
  exportConfigFile,
  exportLongImage,
  handleEditorBlur,
  handleEditorCancel,
  handleTextBoxMovePointerDown,
  handleTextBoxResizePointerDown,
  handleUndo,
  hasRenderablePreview,
  imageCount,
  isConfigExporting,
  isExporting,
  moduleCount,
  openFontManagerDialog,
  previewCanvas,
  previewScale,
  progress,
  resetWorkspace,
  store,
  textToolActive,
} = useWorkspaceContext()
</script>

<template>
  <section class="workspace">
    <header class="workspace-toolbar">
      <div class="workspace-summary">
        <p class="toolbar-kicker">布局尺寸</p>
        <strong>{{ estimatedCanvasWidth }} × {{ estimatedCanvasHeight }} px</strong>
      </div>
      <div class="toolbar-actions">
        <div class="preview-zoom" aria-label="预览缩放">
          <span>{{ Math.round(previewScale * 100) }}%</span>
          <el-slider v-model="previewScale" :min="0.1" :max="5" :step="0.05" />
          <button
            class="preview-zoom__reset"
            type="button"
            title="重置缩放到 100%"
            aria-label="重置缩放到 100%"
            :disabled="previewScale === 1"
            @click="previewScale = 1"
          >
            <el-icon><Refresh /></el-icon>
          </button>
        </div>
        <el-button :icon="Setting" @click="openFontManagerDialog">字体管理</el-button>
        <el-button :icon="Edit" :type="textToolActive ? 'primary' : 'default'" @click="textToolActive = !textToolActive">
          {{ textToolActive ? '点击画布放置' : '文本框' }}
        </el-button>
        <el-button :icon="RefreshLeft" :disabled="!store.canUndo()" @click="handleUndo">撤回</el-button>
        <el-button :icon="Refresh" @click="resetWorkspace">重置</el-button>
        <el-button :icon="Download" :loading="isConfigExporting" :disabled="isExporting" @click="exportConfigFile">
          导出配置文件
        </el-button>
        <el-button v-if="isExporting && activeExportController" type="danger" plain @click="cancelExport">
          取消导出
        </el-button>
        <el-button v-else class="toolbar-actions__export-btn" type="success" :icon="Download" :loading="isExporting" @click="exportLongImage">
          导出 {{ appliedFormatLabel }}
        </el-button>
      </div>
    </header>

    <section class="preview-stage" :class="{ 'text-tool-active': textToolActive }">
      <div v-if="hasRenderablePreview" class="canvas-preview" :style="canvasViewportStyle">
        <canvas
          ref="previewCanvas"
          class="canvas-preview__surface"
          :style="canvasElementStyle"
          aria-label="长图 Canvas 预览"
        />
        <div v-if="editingTextBoxId && editingTextBox" class="canvas-textarea-overlay" :style="editorOverlayStyle">
          <div class="canvas-textarea-overlay__frame">
            <div
              class="canvas-textarea-overlay__move-handle"
              aria-label="拖动文本框"
              role="button"
              @pointerdown="handleTextBoxMovePointerDown"
            />
            <textarea
              ref="editorTextareaRef"
              v-model="editorText"
              class="canvas-textarea-overlay__input"
              @blur="handleEditorBlur"
              @keydown.escape.prevent="handleEditorCancel"
            />
            <span class="canvas-textarea-overlay__resize-handle is-e" @pointerdown="handleTextBoxResizePointerDown('e', $event)" />
            <span class="canvas-textarea-overlay__resize-handle is-w" @pointerdown="handleTextBoxResizePointerDown('w', $event)" />
          </div>
        </div>
      </div>
      <el-empty v-if="!hasRenderablePreview" class="preview-empty" description="导入模板或素材后生成预览" :image-size="96" />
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
</template>
