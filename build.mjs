// 打包成可直接加载的扩展目录
//   node build.mjs            -> dist/（开发用，--watch 监听）
//   node build.mjs --stable   -> 测试/（稳定版，给浏览器手动测试）
import { build, context } from 'esbuild';
import { cp, mkdir, realpath, rm } from 'node:fs/promises';

const watch = process.argv.includes('--watch');
// 测试/ 可能是软链接（浏览器按扩展目录的真实路径算扩展 ID，目录不能换位置），写到它指向的目录
const outName = process.argv.includes('--stable') ? '测试' : 'dist';
const outdir = await realpath(outName).catch(() => outName);

/** @type {import('esbuild').BuildOptions} */
const options = {
  entryPoints: {
    content: 'src/main.ts',
    background: 'src/background/main.ts',
    permission: 'src/permission/permission.ts',
  },
  outdir,
  bundle: true,
  format: 'iife',
  target: 'chrome120',
  loader: { '.css': 'text' },
  legalComments: 'none',
  logLevel: 'info',
};

/**
 * MCP 桥接程序：harness 用 `node <扩展目录>/mcp-bridge.mjs` 启动，依赖全部打进单文件，用户不需要 npm install。
 * @type {import('esbuild').BuildOptions}
 */
const bridge = {
  entryPoints: { 'mcp-bridge': 'src/mcp/bridge.ts' },
  outdir,
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  // ws 的可选原生加速包，没有也能工作
  external: ['bufferutil', 'utf-8-validate'],
  // 打包进 ESM 的 CommonJS 依赖会用到 require
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  minify: true,
  legalComments: 'none',
  logLevel: 'info',
};

await rm(outdir, { recursive: true, force: true });
await mkdir(outdir, { recursive: true });
await cp('manifest.json', `${outdir}/manifest.json`);
await cp('assets', `${outdir}/assets`, { recursive: true });
await cp('src/permission/permission.html', `${outdir}/permission.html`);

if (watch) {
  await Promise.all([(await context(options)).watch(), (await context(bridge)).watch()]);
} else {
  await Promise.all([build(options), build(bridge)]);
}
