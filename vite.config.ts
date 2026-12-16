import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        popup: resolve(__dirname, 'index.html'),
        options: resolve(__dirname, 'options.html'),
      },
      output: {
        banner: chunk => chunk.name === 'pinyin'
          ? '/*! pinyin-pro\n' + readFileSync(resolve(__dirname, 'node_modules/pinyin-pro/LICENSE'), 'utf8') + '*/'
          : '',
        manualChunks: { pinyin: ['pinyin-pro'] },
        // 加内容 hash：升级后浏览器不会命中旧 JS/CSS 缓存
        entryFileNames: 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
});
