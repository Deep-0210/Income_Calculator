import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
    plugins: [react()],
    envPrefix: ['VITE_', 'REACT_APP_API'],
    server: { port: 3004, strictPort: true },
    optimizeDeps: { include: ['tesseract.js'] },
    build: {
        rollupOptions: {
            output: {
                // Tesseract requests a fixed filename inside its language directory.
                assetFileNames: asset => asset.names.includes('eng.traineddata.gz')
                    ? 'assets/ocr-[hash]/eng.traineddata.gz'
                    : 'assets/[name]-[hash][extname]',
            },
        },
    },
    test: {
        environment: 'jsdom',
        setupFiles: ['./test/setupTests.ts'],
    },
});
