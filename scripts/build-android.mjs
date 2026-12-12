import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { androidTarget, buildAndroidPortal } from './build-android-portal.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const android = join(root, 'android');
const output = join(root, 'release/android');
const windows = process.platform === 'win32';

function run(command, args, cwd) {
  execFileSync(command, args, { cwd, stdio: 'inherit', shell: windows });
}

run('pnpm', ['build', '--target', androidTarget], root);
await buildAndroidPortal(join(android, 'app/build/generated/machunPortal/portal'));
run(windows ? 'gradlew.bat' : './gradlew', [':app:assembleDebug'], android);

mkdirSync(output, { recursive: true });
const apk = join(output, 'machun1-debug.apk');
copyFileSync(join(android, 'app/build/outputs/apk/debug/app-debug.apk'), apk);
console.log(`已生成 Android 测试 APK ${apk}`);
