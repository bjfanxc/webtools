import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import Components from 'unplugin-vue-components/vite';
import { fileURLToPath, URL } from 'node:url';

/**
 * Element Plus 按需组件解析器（自定义）：
 * 模板中出现的 el-* 组件改写为子路径导入（element-plus/es/components/<name>/index）并附带对应样式，
 * 避免从 element-plus/es 根入口整库引入导致产物膨胀。
 */
function kebabCase(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

/** 子组件与其实现模块同目录的映射（部分子组件目录仅有样式，无独立 index） */
const COMPONENT_MODULE: Record<string, string> = {
  'descriptions-item': 'descriptions',
  option: 'select',
  'option-group': 'select',
  'tab-pane': 'tabs',
  'radio-button': 'radio',
  'radio-group': 'radio',
};

function ElementPlusOnDemandResolver() {
  return {
    type: 'component' as const,
    resolve(name: string) {
      if (!/^El[A-Z]/.test(name)) return undefined;
      if (/^ElIcon[A-Z]/.test(name)) {
        return { name: name.replace(/^ElIcon/, ''), from: '@element-plus/icons-vue' };
      }
      const partial = kebabCase(name.slice(2));
      const mod = COMPONENT_MODULE[partial] ?? partial;
      return {
        name,
        from: `element-plus/es/components/${mod}/index`,
        sideEffects: [`element-plus/es/components/${partial}/style/css`],
      };
    },
  };
}

export default defineConfig({
  plugins: [
    vue(),
    Components({
      dts: 'src/components.d.ts',
      resolvers: [ElementPlusOnDemandResolver()],
    }),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        // 第三方依赖按稳定性拆分独立 chunk，利长期缓存与并行加载
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('element-plus') || id.includes('@element-plus')) return 'element-plus';
          if (id.includes('pinyin')) return 'pinyin';
          if (
            id.includes('/vue/') ||
            id.includes('@vue/') ||
            id.includes('vue-router') ||
            id.includes('pinia')
          ) {
            return 'vue-vendor';
          }
          return undefined;
        },
      },
    },
  },
});
