import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createTestApp, PrismaMock } from '../../test/create-test-app';

/**
 * 统一响应封套的 e2e 测试。
 *
 * 覆盖两条互补的链路：
 *   - 成功：TransformInterceptor 包成 `{ code: 0, data, message: 'ok' }`
 *   - 失败：AllExceptionFilter 包成 `{ code, message, data? }`
 *
 * 这两条是前后端契约的地基（前端 createHttp 按它们解包），
 * 一旦被改坏，前端会静默拿到错误结构而不报错。
 */
describe('统一响应封套', () => {
  let app: INestApplication;
  let prisma: PrismaMock;

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  it('成功响应包成 { code: 0, data, message }', async () => {
    prisma.rows = [];
    prisma.firstResult = null;

    const res = await request(app.getHttpServer()).get('/api/v1/health').expect(200);

    // 健康检查走 terminus，返回值已自带 status 字段，
    // 但仍应被统一封套包一层
    expect(res.body.code).toBe(0);
    expect(res.body.message).toBe('ok');
    expect(res.body.data).toBeDefined();
  });

  it('未知路由返回 404 且走统一错误封套', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/does-not-exist').expect(404);

    // HTTP 状态码命名空间：code 等于 HTTP 状态码（不是业务码）
    expect(res.body.code).toBe(404);
    expect(typeof res.body.message).toBe('string');
    expect(res.body.message.length).toBeGreaterThan(0);
  });

  it('业务异常返回 5 位业务码，HTTP 状态由 header 表达', async () => {
    // 登录凭证错误：AUTH_INVALID_CREDENTIALS = 10100，HTTP 401
    prisma.firstResult = null;

    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@example.com', password: 'wrong' })
      .expect(401);

    expect(res.body.code).toBe(10100);
    expect(res.body.message).toBe('邮箱或密码错误！');
  });

  it('数据库不可达时健康检查返回 503 且错误信息不泄漏内部细节', async () => {
    prisma.pingError = new Error('connect ECONNREFUSED 127.0.0.1:1');

    const res = await request(app.getHttpServer()).get('/api/v1/health').expect(503);

    expect(res.body.code).toBe(503);
    // 响应体里不应出现连接串、主机名等内部信息
    expect(JSON.stringify(res.body)).not.toContain('ECONNREFUSED');

    prisma.pingError = null;
  });

  it('未携带 token 访问受保护接口返回 401 + AUTH_TOKEN_INVALID', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/users').expect(401);

    expect(res.body.code).toBe(10102);
  });

  it('v1 与 v2 两个版本路径都可用（defaultVersion: [1, 2]）', async () => {
    prisma.pingError = null;

    await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    await request(app.getHttpServer()).get('/api/v2/health').expect(200);
  });
});
