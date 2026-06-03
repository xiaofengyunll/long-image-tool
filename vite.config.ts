import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { viteSingleFile } from 'vite-plugin-singlefile'

export default defineConfig(({ mode }) => {
  const isSingleFileBuild = mode === 'singlefile'

  return {
    server: {
      port: 1420,
      strictPort: true,
    },
    build: {
      outDir: isSingleFileBuild ? 'dist-single' : 'dist',
    },
    publicDir: isSingleFileBuild ? false : 'public',
    plugins: [
      vue(),
      isSingleFileBuild &&
        viteSingleFile({
          removeViteModuleLoader: true,
        }),
    ],
  }
})
