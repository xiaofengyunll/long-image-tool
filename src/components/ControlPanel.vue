<script setup lang="ts">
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

const {
  addRowCropRatioRule,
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
  exportProgressDetail,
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
  removeRowCropRatioRule,
  rowCropPanelOpen,
  rowCropRuleCount,
  selectedTitleFontId,
  settings,
  shapeKindOptions,
  store,
  targetFileSizeHelp,
  textBoxFontOptions,
  titleFontOptions,
  unavailableLocalTitleFontCount,
  useDesktopImportPicker,
  updateRowCropRatioRule,
  updateEditingShape,
  updateEditingTextBox,
} = useWorkspaceContext()

function setEditorText(value: string) {
  editorText.value = value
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
        <div class="section-title">
          <el-icon><FolderOpened /></el-icon>
          <h2>模块管理</h2>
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
            <el-form-item label="模块与尾图间距">
              <el-input-number v-model="settings.moduleFooterGap" :min="0" :max="200" :step="1" controls-position="right" />
            </el-form-item>
          </div>
          <div class="form-grid">
            <el-form-item label="模块间距">
              <el-input-number v-model="settings.moduleGap" :min="0" :max="200" :step="1" controls-position="right" />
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
            <el-form-item label="列数">
              <div style="display:flex;align-items:center;gap:8px;width:100%">
                <el-slider style="flex:1;min-width:0;margin-right:2px" v-model="settings.columns" :min="1" :max="6" :step="1" />
                <span style="flex-shrink:0;min-width:3ch;text-align:right;font-variant-numeric:tabular-nums">{{ settings.columns }}</span>
              </div>
            </el-form-item>
            <el-form-item label="图片宽度">
              <el-input-number v-model="settings.imageWidth" :min="120" :max="1200" :step="1" controls-position="right" />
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
          <div class="row-crop-panel">
            <div class="row-crop-panel__header">
              <div class="row-crop-panel__summary">
                <span>行级裁剪比例</span>
                <small>已配置 {{ rowCropRuleCount }} 条特殊行</small>
              </div>
              <el-button
                plain
                size="small"
                :icon="rowCropPanelOpen ? ArrowUp : ArrowDown"
                @click="rowCropPanelOpen = !rowCropPanelOpen"
              >
                {{ rowCropPanelOpen ? '收起' : '展开' }}
              </el-button>
            </div>
            <div v-if="rowCropPanelOpen" class="row-crop-panel__body">
              <div v-for="(rule, index) in settings.rowCropRatios" :key="`${rule.row}-${index}`" class="row-crop-rule">
                <el-form-item label="行号">
                  <el-input-number
                    :model-value="rule.row"
                    :min="1"
                    :step="1"
                    step-strictly
                    controls-position="right"
                    @change="(value) => updateRowCropRatioRule(index, 'row', Number(value))"
                  />
                </el-form-item>
                <el-form-item label="比例">
                  <el-slider
                    :model-value="rule.ratio"
                    :min="0.1"
                    :max="3"
                    :step="0.05"
                    show-input
                    @update:model-value="(value) => updateRowCropRatioRule(index, 'ratio', Number(value))"
                  />
                </el-form-item>
                <el-button :icon="Delete" circle aria-label="删除行级裁剪规则" @click="removeRowCropRatioRule(index)" />
              </div>
              <el-empty v-if="settings.rowCropRatios.length === 0" description="暂无特殊行" :image-size="48" />
              <el-button class="wide-action" :icon="Plus" @click="addRowCropRatioRule">新增特殊行</el-button>
            </div>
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
          <el-form-item label="导出文件名">
            <el-input v-model="settings.exportFileName" placeholder="activity-long-image" />
          </el-form-item>
          <el-form-item label="配置文件名">
            <el-input v-model="settings.configExportFileName" placeholder="long-image-config" />
          </el-form-item>
          <section v-if="isExporting && exportProgressDetail" class="export-progress-detail" aria-live="polite">
            <strong>{{ exportProgressDetail.message }}</strong>
            <span>
              第 {{ exportProgressDetail.attempt }} / {{ exportProgressDetail.maxAttempts }} 次 ·
              {{ exportProgressDetail.pixelRatio }}×
              <template v-if="exportProgressDetail.jpegQuality !== null">
                · JPG 质量 {{ exportProgressDetail.jpegQuality }}
              </template>
            </span>
          </section>
        </el-form>
      </section>
    </el-scrollbar>
  </aside>
</template>
