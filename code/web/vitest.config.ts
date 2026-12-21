import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';
import { resolve } from 'path';

export default defineConfig({
  plugins: [vue()],
  server: { host: '127.0.0.1' },
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['tests/**/*.spec.ts'],
    // Node ≥22 实验性全局 localStorage 遮蔽 jsdom 实现的兼容回填（详见 setup 文件头注释）
    setupFiles: ['tests/setup.global-storage.ts'],
  },
});
