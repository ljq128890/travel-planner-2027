import { defineConfig } from 'vite';

export default defineConfig({
  define: {
    __VUE_OPTIONS_API__: true,
    __VUE_PROD_DEVTOOLS__: false,
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: false,
  },
  server: {
    host: '127.0.0.1', port: 5173, strictPort: true,
    proxy: {
      '/api/': 'http://127.0.0.1:4100',
      '/community/': 'http://127.0.0.1:5174',
      '/dev/snapshot': 'http://127.0.0.1:5174',
    },
  },
});
