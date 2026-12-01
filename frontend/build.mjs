import { build } from 'esbuild';
import { mkdir, copyFile } from 'node:fs/promises';

await mkdir('dist', { recursive: true });
await Promise.all([
  build({
    entryPoints: ['src/ui.ts'],
    outfile: 'dist/app.js',
    bundle: true,
    format: 'esm',
    minify: true,
    target: 'es2022',
  }),
  ...['index.html', 'styles.css'].map(file => copyFile(file, 'dist/' + file)),
]);
