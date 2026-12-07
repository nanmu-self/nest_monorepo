import { defineConfig } from 'vitest/config';
import swc from 'unplugin-swc';

/**
 * 服务端测试配置。
 *
 * 为什么必须挂 unplugin-swc：Nest 的 DI 与全局 ValidationPipe 都依赖
 * `emitDecoratorMetadata` 反射出的设计期类型（`design:paramtypes` /
 * `design:type`）。vitest 默认用 esbuild 转译 TS，而 esbuild 明确不支持
 * emitDecoratorMetadata——不挂这个插件的话，依赖注入会拿不到构造函数参数、
 * DTO 校验会静默失效，测试「通过」但测的不是真实行为。
 *
 * swc 选项与 `.swcrc` / `tsconfig.json` 保持一致：
 * legacyDecorator + decoratorMetadata（Nest 12 用的是 legacy 装饰器语义）。
 * 这里不读 `.swcrc`，避免测试与构建走两套配置漂移。
 *
 * `@/` 别名由 vitest 的 resolve.alias 解析（与 tsconfig paths 对齐），
 * 不依赖 SWC 的 paths（SWC 只负责转译，不负责模块解析）。
 */
export default defineConfig({
  plugins: [
    swc.vite({
      jsc: {
        parser: { syntax: 'typescript', decorators: true, dynamicImport: true },
        transform: { legacyDecorator: true, decoratorMetadata: true },
        target: 'es2022',
        // keepClassNames：装饰器开启时类名必须保留，
        // Nest 用 `constructor.name` 做 provider token 与日志上下文。
        keepClassNames: true,
      },
      sourceMaps: true,
    }),
  ],
  resolve: {
    alias: {
      '@': new URL('./src/', import.meta.url).pathname.replace(/\/$/, ''),
    },
  },
  test: {
    // Node 环境：服务端测试不需要 DOM
    environment: 'node',
    // 测试文件与源码同目录（就近放置），命名 *.spec.ts
    include: ['src/**/*.spec.ts'],
    // 启动期注入环境变量：@/config/env 在模块加载时就硬校验，
    // 缺失直接 throw，所以必须在任何 import 之前设好。
    // 用 setupFiles 而不是 vitest 的 `env` 选项——env 只影响被测模块的
    // process.env 快照，setupFiles 能确保在测试文件求值前完成。
    setupFiles: ['./test/setup-env.ts'],
    // e2e 走 supertest 起真实 HTTP 服务。
    // 限流计数是进程内内存态，文件并行会互相污染配额，所以强制串行。
    // 注意：真正生效的是 fileParallelism——maxWorkers 在 forks pool 下
    // 不会让多个文件共用一个进程（每个文件仍各起一个 worker），
    // 串行执行已足够保证配额可预测，这里不加 maxWorkers 以免误导。
    pool: 'forks',
    fileParallelism: false,
  },
});
