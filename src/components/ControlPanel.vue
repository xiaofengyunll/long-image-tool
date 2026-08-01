<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  ArrowDown,
  ArrowUp,
  Box,
  Delete,
  Document,
  Download,
  Edit,
  FolderOpened,
  MagicStick,
  Picture,
  Plus,
  Refresh,
  Setting,
  UploadFilled,
} from '@element-plus/icons-vue'
import {
  importCards,
  moduleBorderStyleOptions,
  useWorkspaceContext,
} from '../contexts/workspaceContext'
import type { TextBoxStyle } from '../types/textBox'
import type { ImageItem } from '../types/workspace'
import { isSupportedImageFile, readImageDimensions } from '../utils/fileImport'

const {
  canImportCustomFonts,
  canUseEyeDropper,
  canUsePsbImport,
  centerEditingTextBoxHorizontally,
  centerEditingShapeHorizontally,
  deleteEditingTextBox,
  deleteEditingShape,
  editingShape,
  editingShapeMaxCornerSize,
  editingShapeMaxOffset,
  editingShapeId,
  editingTextBox,
  editingTextBoxId,
  editorText,
  errors,
  formatPsbIssue,
  handleDecorationFileChange,
  handleFileChange,
  handleImportCardClick,
  handlePsbImport,
  handleTextBoxConfigPointerDown,
  imports,
  isExporting,
  isSelectingImport,
  moduleDecorationImage,
  modules,
  pickSettingColor,
  psbImport,
  psbSourceName,
  selectedTitleFontId,
  settings,
  shapeKindOptions,
  store,
  targetFileSizeHelp,
  textBoxFontOptions,
  titleFontOptions,
  unavailableLocalTitleFontCount,
  useDesktopImportPicker,
  updateEditingShape,
  updateEditingTextBox,
} = useWorkspaceContext()

function setEditorText(value: string) {
  editorText.value = value
}

const imageDialogOpen = ref(false)
const imageDialogModuleId = ref<string | null>(null)
const pendingModuleId = ref<string | null>(null)
const draggedImage = ref<{ moduleId: string; index: number } | null>(null)
const imageDialogDraftImages = ref<ImageItem[]>([])
const pendingModuleTitle = ref('')
const activeImageModule = computed(() => {
  const existingModule = modules.value.find((moduleItem) => moduleItem.id === imageDialogModuleId.value)
  if (existingModule) return existingModule
  if (pendingModuleId.value && imageDialogModuleId.value === pendingModuleId.value) {
    return { id: pendingModuleId.value, order: modules.value.length + 1, sourceName: pendingModuleTitle.value, title: pendingModuleTitle.value, images: imageDialogDraftImages.value }
  }
  return null
})
const imageDialogGridStyle = computed(() => ({
  gridTemplateColumns: 'repeat(' + Math.max(1, settings.value.columns) + ', minmax(0, 1fr))',
}))

function openModuleImageDialog(moduleId: string) {
  const moduleItem = modules.value.find((item) => item.id === moduleId)
  imageDialogModuleId.value = moduleId
  imageDialogDraftImages.value = moduleItem ? moduleItem.images.map((image) => ({ ...image })) : []
  imageDialogOpen.value = true
}

function addModule() {
  const moduleOrder = modules.value.length + 1
  const moduleId = `draft-module-${crypto.randomUUID()}`
  pendingModuleId.value = moduleId
  pendingModuleTitle.value = `模块 ${moduleOrder}`
  imageDialogModuleId.value = moduleId
  imageDialogDraftImages.value = []
  imageDialogOpen.value = true
}

function removeModule(moduleId: string) {
  if (store.removeModule(moduleId) && imageDialogModuleId.value === moduleId) {
    imageDialogOpen.value = false
    imageDialogModuleId.value = null
  }
  if (pendingModuleId.value === moduleId) {
    pendingModuleId.value = null
    pendingModuleTitle.value = ''
  }
}

function confirmImageDialog() {
  const moduleId = imageDialogModuleId.value
  if (moduleId && pendingModuleId.value === moduleId) {
    const createdModuleId = store.addModule(pendingModuleTitle.value)
    store.replaceModuleImages(createdModuleId, imageDialogDraftImages.value)
  } else if (moduleId) {
    store.replaceModuleImages(moduleId, imageDialogDraftImages.value)
  }
  pendingModuleId.value = null
  pendingModuleTitle.value = ''
  imageDialogOpen.value = false
}

function releaseUncommittedDraftImages() {
  const isPendingModule = pendingModuleId.value === imageDialogModuleId.value
  const committedImageIds = isPendingModule ? new Set<string>() : new Set(activeImageModule.value?.images.map((image) => image.id) ?? [])
  for (const image of imageDialogDraftImages.value) {
    if (!committedImageIds.has(image.id)) URL.revokeObjectURL(image.objectUrl)
  }
}

function cancelImageDialog() {
  releaseUncommittedDraftImages()
  pendingModuleId.value = null
  pendingModuleTitle.value = ''
  imageDialogOpen.value = false
  imageDialogModuleId.value = null
  imageDialogDraftImages.value = []
}

function openModuleImagePicker(moduleId: string) {
  document.getElementById(`module-image-input-${moduleId}`)?.click()
}

async function createDraftImages(files: FileList | File[] | null) {
  const added: ImageItem[] = []
  if (!files?.length) return added
  for (const file of Array.from(files)) {
    if (!isSupportedImageFile(file)) continue
    const objectUrl = URL.createObjectURL(file)
    try {
      const dimensions = await readImageDimensions(file, objectUrl)
      added.push({
        id: crypto.randomUUID(),
        order: 0,
        name: file.name,
        relativePath: file.name,
        file,
        objectUrl,
        width: dimensions.width,
        height: dimensions.height,
        size: file.size,
      })
    } catch {
      URL.revokeObjectURL(objectUrl)
    }
  }
  return added
}

async function handleModuleImageFiles(moduleId: string, event: Event) {
  const input = event.target as HTMLInputElement
  const added = await createDraftImages(input.files)
  imageDialogDraftImages.value = normalizeDraftImageOrders([...imageDialogDraftImages.value, ...added])
  input.value = ''
}

async function handleActiveModuleImageFiles(event: Event) {
  const moduleId = imageDialogModuleId.value
  if (!moduleId) return
  await handleModuleImageFiles(moduleId, event)
}

function normalizeDraftImageOrders(images: ImageItem[]) {
  return images.map((image, index) => ({ ...image, order: index + 1 }))
}

function removeDraftImage(imageId: string) {
  const committedImageIds = new Set(activeImageModule.value?.images.map((image) => image.id) ?? [])
  const removedImage = imageDialogDraftImages.value.find((image) => image.id === imageId)
  if (removedImage && !committedImageIds.has(removedImage.id)) URL.revokeObjectURL(removedImage.objectUrl)
  imageDialogDraftImages.value = normalizeDraftImageOrders(imageDialogDraftImages.value.filter((image) => image.id !== imageId))
}

function reorderDraftImages(fromIndex: number, toIndex: number) {
  if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= imageDialogDraftImages.value.length || toIndex >= imageDialogDraftImages.value.length) return false
  const images = [...imageDialogDraftImages.value]
  const [moved] = images.splice(fromIndex, 1)
  images.splice(toIndex, 0, moved)
  imageDialogDraftImages.value = normalizeDraftImageOrders(images)
  return true
}

function finishImageDrag() {
  draggedImage.value = null
  document.removeEventListener('pointermove', handleImageDragMove)
  document.removeEventListener('pointerup', finishImageDrag)
  document.removeEventListener('pointercancel', finishImageDrag)
}

function beginImageDrag(event: PointerEvent, moduleId: string, index: number) {
  if ((event.target as HTMLElement).closest('button,input')) return
  event.preventDefault()
  draggedImage.value = { moduleId, index }
  document.addEventListener('pointermove', handleImageDragMove)
  document.addEventListener('pointerup', finishImageDrag, { once: true })
  document.addEventListener('pointercancel', finishImageDrag, { once: true })
}

function beginActiveImageDrag(event: PointerEvent, index: number) {
  const moduleId = activeImageModule.value?.id
  if (!moduleId) return
  beginImageDrag(event, moduleId, index)
}

function handleImageDragMove(event: PointerEvent) {
  const dragged = draggedImage.value
  if (!dragged) return
  const target = document.elementFromPoint(event.clientX, event.clientY)
  const imageItem = target instanceof Element ? target.closest<HTMLElement>('[data-module-image-index]') : null
  if (!imageItem || imageItem.dataset.moduleId !== dragged.moduleId) return
  const index = Number(imageItem.dataset.moduleImageIndex)
  if (!Number.isInteger(index)) return
  moveDraggedImageTo(dragged.moduleId, index)
}

function moveDraggedImageTo(moduleId: string, index: number) {
  const dragged = draggedImage.value
  if (!dragged || dragged.moduleId !== moduleId || dragged.index === index) return
  if (reorderDraftImages(dragged.index, index)) {
    draggedImage.value = { moduleId, index }
  }
}

function moveActiveDraggedImageTo(index: number) {
  const moduleId = activeImageModule.value?.id
  if (!moduleId) return
  moveDraggedImageTo(moduleId, index)
}
</script>

<template>
  <aside class="control-panel" aria-label="长图配置面板" @pointerdown.capture="handleTextBoxConfigPointerDown">
    <section class="panel-header">
      <div>
        <p class="eyebrow">Long Image Tool</p>
        <h1>长图处理工具</h1>
      </div>
    </section>

    <el-scrollbar class="panel-scroll" height="100%">
      <template v-if="!editingTextBoxId && !editingShapeId">
      <section class="section-block">
        <div class="section-title">
          <el-icon><UploadFilled /></el-icon>
          <h2>导入</h2>
        </div>
        <div class="import-grid">
          <template v-if="useDesktopImportPicker">
            <button
              v-for="item in importCards"
              :key="item.slot"
              class="import-card"
              :class="{ 'is-ready': imports[item.slot] }"
              type="button"
              :disabled="isSelectingImport"
              @click="handleImportCardClick(item.slot)"
            >
              <span class="import-card__icon">
                <el-icon v-if="item.slot === 'assetsFolder'"><FolderOpened /></el-icon>
                <el-icon v-else-if="item.slot === 'assetsArchive'"><Box /></el-icon>
                <el-icon v-else><Picture /></el-icon>
              </span>
              <span>
                <strong>{{ item.title }}</strong>
                <small>{{ imports[item.slot]?.name || item.description }}</small>
              </span>
            </button>
          </template>
          <template v-else>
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
          </template>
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

      <section class="section-block psb-section">
        <div class="section-title">
          <el-icon><Document /></el-icon>
          <h2>PSB 解析</h2>
        </div>
        <button
          class="psb-import-card"
          :class="{ 'is-ready': psbImport.status === 'ready', 'is-error': psbImport.status === 'error' }"
          type="button"
          :disabled="!canUsePsbImport"
          @click="handlePsbImport"
        >
          <span class="import-card__icon">
            <el-icon><Document /></el-icon>
          </span>
          <span>
            <strong>PSB 模板配置</strong>
            <small>{{ psbSourceName || (canUsePsbImport ? '打开弹窗生成长图配置' : '桌面端可用') }}</small>
          </span>
          <el-icon v-if="psbImport.isParsing" class="psb-import-card__status"><Refresh /></el-icon>
        </button>
        <p class="psb-boundary">配置生成会直接应用可解析字段，未命中的字段保留当前值。</p>

        <el-alert
          v-if="psbImport.error"
          class="inline-alert"
          type="error"
          :closable="false"
          show-icon
          :title="formatPsbIssue(psbImport.error)"
        />
      </section>

      <section class="section-block">
        <div class="section-title module-section-title">
          <div class="section-title__main">
            <el-icon><FolderOpened /></el-icon>
            <h2>模块管理</h2>
          </div>
          <el-button size="small" plain :icon="Plus" @click="addModule">
            新增模块
          </el-button>
        </div>
        <div v-if="modules.length > 0" class="module-list">
          <div v-for="moduleItem in modules" :key="moduleItem.id" class="module-editor">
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
              <p>{{ moduleItem.sourceName }} · {{ moduleItem.images.length }} 张图片</p>
              <div class="module-editor__toolbar">
                <el-button size="small" plain :icon="Picture" @click="openModuleImageDialog(moduleItem.id)">
                  管理图片顺序
                </el-button>
              </div>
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
              <el-button
                :icon="Delete"
                circle
                aria-label="删除模块"
                @click="removeModule(moduleItem.id)"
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
            <div class="color-picker-field">
              <el-color-picker v-model="settings.backgroundColor" show-alpha />
              <el-button
                v-if="canUseEyeDropper"
                plain
                aria-label="吸取页面背景色"
                @click="pickSettingColor('backgroundColor')"
              >
                吸取颜色
              </el-button>
            </div>
          </el-form-item>
          <div class="form-grid">
            <el-form-item label="页面左边距">
              <el-input-number v-model="settings.padding.left" :min="0" :max="200" :step="1" controls-position="right" />
            </el-form-item>
            <el-form-item label="页面右边距">
              <el-input-number v-model="settings.padding.right" :min="0" :max="200" :step="1" controls-position="right" />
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
            <el-form-item label="头图与模块间距">
              <el-input-number v-model="settings.headerModuleGap" :min="0" :max="200" :step="1" controls-position="right" />
            </el-form-item>
            <el-form-item label="头图后空白区域">
              <el-input-number v-model="settings.headerModuleSpacerHeight" :min="0" :max="1200" :step="1" controls-position="right" />
            </el-form-item>
          </div>
          <div class="form-grid">
            <el-form-item label="模块间距">
              <el-input-number v-model="settings.moduleGap" :min="0" :max="200" :step="1" controls-position="right" />
            </el-form-item>
            <el-form-item label="模块与尾图间距">
              <el-input-number v-model="settings.moduleFooterGap" :min="0" :max="200" :step="1" controls-position="right" />
            </el-form-item>
          </div>
          <div class="form-grid">
            <el-form-item label="模块圆角模式">
              <el-segmented v-model="settings.moduleRadiusIndependent" :options="[
                { label: '统一', value: false },
                { label: '分别设置', value: true },
              ]" />
            </el-form-item>
            <el-form-item v-if="!settings.moduleRadiusIndependent" label="模块圆角">
              <el-input-number v-model="settings.moduleRadius" :min="0" :max="200" :step="1" controls-position="right" />
            </el-form-item>
          </div>
          <div v-if="settings.moduleRadiusIndependent" class="form-grid">
            <el-form-item label="左上圆角">
              <el-input-number v-model="settings.moduleRadiusTopLeft" :min="0" :max="200" :step="1" controls-position="right" />
            </el-form-item>
            <el-form-item label="右上圆角">
              <el-input-number v-model="settings.moduleRadiusTopRight" :min="0" :max="200" :step="1" controls-position="right" />
            </el-form-item>
            <el-form-item label="右下圆角">
              <el-input-number v-model="settings.moduleRadiusBottomRight" :min="0" :max="200" :step="1" controls-position="right" />
            </el-form-item>
            <el-form-item label="左下圆角">
              <el-input-number v-model="settings.moduleRadiusBottomLeft" :min="0" :max="200" :step="1" controls-position="right" />
            </el-form-item>
          </div>
          <el-form-item label="模块斜切">
            <el-segmented v-model="settings.moduleChamferEnabled" :options="[
              { label: '关闭', value: false },
              { label: '开启', value: true },
            ]" />
          </el-form-item>
          <template v-if="settings.moduleChamferEnabled">
            <el-form-item label="斜切角选择">
              <el-checkbox-group v-model="settings.moduleChamferCorners">
                <el-checkbox label="topLeft">左上</el-checkbox>
                <el-checkbox label="topRight">右上</el-checkbox>
                <el-checkbox label="bottomRight">右下</el-checkbox>
                <el-checkbox label="bottomLeft">左下</el-checkbox>
              </el-checkbox-group>
            </el-form-item>
            <el-form-item label="斜切距离">
              <el-input-number v-model="settings.moduleChamferDistance" :min="0" :max="200" :step="1" controls-position="right" />
            </el-form-item>
          </template>
          <el-form-item label="模块背景色">
            <div class="color-picker-field">
              <el-color-picker v-model="settings.moduleBackgroundColor" show-alpha />
              <el-button
                v-if="canUseEyeDropper"
                plain
                aria-label="吸取模块背景色"
                @click="pickSettingColor('moduleBackgroundColor')"
              >
                吸取颜色
              </el-button>
            </div>
          </el-form-item>
          <el-form-item label="模块边框">
            <el-segmented v-model="settings.moduleBorderEnabled" :options="[
              { label: '关闭', value: false },
              { label: '开启', value: true },
            ]" />
          </el-form-item>
          <div v-if="settings.moduleBorderEnabled" class="form-grid">
            <el-form-item label="边框颜色">
              <div class="color-picker-field">
                <el-color-picker v-model="settings.moduleBorderColor" show-alpha />
                <el-button
                  v-if="canUseEyeDropper"
                  plain
                  aria-label="吸取模块边框颜色"
                  @click="pickSettingColor('moduleBorderColor')"
                >
                  吸取颜色
                </el-button>
              </div>
            </el-form-item>
            <el-form-item label="边框宽度">
              <div style="display:flex;align-items:center;gap:8px;width:100%">
                <el-slider style="flex:1;min-width:0;margin-right:2px" v-model="settings.moduleBorderWidth" :min="0" :max="40" :step="1" />
                <span style="flex-shrink:0;min-width:3ch;text-align:right;font-variant-numeric:tabular-nums">{{ settings.moduleBorderWidth }}</span>
              </div>
            </el-form-item>
            <el-form-item label="边框样式">
              <el-select v-model="settings.moduleBorderStyle" filterable>
                <el-option
                  v-for="option in moduleBorderStyleOptions"
                  :key="option.value"
                  :label="option.label"
                  :value="option.value"
                />
              </el-select>
            </el-form-item>
          </div>
          <div class="form-grid">
            <el-form-item label="模块上内边距">
              <el-input-number v-model="settings.modulePadding.top" :min="0" :max="200" :step="1" controls-position="right" />
            </el-form-item>
            <el-form-item label="模块右内边距">
              <el-input-number v-model="settings.modulePadding.right" :min="0" :max="200" :step="1" controls-position="right" />
            </el-form-item>
            <el-form-item label="模块下内边距">
              <el-input-number v-model="settings.modulePadding.bottom" :min="0" :max="200" :step="1" controls-position="right" />
            </el-form-item>
            <el-form-item label="模块左内边距">
              <el-input-number v-model="settings.modulePadding.left" :min="0" :max="200" :step="1" controls-position="right" />
            </el-form-item>
          </div>
          <div class="form-grid">
            <el-form-item label="尾部上内边距">
              <el-input-number v-model="settings.footerPadding.top" :min="0" :max="200" :step="1" controls-position="right" />
            </el-form-item>
            <el-form-item label="尾部右内边距">
              <el-input-number v-model="settings.footerPadding.right" :min="0" :max="200" :step="1" controls-position="right" />
            </el-form-item>
            <el-form-item label="尾部下内边距">
              <el-input-number v-model="settings.footerPadding.bottom" :min="0" :max="200" :step="1" controls-position="right" />
            </el-form-item>
            <el-form-item label="尾部左内边距">
              <el-input-number v-model="settings.footerPadding.left" :min="0" :max="200" :step="1" controls-position="right" />
            </el-form-item>
          </div>
          <el-form-item label="尾图区域背景色">
            <div class="color-picker-field">
              <el-color-picker v-model="settings.footerBackgroundColor" show-alpha />
              <el-button
                v-if="canUseEyeDropper"
                plain
                aria-label="吸取尾图区域背景色"
                @click="pickSettingColor('footerBackgroundColor')"
              >
                吸取颜色
              </el-button>
              <el-button plain :disabled="settings.footerBackgroundColor === null" @click="settings.footerBackgroundColor = null">
                跟随页面背景
              </el-button>
            </div>
            <small class="font-field-note">未设置时使用页面背景色，用于尾图四周边距和尾图上方过渡。</small>
          </el-form-item>
          <el-form-item label="尾图缩放比例">
            <el-slider
              v-model="settings.footerImageScale"
              :min="0.1"
              :max="3"
              :step="0.05"
              show-input
              :format-tooltip="(val: number) => `${Math.round(val * 100)}%`"
            />
          </el-form-item>
          <div class="decoration-field">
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
            <el-button
              :icon="Delete"
              :disabled="!moduleDecorationImage"
              circle
              aria-label="清除模块头部装饰图"
              @click="store.clearModuleDecorationImage()"
            />
          </div>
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
              <el-input-number v-model="settings.titleHeight" :min="32" :max="200" :step="1" controls-position="right" />
            </el-form-item>
            <el-form-item label="标题圆角">
              <el-input-number v-model="settings.titleRadius" :min="0" :max="120" :step="1" controls-position="right" />
            </el-form-item>
            <el-form-item label="标题字号">
              <el-input-number v-model="settings.titleFontSize" :min="12" :max="120" :step="1" controls-position="right" />
            </el-form-item>
          </div>
          <el-form-item label="标题字体">
            <div class="title-font-field">
              <el-select v-model="selectedTitleFontId" filterable>
                <el-option
                  v-for="font in titleFontOptions"
                  :key="font.id"
                  :label="font.source === 'local' ? `${font.name}（自定义）` : font.name"
                  :value="font.id"
                />
              </el-select>
            </div>
            <small v-if="!canImportCustomFonts" class="font-field-note">
              当前环境不支持 FontFace API，无法导入自定义字体。
            </small>
            <small v-else-if="unavailableLocalTitleFontCount > 0" class="font-field-note">
              {{ unavailableLocalTitleFontCount }} 个本地字体加载失败，已从选择器中隐藏。
            </small>
          </el-form-item>
          <div class="form-grid">
            <el-form-item label="标题颜色">
              <div class="color-picker-field">
                <el-color-picker v-model="settings.titleColor" show-alpha />
                <el-button
                  v-if="canUseEyeDropper"
                  plain
                  aria-label="吸取标题颜色"
                  @click="pickSettingColor('titleColor')"
                >
                  吸取颜色
                </el-button>
              </div>
            </el-form-item>
            <el-form-item label="标题背景色">
              <div class="color-picker-field">
                <el-color-picker v-model="settings.titleBackgroundColor" show-alpha />
                <el-button
                  v-if="canUseEyeDropper"
                  plain
                  aria-label="吸取标题背景色"
                  @click="pickSettingColor('titleBackgroundColor')"
                >
                  吸取颜色
                </el-button>
              </div>
            </el-form-item>
          </div>
        </el-form>
      </section>

      <section class="section-block">
        <div class="section-title">
          <el-icon><MagicStick /></el-icon>
          <h2>头尾过渡</h2>
        </div>
        <el-form label-position="top" class="settings-form">
          <div class="transition-setting">
            <div class="transition-setting__header">
              <span>头图底部自然衔接</span>
              <el-segmented v-model="settings.headerTransitionEnabled" :options="[
                { label: '关闭', value: false },
                { label: '开启', value: true },
              ]" />
            </div>
            <div v-if="settings.headerTransitionEnabled" class="form-grid">
              <el-form-item label="底部处理目标高度（px）">
                <div style="display:flex;align-items:center;gap:8px;width:100%">
                  <el-slider style="flex:1;min-width:0;margin-right:2px" v-model="settings.headerTransitionHeight" :min="8" :max="20" :step="1" />
                  <span style="flex-shrink:0;min-width:3ch;text-align:right;font-variant-numeric:tabular-nums">{{ settings.headerTransitionHeight }}</span>
                </div>
              </el-form-item>
            </div>
          </div>
          <div class="transition-setting">
            <div class="transition-setting__header">
              <span>尾图上方过渡</span>
              <el-segmented v-model="settings.footerTransitionEnabled" :options="[
                { label: '关闭', value: false },
                { label: '开启', value: true },
              ]" />
            </div>
            <div v-if="settings.footerTransitionEnabled" class="form-grid">
              <el-form-item label="过渡高度（px）">
                <div style="display:flex;align-items:center;gap:8px;width:100%">
                  <el-slider style="flex:1;min-width:0;margin-right:2px" v-model="settings.footerTransitionHeight" :min="10" :max="100" :step="1" />
                  <span style="flex-shrink:0;min-width:3ch;text-align:right;font-variant-numeric:tabular-nums">{{ settings.footerTransitionHeight }}</span>
                </div>
              </el-form-item>
            </div>
          </div>
          <small class="font-field-note">导入头图后默认开启；在目标高度内保留底部纹理并逐步融合至页面背景色，消除头图与主体之间的硬边。</small>
        </el-form>
      </section>

      <section class="section-block">
        <div class="section-title">
          <el-icon><Picture /></el-icon>
          <h2>图片配置</h2>
        </div>
        <el-form label-position="top" class="settings-form">
          <div class="form-grid">
            <el-form-item label="图片宽度">
              <el-input-number v-model="settings.imageWidth" :min="120" :max="1200" :step="1" controls-position="right" />
            </el-form-item>
            <el-form-item label="统一图片高度">
              <el-input-number v-model="settings.imageHeight" :min="1" :max="5000" :step="1" step-strictly controls-position="right" />
            </el-form-item>
            <el-form-item label="列数">
              <div style="display:flex;align-items:center;gap:8px;width:100%">
                <el-slider style="flex:1;min-width:0;margin-right:2px" v-model="settings.columns" :min="1" :max="6" :step="1" />
                <span style="flex-shrink:0;min-width:3ch;text-align:right;font-variant-numeric:tabular-nums">{{ settings.columns }}</span>
              </div>
            </el-form-item>
            <el-form-item label="图片间距">
              <div style="display:flex;align-items:center;gap:8px;width:100%">
                <el-slider style="flex:1;min-width:0;margin-right:2px" v-model="settings.imageGap" :min="0" :max="100" :step="1" />
                <span style="flex-shrink:0;min-width:3ch;text-align:right;font-variant-numeric:tabular-nums">{{ settings.imageGap }}</span>
              </div>
            </el-form-item>
            <el-form-item label="图片圆角">
              <div style="display:flex;align-items:center;gap:8px;width:100%">
                <el-slider style="flex:1;min-width:0;margin-right:2px" v-model="settings.imageRadius" :min="0" :max="80" :step="1" />
                <span style="flex-shrink:0;min-width:3ch;text-align:right;font-variant-numeric:tabular-nums">{{ settings.imageRadius }}</span>
              </div>
            </el-form-item>
          </div>
          <el-form-item label="照片边框">
            <el-segmented v-model="settings.imageBorderEnabled" :options="[
              { label: '关闭', value: false },
              { label: '开启', value: true },
            ]" />
          </el-form-item>
          <div v-if="settings.imageBorderEnabled" class="form-grid">
            <el-form-item label="边框颜色">
              <div class="color-picker-field">
                <el-color-picker v-model="settings.imageBorderColor" show-alpha />
              </div>
            </el-form-item>
            <el-form-item label="边框宽度">
              <div style="display:flex;align-items:center;gap:8px;width:100%">
                <el-slider style="flex:1;min-width:0;margin-right:2px" v-model="settings.imageBorderWidth" :min="1" :max="20" :step="1" />
                <span style="flex-shrink:0;min-width:3ch;text-align:right;font-variant-numeric:tabular-nums">{{ settings.imageBorderWidth }}</span>
              </div>
            </el-form-item>
            <el-form-item label="边框样式">
              <el-select v-model="settings.imageBorderStyle" filterable>
                <el-option
                  v-for="option in moduleBorderStyleOptions"
                  :key="option.value"
                  :label="option.label"
                  :value="option.value"
                />
              </el-select>
            </el-form-item>
          </div>
        </el-form>
      </section>
      </template>

      <section v-if="editingTextBoxId && editingTextBox" class="section-block">
        <div class="section-title">
          <el-icon><Edit /></el-icon>
          <h2>文本框设置</h2>
        </div>
        <div class="text-box-editor is-editing">
          <el-form label-position="top">
            <el-form-item label="文字内容">
              <el-input
                :model-value="editorText"
                type="textarea"
                :rows="2"
                @update:model-value="setEditorText"
              />
            </el-form-item>
            <el-form-item label="字体">
              <el-select
                :model-value="editingTextBox!.style.fontFamily"
                filterable
                @update:model-value="(val: string) => updateEditingTextBox({ style: { ...editingTextBox!.style, fontFamily: val } })"
              >
                <el-option
                  v-for="font in textBoxFontOptions"
                  :key="font.id"
                  :label="font.source === 'local' ? `${font.name}（自定义）` : font.name"
                  :value="font.fontFamily"
                />
              </el-select>
            </el-form-item>
            <el-form-item label="字号">
              <el-input-number
                :model-value="editingTextBox!.style.fontSize"
                :min="4"
                :max="200"
                :step="1"
                controls-position="right"
                @update:model-value="(val: number | undefined) => updateEditingTextBox({ style: { ...editingTextBox!.style, fontSize: val as number } })"
              />
            </el-form-item>
            <el-form-item label="行高">
              <el-input-number
                :model-value="editingTextBox!.style.lineHeight"
                :min="0.8"
                :max="3"
                :step="0.05"
                :precision="2"
                controls-position="right"
                @update:model-value="(val: number | undefined) => updateEditingTextBox({ style: { ...editingTextBox!.style, lineHeight: Number(val) } })"
              />
            </el-form-item>
            <el-form-item label="颜色">
              <el-color-picker
                :model-value="editingTextBox!.style.color"
                @update:model-value="(val: string | null) => updateEditingTextBox({ style: { ...editingTextBox!.style, color: val || '#20242a' } })"
              />
            </el-form-item>
            <div style="display:flex;gap:8px;align-items:center">
              <el-checkbox
                :model-value="editingTextBox!.style.bold"
                @update:model-value="(val: any) => updateEditingTextBox({ style: { ...editingTextBox!.style, bold: Boolean(val) } })"
              >
                加粗
              </el-checkbox>
              <el-checkbox
                :model-value="editingTextBox!.style.italic"
                @update:model-value="(val: any) => updateEditingTextBox({ style: { ...editingTextBox!.style, italic: Boolean(val) } })"
              >
                斜体
              </el-checkbox>
            </div>
            <el-form-item label="对齐">
              <el-radio-group
                :model-value="editingTextBox!.style.textAlign"
                @update:model-value="(val: any) => updateEditingTextBox({ style: { ...editingTextBox!.style, textAlign: val as TextBoxStyle['textAlign'] } })"
              >
                <el-radio value="left">左</el-radio>
                <el-radio value="center">中</el-radio>
                <el-radio value="right">右</el-radio>
              </el-radio-group>
            </el-form-item>
            <div class="editor-actions">
              <el-button class="wide-action" plain @click="centerEditingTextBoxHorizontally">
                基于长图水平居中
              </el-button>
              <el-button class="wide-action" type="danger" plain :icon="Delete" @click="deleteEditingTextBox">
                删除文本框
              </el-button>
            </div>
          </el-form>
        </div>
      </section>

      <section v-if="editingShapeId && editingShape" class="section-block">
        <div class="section-title">
          <el-icon><Box /></el-icon>
          <h2>图形设置</h2>
        </div>
        <div class="text-box-editor is-editing">
          <el-form label-position="top">
            <el-form-item label="图形类型">
              <el-select
                :model-value="editingShape!.kind"
                @update:model-value="(val: any) => updateEditingShape({ kind: val })"
              >
                <el-option
                  v-for="option in shapeKindOptions"
                  :key="option.value"
                  :label="option.label"
                  :value="option.value"
                />
              </el-select>
            </el-form-item>
            <el-form-item v-if="editingShape!.kind === 'line'" label="填充色">
              <el-color-picker
                :model-value="editingShape!.strokeColor"
                show-alpha
                @update:model-value="(val: string | null) => updateEditingShape({ fillColor: val || '#409eff', strokeColor: val || '#409eff' })"
              />
            </el-form-item>
            <div v-else class="form-grid">
              <el-form-item label="填充色">
                <el-color-picker
                  :model-value="editingShape!.fillColor"
                  show-alpha
                  @update:model-value="(val: string | null) => updateEditingShape({ fillColor: val || 'rgba(64, 158, 255, 0)' })"
                />
              </el-form-item>
              <el-form-item label="描边色">
                <el-color-picker
                  :model-value="editingShape!.strokeColor"
                  show-alpha
                  @update:model-value="(val: string | null) => updateEditingShape({ strokeColor: val || '#409eff' })"
                />
              </el-form-item>
            </div>
            <div v-if="editingShape!.kind === 'line'" class="form-grid">
              <el-form-item label="线条长度">
                <el-input-number
                  :model-value="editingShape!.width"
                  :min="8"
                  :max="20000"
                  :step="0.01"
                  :precision="2"
                  controls-position="right"
                  @update:model-value="(val: number | undefined) => updateEditingShape({ width: Number(val) })"
                />
              </el-form-item>
              <el-form-item label="线条宽度">
                <el-input-number
                  :model-value="editingShape!.strokeWidth"
                  :min="0"
                  :max="80"
                  :step="0.01"
                  :precision="2"
                  controls-position="right"
                  @update:model-value="(val: number | undefined) => updateEditingShape({ strokeWidth: Number(val) })"
                />
              </el-form-item>
            </div>
            <el-form-item v-else label="描边宽度">
              <el-input-number
                :model-value="editingShape!.strokeWidth"
                :min="0"
                :max="80"
                :step="1"
                controls-position="right"
                @update:model-value="(val: number | undefined) => updateEditingShape({ strokeWidth: Number(val) })"
              />
            </el-form-item>
            <el-form-item label="透明度">
              <el-slider
                :model-value="editingShape!.opacity"
                :min="0"
                :max="1"
                :step="0.05"
                show-input
                @update:model-value="(val: number | number[]) => updateEditingShape({ opacity: Number(val) })"
              />
            </el-form-item>
            <el-form-item v-if="editingShape!.kind === 'rect' || editingShape!.kind === 'parallelogram'" label="角样式">
              <el-select
                :model-value="editingShape!.cornerStyle"
                @update:model-value="(val: any) => updateEditingShape({ cornerStyle: val })"
              >
                <el-option :label="editingShape!.kind === 'parallelogram' ? '尖角' : '直角'" value="square" />
                <el-option label="圆角" value="rounded" />
                <el-option v-if="editingShape!.kind === 'rect'" label="斜切角" value="beveled" />
              </el-select>
            </el-form-item>
            <el-form-item
              v-if="(editingShape!.kind === 'rect' && editingShape!.cornerStyle !== 'square') || (editingShape!.kind === 'parallelogram' && editingShape!.cornerStyle === 'rounded')"
              label="角尺寸"
            >
              <el-input-number
                :model-value="editingShape!.cornerSize"
                :min="0"
                :max="editingShapeMaxCornerSize"
                :step="1"
                controls-position="right"
                @update:model-value="(val: number | undefined) => updateEditingShape({ cornerSize: Number(val) })"
              />
            </el-form-item>
            <el-form-item v-if="editingShape!.kind === 'parallelogram'" label="差长">
              <el-input-number
                :model-value="editingShape!.parallelogramOffset"
                :min="-editingShapeMaxOffset"
                :max="editingShapeMaxOffset"
                :step="1"
                controls-position="right"
                @update:model-value="(val: number | undefined) => updateEditingShape({ parallelogramOffset: Number(val) })"
              />
            </el-form-item>
            <el-form-item label="旋转">
              <el-slider
                :model-value="editingShape!.rotation"
                :min="-180"
                :max="180"
                :step="1"
                show-input
                @update:model-value="(val: number | number[]) => updateEditingShape({ rotation: Number(val) })"
              />
            </el-form-item>
            <div class="editor-actions">
              <el-button class="wide-action" plain @click="centerEditingShapeHorizontally">
                基于长图水平居中
              </el-button>
              <el-button class="wide-action" type="danger" plain :icon="Delete" @click="deleteEditingShape">
                删除图形
              </el-button>
            </div>
          </el-form>
        </div>
      </section>

      <section v-if="!editingTextBoxId && !editingShapeId" class="section-block">
        <div class="section-title">
          <el-icon><Download /></el-icon>
          <h2>导出</h2>
        </div>
        <el-form label-position="top" class="settings-form">
          <el-form-item label="导出格式">
            <el-segmented v-model="settings.exportFormat" :options="['png', 'jpg']" />
          </el-form-item>
          <div class="export-target-toggle">
            <span>目标文件体积</span>
            <el-segmented v-model="settings.targetFileSizeEnabled" :options="[
              { label: '关闭', value: false },
              { label: '开启', value: true },
            ]" />
          </div>
          <el-form-item v-if="settings.targetFileSizeEnabled">
            <template #label>
              <span class="export-target-label">
                目标文件体积（MB）
                <button
                  class="export-help"
                  type="button"
                  aria-label="目标文件体积说明"
                  aria-describedby="target-file-size-help"
                >
                  ?
                </button>
                <span id="target-file-size-help" class="export-help__tooltip" role="tooltip">
                  {{ targetFileSizeHelp }}
                </span>
              </span>
            </template>
            <el-input-number v-model="settings.targetFileSizeMb" :min="1" :max="200" :step="1" controls-position="right" />
          </el-form-item>
          <div class="export-target-toggle">
            <span>导出宽度</span>
            <el-segmented v-model="settings.exportWidthEnabled" :options="[
              { label: '按倍率', value: false },
              { label: '固定宽度', value: true },
            ]" />
          </div>
          <el-form-item v-if="settings.exportWidthEnabled" label="导出宽度（px）">
            <el-input-number
              v-model="settings.exportWidth"
              :min="100"
              :max="10000"
              :step="1"
              controls-position="right"
            />
          </el-form-item>
          <el-form-item label="导出文件名">
            <el-input v-model="settings.exportFileName" placeholder="activity-long-image" />
          </el-form-item>
          <el-form-item label="配置文件名">
            <el-input v-model="settings.configExportFileName" placeholder="long-image-config" />
          </el-form-item>
        </el-form>
      </section>
    </el-scrollbar>
    <el-dialog
      v-model="imageDialogOpen"
      :title="activeImageModule ? `${activeImageModule.title || activeImageModule.sourceName} · 图片顺序` : '图片顺序'"
      width="720px"
      append-to-body
      destroy-on-close
      :show-close="false"
      :close-on-click-modal="false"
      :close-on-press-escape="false"
      @closed="finishImageDrag"
    >
      <template v-if="activeImageModule">
        <div class="module-image-dialog__toolbar">
          <span>{{ imageDialogDraftImages.length }} 张图片</span>
          <el-button size="small" plain :icon="UploadFilled" @click="openModuleImagePicker(activeImageModule.id)">
            添加图片
          </el-button>
          <input
            :id="`module-image-input-${activeImageModule.id}`"
            class="module-image-file-input"
            type="file"
            accept="image/*"
            multiple
            @change="handleActiveModuleImageFiles"
          />
        </div>
        <div class="module-image-list module-image-list--dialog" :style="imageDialogGridStyle">
          <div
            v-for="(image, imageIndex) in imageDialogDraftImages"
            :key="image.id"
            class="module-image-item"
            :data-module-id="activeImageModule.id"
            :data-module-image-index="imageIndex"
            :class="{ 'module-image-item--dragging': draggedImage?.moduleId === activeImageModule.id && draggedImage.index === imageIndex }"
            @pointerdown="(event) => beginActiveImageDrag(event, imageIndex)"
            @pointerenter="moveActiveDraggedImageTo(imageIndex)"
          >
            <span class="module-image-item__handle" aria-hidden="true">☰</span>
            <img :src="image.objectUrl" :alt="image.name" draggable="false" />
            <span class="module-image-item__name" :title="image.relativePath || image.name">
              {{ imageIndex + 1 }}. {{ image.name }}
            </span>
            <el-button
              :icon="ArrowUp"
              :disabled="imageIndex === 0"
              circle
              size="small"
              aria-label="上移图片"
              @click="reorderDraftImages(imageIndex, imageIndex - 1)"
            />
            <el-button
              :icon="ArrowDown"
              :disabled="imageIndex === imageDialogDraftImages.length - 1"
              circle
              size="small"
              aria-label="下移图片"
              @click="reorderDraftImages(imageIndex, imageIndex + 1)"
            />
            <el-button
              :icon="Delete"
              circle
              size="small"
              aria-label="删除图片"
              @click="removeDraftImage(image.id)"
            />
          </div>
          <el-empty v-if="imageDialogDraftImages.length === 0" description="暂无图片" :image-size="64" />
        </div>
      </template>
      <template #footer>
        <el-button @click="cancelImageDialog">取消</el-button>
        <el-button type="primary" @click="confirmImageDialog">确认</el-button>
      </template>
    </el-dialog>
  </aside>
</template>
