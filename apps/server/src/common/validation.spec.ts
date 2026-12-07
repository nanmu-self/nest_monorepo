import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createTestApp, PrismaMock, makeUserRow } from '../../test/create-test-app';

/**
 * 全局 ValidationPipe 的行为测试。
 *
 * 这组测试守的是一条容易静默失效的边界：ValidationPipe 依赖
 * `emitDecoratorMetadata` 反射出的设计期类型。interface 在编译期被擦除，
 * 用它做 DTO 会让校验「通过」但实际没生效——所以这里显式验证校验真的在跑。
 *
 * 覆盖：
 *   - whitelist + forbidNonWhitelisted：多余字段被拒
 *   - query 的 number 字段经 @Type(() => Number) 转换（未开 implicit conversion）
 *   - 校验失败走统一错误封套
 */
describe('全局 ValidationPipe', () => {
  let app: INestApplication;
  let prisma: PrismaMock;

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  it('登录缺少必填字段返回 400', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'a@example.com' })
      .expect(400);

    expect(res.body.code).toBe(400);
    expect(res.body.message).toContain('密码');
  });

  it('邮箱格式非法返回 400 且文案可读', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'not-an-email', password: 'x' })
      .expect(400);

    expect(res.body.message).toContain('邮箱格式不正确');
  });

  it('forbidNonWhitelisted：多余字段被拒而不是静默丢弃', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'a@example.com', password: 'x', isAdmin: true })
      .expect(400);

    // 多余字段如果被静默丢弃（whitelist 但不 forbid），
    // 攻击者会以为提权参数生效了；这里必须明确拒绝
    expect(res.body.code).toBe(400);
    expect(res.body.message).toContain('isAdmin');
  });

  it('query 的 number 字段被 @Type(() => Number) 正确转换', async () => {
    // 需要先过 JWT；这里只关心 query 转换，因此直接验证
    // 「传了 page/pageSize 就走分页分支」——若转换失效，
    // service 的 typeof page === 'number' 判断会是 false，退化成全量数组。
    prisma.rows = [makeUserRow({ id: 1 }), makeUserRow({ id: 2, email: 'b@example.com' })];
    prisma.firstResult = null;

    const { default: jwt } = await import('jsonwebtoken');
    const token = jwt.sign(
      { sub: 1, email: 'admin@example.com', role: 'admin' },
      process.env.JWT_SECRET!,
      {
        expiresIn: '1h',
      },
    );

    const res = await request(app.getHttpServer())
      .get('/api/v1/users?page=1&pageSize=10')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    // 分页分支返回 { list, total }，全量分支返回数组
    expect(res.body.data).toHaveProperty('list');
    expect(res.body.data).toHaveProperty('total');
    expect(Array.isArray(res.body.data.list)).toBe(true);
  });

  it('query 传非数字的 page 被校验拦下', async () => {
    const { default: jwt } = await import('jsonwebtoken');
    const token = jwt.sign(
      { sub: 1, email: 'admin@example.com', role: 'admin' },
      process.env.JWT_SECRET!,
      {
        expiresIn: '1h',
      },
    );

    const res = await request(app.getHttpServer())
      .get('/api/v1/users?page=abc&pageSize=10')
      .set('Authorization', `Bearer ${token}`)
      .expect(400);

    expect(res.body.code).toBe(400);
  });
});
