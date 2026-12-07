import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import type { INestApplication } from '@nestjs/common';
import { UserRole } from '@app/shared';
import { createTestApp, PrismaMock, makeUserRow } from '../../test/create-test-app';

/**
 * RBAC 角色授权的行为测试。
 *
 * 覆盖三条语义边界：
 *   - 角色匹配 -> 放行
 *   - 角色不符 -> 403 + AUTH_FORBIDDEN（10103）
 *   - 未认证 -> 401（不是 403）
 *
 * 最后一条最容易写错：JwtAuthGuard 必须排在 RolesGuard 前面，
 * 否则「没登录」会被报成「没权限」，前端无法区分该跳登录页还是该提示无权限。
 */
describe('RBAC 角色授权', () => {
  let app: INestApplication;
  let prisma: PrismaMock;

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  /** 签一个带指定角色的 token */
  const signToken = (role?: string) =>
    jwt.sign(
      { sub: 1, email: 'someone@example.com', ...(role ? { role } : {}) },
      process.env.JWT_SECRET!,
      { expiresIn: '1h' },
    );

  beforeEach(() => {
    prisma.rows = [makeUserRow()];
    prisma.firstResult = null;
  });

  it('管理员访问受限路由被放行', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${signToken(UserRole.ADMIN)}`)
      .expect(200);

    expect(res.body.code).toBe(0);
  });

  it('普通用户访问管理员路由返回 403 + AUTH_FORBIDDEN', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${signToken(UserRole.USER)}`)
      .expect(403);

    // AUTH_FORBIDDEN = 10103，ErrorCode 里早已预留但此前无人使用
    expect(res.body.code).toBe(10103);
    expect(res.body.message).toContain('权限');
  });

  it('未携带 token 返回 401 而不是 403（守卫顺序正确）', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/users').expect(401);

    // 关键：401 = 需要登录；403 = 已登录但无权限。混淆会让前端跳错页面
    expect(res.body.code).toBe(10102);
  });

  it('token 无效返回 401（不是 403）', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/users')
      .set('Authorization', 'Bearer not-a-valid-jwt')
      .expect(401);

    expect(res.body.code).toBe(10102);
  });

  it('旧 token（载荷无 role）降级为普通用户，不误判为管理员', async () => {
    // 加 role 字段之前签发的 token 仍然有效（未过期），
    // 但载荷里没有 role——JwtStrategy 兜底成 USER，
    // 绝不能因为字段缺失就放行或报 500。
    const res = await request(app.getHttpServer())
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${signToken()}`)
      .expect(403);

    expect(res.body.code).toBe(10103);
  });

  it('未标注 @Roles 的路由不受角色限制', async () => {
    // /auth/profile 只要过了 JwtAuthGuard 就放行，不校验角色
    prisma.firstResult = makeUserRow();

    const res = await request(app.getHttpServer())
      .get('/api/v1/auth/profile')
      .set('Authorization', `Bearer ${signToken(UserRole.USER)}`)
      .expect(200);

    expect(res.body.code).toBe(0);
    expect(res.body.data.role).toBe('admin');
  });

  it('响应里的 user 带 role 字段（前端据此控制 UI）', async () => {
    prisma.firstResult = makeUserRow({ role: 'admin' });

    const res = await request(app.getHttpServer())
      .get('/api/v1/auth/profile')
      .set('Authorization', `Bearer ${signToken(UserRole.ADMIN)}`)
      .expect(200);

    expect(res.body.data).toHaveProperty('role', 'admin');
  });
});
