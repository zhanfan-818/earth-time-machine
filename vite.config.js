import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  optimizeDeps: {
    exclude: ['maplibre-gl']
  },
  build: {
    outDir: 'dist',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1600,
    rollupOptions: {
      output: {
        // 引擎单独成块：哈希稳定、跨版本强缓存，且与业务代码并行下载/解析
        manualChunks(id) {
          if (id.includes('node_modules') && id.includes('maplibre-gl') && !id.includes('worker')) return 'maplibre';
        }
      }
    }
  },
  server: {
    host: true,
    port: 5173
  }
});