import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Generates all KING YVAN PWA icons & browser favicons from the official
 * high-resolution icon image provided by the user via ImageMagick Lanczos resampling.
 */

const SOURCE_ICON = path.resolve(
  process.cwd(),
  'public/assets/aistudio/file_00000000d97081f4914d9d94ebe45955_adaea531.png',
);
const PUBLIC_DIR = path.resolve(process.cwd(), 'public');

if (!fs.existsSync(SOURCE_ICON)) {
  throw new Error(`Icône source introuvable : ${SOURCE_ICON}`);
}

const runConvert = (args: string[]) => {
  execFileSync('convert', args, { stdio: 'inherit' });
};

runConvert([
  SOURCE_ICON,
  '-filter',
  'Lanczos',
  '-resize',
  '192x192',
  '-background',
  '#000000',
  '-alpha',
  'remove',
  '-alpha',
  'off',
  '-strip',
  `PNG24:${path.join(PUBLIC_DIR, 'pwa-192x192.png')}`,
]);

runConvert([
  SOURCE_ICON,
  '-filter',
  'Lanczos',
  '-resize',
  '512x512',
  '-background',
  '#000000',
  '-alpha',
  'remove',
  '-alpha',
  'off',
  '-strip',
  `PNG24:${path.join(PUBLIC_DIR, 'pwa-512x512.png')}`,
]);

// Android maskable safe zone: 400x400 centered inside 512x512 pure #000000 canvas
runConvert([
  '-size',
  '512x512',
  'xc:#000000',
  '(',
  SOURCE_ICON,
  '-filter',
  'Lanczos',
  '-resize',
  '400x400',
  ')',
  '-gravity',
  'center',
  '-composite',
  '-alpha',
  'off',
  '-strip',
  `PNG24:${path.join(PUBLIC_DIR, 'pwa-maskable-512x512.png')}`,
]);

runConvert([
  SOURCE_ICON,
  '-filter',
  'Lanczos',
  '-resize',
  '180x180',
  '-background',
  '#000000',
  '-alpha',
  'remove',
  '-alpha',
  'off',
  '-strip',
  `PNG24:${path.join(PUBLIC_DIR, 'apple-touch-icon.png')}`,
]);

runConvert([
  SOURCE_ICON,
  '-filter',
  'Lanczos',
  '-resize',
  '32x32',
  '-background',
  '#000000',
  '-alpha',
  'remove',
  '-alpha',
  'off',
  '-strip',
  `PNG24:${path.join(PUBLIC_DIR, 'favicon-32x32.png')}`,
]);

runConvert([
  SOURCE_ICON,
  '-filter',
  'Lanczos',
  '-resize',
  '16x16',
  '-background',
  '#000000',
  '-alpha',
  'remove',
  '-alpha',
  'off',
  '-strip',
  `PNG24:${path.join(PUBLIC_DIR, 'favicon-16x16.png')}`,
]);

runConvert([
  SOURCE_ICON,
  '-background',
  '#000000',
  '-alpha',
  'remove',
  '-alpha',
  'off',
  '-define',
  'icon:auto-resize=48,32,16',
  path.join(PUBLIC_DIR, 'favicon.ico'),
]);

console.log('Generated all PWA icons and favicons from official user icon.');
