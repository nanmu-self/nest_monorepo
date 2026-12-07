/**
 * 测试启动期环境变量。
 *
 * `@/config/env` 在模块加载时就做硬校验（缺失 / 不合法 / 占位密钥直接 throw），
 * 且它顶部自行 `import 'dotenv/config'`——若本机存在 `apps/server/.env`，
 * 会被读进来覆盖这里的值，导致测试依赖开发者本机配置。
 *
 * 因此这里用 dotenv 的 `override` 语义反过来做：先清空可能从 .env 泄漏的
 * 相关变量，再写入测试专用值。测试因此是确定性的，不受本机 .env 影响。
 */

// 必须在任何业务模块 import 之前清空，否则 dotenv 已把值注入 process.env
for (const key of [
  'NODE_ENV',
  'PORT',
  'TRUST_PROXY',
  'DATABASE_URL',
  'CORS_ORIGIN',
  'SWAGGER_ENABLED',
  'LOG_LEVEL',
  'JWT_SECRET',
  'QINIU_ACCESS_KEY',
  'QINIU_SECRET_KEY',
  'QINIU_BUCKET',
  'QINIU_REGION',
  'QINIU_DOMAIN',
]) {
  delete process.env[key];
}

process.env.NODE_ENV = 'test';
// 0 = 由内核分配空闲端口，避免并行跑测试时撞端口
process.env.PORT = '0';
// 测试里默认不信任代理：req.ip 取 socket 地址，X-Forwarded-For 不可伪造。
// 需要验证 trust proxy 行为的用例自行构造适配器，不依赖这个全局值。
process.env.TRUST_PROXY = 'false';
// 指向一个必然连不上的地址：测试不依赖真实数据库（PrismaService 被 mock），
// 万一有代码绕过 mock 真的去连库，会快速失败而不是连上开发库污染数据。
process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:1/test';
process.env.CORS_ORIGIN = 'http://localhost:5173';
process.env.SWAGGER_ENABLED = 'false';
// 静音：测试输出只保留断言信息，不要被 pino 的访问日志淹没
process.env.LOG_LEVEL = 'fatal';
// 长度 >= 32 且不在占位密钥黑名单里（见 config/env.ts）
process.env.JWT_SECRET = 'test-only-jwt-secret-0123456789abcdefghijklmnop';
