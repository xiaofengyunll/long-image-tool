<script setup lang="ts">
import { Document, MagicStick, View } from '@element-plus/icons-vue'
import { useWorkspaceContext } from '../contexts/workspaceContext'

const {
  formatCornerRadius,
  formatLayerBounds,
  formatLayerColor,
  formatOpacity,
  formatPsbIssue,
  generatePsbTemplateConfig,
  getPsbTemplateRoleLabel,
  isPsbTemplateDialogOpen,
  isPsbTemplateGenerating,
  openPsbLayerContextMenu,
  psbFormattedFileSize,
  psbImport,
  psbLayerTotal,
  psbLayerTree,
  psbMaxDepth,
  psbSourceName,
  psbTemplateCanGenerate,
  psbTemplateLayerNames,
  psbTemplateMatchedCount,
  psbTemplateMatches,
  psbTopLayerCount,
  selectPsbTemplateFile,
} = useWorkspaceContext()
</script>

<template>
  <el-dialog
    v-model="isPsbTemplateDialogOpen"
    class="psb-template-dialog"
    title="PSB 模板配置"
    width="1080px"
    :close-on-click-modal="!isPsbTemplateGenerating && !psbImport.isParsing"
  >
    <div class="psb-template-dialog__body">
      <section class="psb-template-tree-panel">
        <div class="psb-tree-block__header">
          <span>图层树</span>
          <small v-if="psbImport.result">
            顶层 {{ psbTopLayerCount }} · 总图层 {{ psbLayerTotal }} · 最大层级 {{ psbMaxDepth }}
          </small>
          <small v-else>选择文件后显示</small>
        </div>
        <el-tree
          v-if="psbLayerTree.length > 0"
          class="psb-layer-tree"
          :data="psbLayerTree"
          node-key="id"
          :props="{ label: 'label', children: 'children' }"
          :expand-on-click-node="false"
        >
          <template #default="{ data }">
            <div class="psb-layer-node" @contextmenu.prevent.stop="openPsbLayerContextMenu($event, data)">
              <div class="psb-layer-node__main">
                <span class="psb-layer-name">{{ data.name || data.id }}</span>
                <span class="psb-layer-meta">{{ formatLayerBounds(data) }}</span>
              </div>
              <div class="psb-layer-node__badges">
                <el-tag size="small" :type="data.visible ? 'success' : 'info'" effect="plain">
                  <el-icon><View /></el-icon>
                  {{ data.visible ? '可见' : '隐藏' }}
                </el-tag>
                <el-tag size="small" effect="plain">{{ formatOpacity(data.opacity) }}</el-tag>
                <el-tag v-if="formatLayerColor(data)" size="small" type="warning" effect="plain">
                  {{ formatLayerColor(data) }}
                </el-tag>
                <el-tag v-if="formatCornerRadius(data.shape.cornerRadius)" size="small" type="primary" effect="plain">
                  R {{ formatCornerRadius(data.shape.cornerRadius) }}
                </el-tag>
              </div>
            </div>
          </template>
        </el-tree>
        <el-empty v-else description="未识别到图层" :image-size="64" />
      </section>

      <div class="psb-template-config-panel">
        <section class="psb-template-file">
          <div class="psb-template-file__summary">
            <span class="import-card__icon">
              <el-icon><Document /></el-icon>
            </span>
            <span>
              <strong>{{ psbSourceName || '尚未选择 PSB/PSD 文件' }}</strong>
              <small v-if="psbImport.result">
                {{ psbImport.result.document.format }} · {{ psbImport.result.document.width }} ×
                {{ psbImport.result.document.height }} · {{ psbFormattedFileSize }}
              </small>
              <small v-else>选择文件后会立即解析结构</small>
            </span>
          </div>
          <el-button :icon="Document" :loading="psbImport.isParsing" @click="selectPsbTemplateFile">
            选择 PSB/PSD
          </el-button>
        </section>

        <el-alert
          v-if="psbImport.error"
          type="error"
          :closable="false"
          show-icon
          :title="formatPsbIssue(psbImport.error)"
        />

        <el-form label-position="top" class="psb-template-form">
          <div class="psb-template-form__grid">
            <el-form-item label="头图图层名称">
              <el-input v-model="psbTemplateLayerNames.header" />
            </el-form-item>
            <el-form-item label="尾图图层名称">
              <el-input v-model="psbTemplateLayerNames.footer" />
            </el-form-item>
            <el-form-item label="内容区/模块容器图层名称">
              <el-input v-model="psbTemplateLayerNames.contentContainer" />
            </el-form-item>
            <el-form-item label="模块背景图层名称">
              <el-input v-model="psbTemplateLayerNames.moduleBackground" />
            </el-form-item>
            <el-form-item label="模块标题饰图图层名称">
              <el-input v-model="psbTemplateLayerNames.moduleTitleDecoration" />
            </el-form-item>
          </div>
        </el-form>

        <section class="psb-template-matches">
          <div class="psb-template-matches__header">
            <span>匹配结果</span>
            <small>{{ psbTemplateMatchedCount }} / {{ psbTemplateMatches.length }} 命中</small>
          </div>
          <div v-if="psbTemplateMatches.length > 0" class="psb-template-match-list">
            <div
              v-for="match in psbTemplateMatches"
              :key="match.role"
              class="psb-template-match"
              :class="{ 'is-matched': match.matched }"
            >
              <span>{{ getPsbTemplateRoleLabel(match.role) }}</span>
              <strong>{{ match.layerName || '保留当前值' }}</strong>
            </div>
          </div>
          <el-empty v-else description="解析 PSB/PSD 后显示图层匹配结果" :image-size="56" />
        </section>
      </div>
    </div>

    <template #footer>
      <div class="psb-template-dialog__footer">
        <el-button :disabled="isPsbTemplateGenerating" @click="isPsbTemplateDialogOpen = false">取消</el-button>
        <el-button :icon="Document" :loading="psbImport.isParsing" @click="selectPsbTemplateFile">
          选择 PSB/PSD
        </el-button>
        <el-button
          type="primary"
          :icon="MagicStick"
          :loading="isPsbTemplateGenerating"
          :disabled="!psbTemplateCanGenerate"
          @click="generatePsbTemplateConfig"
        >
          生成并应用配置
        </el-button>
      </div>
    </template>
  </el-dialog>
</template>
