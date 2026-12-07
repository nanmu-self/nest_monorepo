import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createTestApp, PrismaMock } from '../../test/create-test-app';

/**
 * 限流与请求 ID 的行为测试。
 *
 * 覆盖 P1 引入的三件事：
 *   - 登录接口 5 次/分钟，且不因全局 guard 双重计数
 *   - 健康检查 @SkipThrottle，探针高频调用不被限
 *   - X-Request-Id 沿用 / 生成 / 非法值丢弃
 *
 * 限流计数是进程内内存态，vitest 配置里已关掉文件并行
 * （fileParallelism: false + maxWorkers: 1），避免互相污染配额。
 */
describe('限流与请求 ID', () => {
  let app: INestApplication;
  let prisma: PrismaMock;

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  it('X-Request-Id：入站合法值被沿用并回写响应头', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/health')
      .set('X-Request-Id', 'my-trace-abc123')
      .expect(200);

    expect(res.headers['x-request-id']).toBe('my-trace-abc123');
  });

  it('X-Request-Id：未传时生成 UUID 形态', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health').expect(200);

    const id = res.headers['x-request-id'];
    expect(id).toBeDefined();
    // 生成的是 UUID v4
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  });

  it('X-Request-Id：含非法字符的值被丢弃并重新生成（防日志注入）', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/health')
      .set('X-Request-Id', 'bad value with spaces')
      .expect(200);

    // 不能原样回写：含空格的值会让日志行被伪造，且 setHeader 会抛 ERR_INVALID_CHAR
    expect(res.headers['x-request-id']).not.toBe('bad value with spaces');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it('X-Request-Id：超长值被丢弃', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/health')
      .set('X-Request-Id', 'a'.repeat(200))
      .expect(200);

    expect(res.headers['x-request-id']).not.toBe('a'.repeat(200));
    expect(res.headers['x-request-id'].length).toBeLessThanOrEqual(64);
  });

  it('健康检查连续调用不被限流（@SkipThrottle 生效）', async () => {
    // 全局兜底是 300 次/分钟；探针每几秒一次，远超这个频率的调用也不该 429
    for (let i = 0; i < 12; i++) {
      const res = await request(app.getHttpServer()).get('/api/v1/health');
      expect(res.status).not.toBe(429);
    }
  });

  it('登录接口第 6 次起返回 429（阈值正好 5，无双重计数）', async () => {
    prisma.firstResult = null;

    // 前 5 次：放行（业务上是 401 凭证错误，不是 429）
    for (let i = 1; i <= 5; i++) {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'a@example.com', password: 'x' });
      expect(res.status, `第 ${i} 次不应被限流`).not.toBe(429);
    }

    // 第 6 次：429
    const blocked = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'a@example.com', password: 'x' })
      .expect(429);

    expect(blocked.body.code).toBe(429);
  });
});
