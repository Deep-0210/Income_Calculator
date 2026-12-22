import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
    plugins: [react()],
    envPrefix: ['VITE_', 'REACT_APP_API'],
    server: { port: 3004, strictPort: true },
    test: {
        environment: 'jsdom',
        setupFiles: ['./src/setupTests.ts'],
    },
});
