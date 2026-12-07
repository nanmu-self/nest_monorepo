import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import type { INestApplication } from '@nestjs/common';
import { UserRole } from '@app/shared';
import { createTestApp, PrismaMock, makeUserRow } from '../../test/create-test-app';

/**
 * 用户列表分页计数与角色更新的行为测试。
 *
 * 两条主线：
 *   1. 分页 total 必须来自数据库的 COUNT(*)，而不是「拉全量 id 再数长度」。
 *      后者在表大起来时会把整张表的主键搬进 Node 内存。
 *   2. update 写入路径**不能**手动传 updated_at——契约上的 `@onUpdate(now())`
 *      会自动填，显式传值会覆盖生成器。
 */
describe('用户列表分页与角色更新', () => {
  let app: INestApplication;
  let prisma: PrismaMock;

  const adminToken = () =>
    jwt.sign(
      { sub: 1, email: 'admin@example.com', role: UserRole.ADMIN },
      process.env.JWT_SECRET!,
      { expiresIn: '1h' },
    );

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    prisma.rows = [makeUserRow(), makeUserRow({ id: 2, email: 'b@example.com' })];
    prisma.firstResult = null;
    prisma.updateResult = null;
    prisma.aggregateResult = { total: 137 };
    prisma.lastUpdateData = null;
    prisma.calls.length = 0;
  });

  describe('分页计数', () => {
    it('total 取自 aggregate 的 count()，与当前页行数无关', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/users?page=1&pageSize=2')
        .set('Authorization', `Bearer ${adminToken()}`)
        .expect(200);

      // 当前页只有 2 行，但总数是 aggregate 报的 137——
      // 若实现退化成「数当前页」，这里会得到 2。
      expect(res.body.data.total).toBe(137);
      expect(res.body.data.list).toHaveLength(2);
    });

    it('空结果集时 total 为 0（count() 不返回 null）', async () => {
      prisma.rows = [];
      prisma.aggregateResult = { total: 0 };

      const res = await request(app.getHttpServer())
        .get('/api/v1/users?page=1&pageSize=10')
        .set('Authorization', `Bearer ${adminToken()}`)
        .expect(200);

      expect(res.body.data.total).toBe(0);
      expect(res.body.data.list).toEqual([]);
    });

    it('计数不再拉取全量行（不额外发一条 select id 的查询）', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/users?page=2&pageSize=2')
        .set('Authorization', `Bearer ${adminToken()}`)
        .expect(200);

      // 旧实现会为计数额外建一个 select('id') 集合；
      // 现在计数走 aggregate，select 只应出现一次（数据查询）。
      const selectCalls = prisma.calls.filter((c) => c.method === 'select');
      expect(selectCalls).toHaveLength(1);
      // 且这次 select 投影的是完整业务列，不含 password_hash
      expect(selectCalls[0]!.args).toEqual(['id', 'email', 'role', 'created_at', 'updated_at']);
    });

    it('带搜索时分页仍返回 { list, total }', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/users?page=1&pageSize=10&search=admin')
        .set('Authorization', `Bearer ${adminToken()}`)
        .expect(200);

      expect(res.body.data).toHaveProperty('total', 137);
      expect(Array.isArray(res.body.data.list)).toBe(true);
    });

    it('不传分页参数时保持旧行为：返回纯数组', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/users')
        .set('Authorization', `Bearer ${adminToken()}`)
        .expect(200);

      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.data).toHaveLength(2);
    });
  });

  describe('角色更新', () => {
    it('管理员可改角色，且响应带回 updated_at', async () => {
      prisma.updateResult = makeUserRow({ id: 7, role: UserRole.USER });

      const res = await request(app.getHttpServer())
        .patch('/api/v1/users/7/role')
        .set('Authorization', `Bearer ${adminToken()}`)
        .send({ role: UserRole.USER })
        .expect(200);

      expect(res.body.data.role).toBe(UserRole.USER);
      expect(res.body.data).toHaveProperty('updated_at');
      expect(res.body.data).not.toHaveProperty('password_hash');
    });

    it('update 的 payload 不含 updated_at（交由契约的 @onUpdate 生成器）', async () => {
      prisma.updateResult = makeUserRow();

      await request(app.getHttpServer())
        .patch('/api/v1/users/1/role')
        .set('Authorization', `Bearer ${adminToken()}`)
        .send({ role: UserRole.USER })
        .expect(200);

      expect(prisma.lastUpdateData).toEqual({ role: UserRole.USER });
      expect(prisma.lastUpdateData).not.toHaveProperty('updated_at');
    });

    it('目标用户不存在返回 404', async () => {
      prisma.updateResult = null;

      const res = await request(app.getHttpServer())
        .patch('/api/v1/users/999/role')
        .set('Authorization', `Bearer ${adminToken()}`)
        .send({ role: UserRole.USER })
        .expect(404);

      expect(res.body.code).toBeDefined();
    });

    it('非法角色被 ValidationPipe 拒绝（400）', async () => {
      await request(app.getHttpServer())
        .patch('/api/v1/users/1/role')
        .set('Authorization', `Bearer ${adminToken()}`)
        .send({ role: 'superadmin' })
        .expect(400);
    });

    it('非管理员返回 403 + AUTH_FORBIDDEN', async () => {
      const userToken = jwt.sign(
        { sub: 2, email: 'b@example.com', role: UserRole.USER },
        process.env.JWT_SECRET!,
        { expiresIn: '1h' },
      );

      const res = await request(app.getHttpServer())
        .patch('/api/v1/users/1/role')
        .set('Authorization', `Bearer ${userToken}`)
        .send({ role: UserRole.ADMIN })
        .expect(403);

      expect(res.body.code).toBe(10103);
    });

    it('未认证返回 401（不是 403）', async () => {
      await request(app.getHttpServer())
        .patch('/api/v1/users/1/role')
        .send({ role: UserRole.ADMIN })
        .expect(401);
    });
  });
});
