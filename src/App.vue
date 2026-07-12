<script setup lang="ts">
import ControlPanel from './components/ControlPanel.vue'
import FontManagerDialog from './components/FontManagerDialog.vue'
import PsbLayerContextMenu from './components/PsbLayerContextMenu.vue'
import PsbTemplateDialog from './components/PsbTemplateDialog.vue'
import WorkspaceView from './components/WorkspaceView.vue'
import { createWorkspaceContext, provideWorkspaceContext } from './contexts/workspaceContext'

provideWorkspaceContext(createWorkspaceContext())
</script>

<template>
  <el-config-provider size="default">
    <main class="app-shell">
      <ControlPanel />
      <WorkspaceView />
    </main>

    <FontManagerDialog />
    <PsbTemplateDialog />
    <PsbLayerContextMenu />
  </el-config-provider>
</template>
