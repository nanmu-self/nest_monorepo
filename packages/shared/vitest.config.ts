import { defineConfig } from 'vitest/config';

/**
 * shared 包测试配置。
 *
 * 纯 TS 单测，不需要 SWC / 装饰器支持（vitest 默认的 esbuild 转译足够）。
 *
 * 测试文件放在 src 下、命名 *.test.ts，与源码就近；
 * 它们不参与构建——tsup 的 entry 只声明了 index 与 http/index，
 * `tsc -p tsconfig.build.json` 的 include 也是 src，
 * 所以测试文件不会被打进 dist（下面用 exclude 显式排除，避免未来 entry 变更时漏进来）。
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    exclude: ['node_modules', 'dist'],
  },
});
