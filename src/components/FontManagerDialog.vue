<script setup lang="ts">
import { FolderOpened, Plus } from '@element-plus/icons-vue'
import { useWorkspaceContext } from '../contexts/workspaceContext'

const {
  addCustomTitleFont,
  addFontError,
  addFontFileInput,
  addFontName,
  canImportCustomFonts,
  cancelAddFont,
  deleteCustomTitleFont,
  fontEditorFileName,
  handleAddFontFileChange,
  isAddFontDialogOpen,
  isAddingFont,
  isEditingFont,
  isSelectingFontFile,
  localTitleFonts,
  resetFontManagerDialog,
  selectAddFontFile,
  selectWebAddFontFile,
  startAddFont,
  startEditFont,
  useDesktopFontFilePicker,
} = useWorkspaceContext()
</script>

<template>
  <el-dialog
    v-model="isAddFontDialogOpen"
    class="add-font-dialog"
    title="字体管理"
    width="680px"
    :close-on-click-modal="!isAddingFont && !isSelectingFontFile"
    :close-on-press-escape="!isAddingFont && !isSelectingFontFile"
    :show-close="!isAddingFont && !isSelectingFontFile"
    @closed="resetFontManagerDialog"
  >
    <section class="font-manager-list">
      <div class="font-manager-list__header">
        <strong>已导入字体</strong>
        <el-button
          :icon="Plus"
          :disabled="!canImportCustomFonts || isAddingFont || isSelectingFontFile"
          @click="startAddFont"
        >
          新增字体
        </el-button>
      </div>
      <el-empty v-if="localTitleFonts.length === 0" description="暂无自定义字体" :image-size="56" />
      <div v-else class="font-manager-list__items">
        <div v-for="font in localTitleFonts" :key="font.id" class="font-manager-item">
          <div>
            <strong>{{ font.name }}</strong>
            <small>{{ font.fileName }} · {{ font.format.toUpperCase() }}</small>
          </div>
          <div class="font-manager-item__actions">
            <el-button
              :disabled="!canImportCustomFonts || isAddingFont || isSelectingFontFile"
              @click="startEditFont(font)"
            >
              编辑
            </el-button>
            <el-button
              type="danger"
              plain
              :disabled="isAddingFont || isSelectingFontFile"
              @click="deleteCustomTitleFont(font)"
            >
              删除
            </el-button>
          </div>
        </div>
      </div>
    </section>

    <el-divider />
    <h3 class="font-manager-editor-title">{{ isEditingFont ? '编辑字体' : '新增字体' }}</h3>
    <el-form label-position="top" @submit.prevent="addCustomTitleFont">
      <el-form-item label="字体名称" required>
        <el-input
          v-model="addFontName"
          placeholder="请输入不可重复的字体名称"
          :disabled="!canImportCustomFonts || isAddingFont"
        />
      </el-form-item>
      <el-form-item :label="isEditingFont ? '字体文件（可选）' : '字体文件'" :required="!isEditingFont">
        <div v-if="useDesktopFontFilePicker" class="font-file-picker">
          <el-button
            :icon="FolderOpened"
            :loading="isSelectingFontFile"
            :disabled="!canImportCustomFonts || isAddingFont"
            @click="selectAddFontFile"
          >
            选择字体文件
          </el-button>
          <span>{{ fontEditorFileName }}</span>
        </div>
        <div v-else class="font-file-picker">
          <input
            ref="addFontFileInput"
            class="sr-only"
            type="file"
            accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2"
            :disabled="!canImportCustomFonts || isAddingFont"
            @change="handleAddFontFileChange"
          />
          <el-button
            :icon="FolderOpened"
            :disabled="!canImportCustomFonts || isAddingFont"
            @click="selectWebAddFontFile"
          >
            选择字体文件
          </el-button>
          <span>{{ fontEditorFileName }}</span>
        </div>
        <small class="font-field-note">
          {{ isEditingFont ? '不重新选择文件时仅修改字体名称。' : '' }}
          支持 ttf、otf、woff、woff2 格式，单个文件最大 32 MiB
        </small>
      </el-form-item>
      <el-alert v-if="addFontError" class="add-font-dialog__error" type="error" :closable="false" :title="addFontError" />
    </el-form>
    <template #footer>
      <div class="add-font-dialog__footer">
        <el-button :disabled="isAddingFont || isSelectingFontFile" @click="cancelAddFont">取消</el-button>
        <el-button
          type="primary"
          :loading="isAddingFont"
          :disabled="!canImportCustomFonts || isAddingFont || isSelectingFontFile"
          @click="addCustomTitleFont"
        >
          {{ isEditingFont ? '保存编辑' : '确认新增' }}
        </el-button>
      </div>
    </template>
  </el-dialog>
</template>
