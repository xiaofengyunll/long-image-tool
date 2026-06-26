import { createApp } from 'vue'
import { createPinia } from 'pinia'
import ElementPlus from 'element-plus'
import zhCn from 'element-plus/es/locale/lang/zh-cn'
import 'element-plus/dist/index.css'
import './style.css'
import App from './App.vue'
import { detectBuiltInTitleFonts, registerStoredLocalTitleFonts } from './utils/fontRuntime'

async function bootstrap() {
  try {
    await detectBuiltInTitleFonts()
    const result = await registerStoredLocalTitleFonts()
    for (const failedFont of result.failed) {
      console.warn(`本地字体「${failedFont.name}」恢复失败`, failedFont.error)
    }
  } catch (error) {
    console.warn('本地字体库读取失败', error)
  }

  const app = createApp(App)
  app.use(createPinia())
  app.use(ElementPlus, {
    locale: zhCn,
  })
  app.mount('#app')
}

void bootstrap()
