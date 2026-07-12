<script setup lang="ts">
import { useWorkspaceContext } from '../contexts/workspaceContext'

const { copyPsbLayerNameFromMenu, psbLayerContextMenu, psbLayerContextMenuStyle } = useWorkspaceContext()
</script>

<template>
  <div
    v-if="psbLayerContextMenu.visible"
    class="psb-layer-context-menu"
    :style="psbLayerContextMenuStyle"
    role="menu"
    @click.stop
    @contextmenu.prevent
  >
    <button class="psb-layer-context-menu__item" type="button" role="menuitem" @click="copyPsbLayerNameFromMenu">
      复制图层名称
    </button>
  </div>
</template>
