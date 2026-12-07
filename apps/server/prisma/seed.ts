/**
 * 数据库种子脚本。
 *
 * 跑法：
 *   cd apps/server
 *   pnpm db:seed
 *
 * Prisma 7 时代由 prisma.config.ts 的 migrations.seed 自动加载；
 * Prisma 8 的迁移体系不再内置 seed 钩子，需要手动执行（或在 CI 里调用）。
 *
 * 幂等设计：用 upsert 按 email 去重，
 * 多次执行不会因唯一约束冲突而失败。
 */
/* eslint-disable no-console -- CLI 脚本，console 是它的输出通道 */
import 'dotenv/config';
// 必须在建 client 之前求值：seed 会读写 timestamptz 列（created_at / updated_at），
// 而 runtime 入口不注册 Temporal fallback。详见该文件顶部注释。
import '../src/prisma/temporal-polyfill';
import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import type { Contract } from './contract';
import type { Varchar } from '@prisma/orm-postgres/target/codec-types';
import contractJson from './contract.json';
import * as bcrypt from 'bcryptjs';

/**
 * 种子用户列表。
 *
 * 添加新用户：在数组里多写一条对象即可。
 * 密码统一走 bcrypt hash 落库，源码里看到的明文不会被持久化。
 *
 * role 必须与契约的 `enum user_role` 取值一致（admin / user），
 * 否则数据库的 CHECK 约束会拒绝写入。
 */
const SEED_USERS = [
  {
    email: '157884200@qq.com',
    password: '123456',
    role: 'admin',
  },
] as const;

async function main() {
  // 与 PrismaService 同样的连接方式（Prisma 8 + @prisma/orm-postgres runtime）。
  // 这里不复用 PrismaService 是因为 seed 跑在 Nest 容器之外，
  // 没有 DI；自己建一个最直接。
  const db = postgres<Contract>({
    contract: contractFromJson<Contract>(contractJson),
    url: process.env['DATABASE_URL']!,
  });
  await db.connect();

  try {
    for (const seedUser of SEED_USERS) {
      const password_hash = await bcrypt.hash(seedUser.password, 10);
      await db.orm.public.User.upsert({
        // VarChar(N) 在类型上是 branded string（防长度混用），写入处需断言。
        // role 是 enum（字面量联合 'admin' | 'user'），不需要断言。
        create: {
          email: seedUser.email as Varchar<128>,
          password_hash: password_hash as Varchar<255>,
          role: seedUser.role,
        },
        // 已存在则把角色同步成种子里的值（角色是模板示例的一部分，
        // 改了 SEED_USERS 的 role 后重跑 seed 应该生效）；
        // 密码不动，避免覆盖用户改过的密码。
        update: { role: seedUser.role },
        // Prisma 8 的 upsert 不再从 update 推断冲突目标，必须显式给出唯一键
        conflictOn: { email: seedUser.email as Varchar<128> },
      });
      console.log(`已同步种子用户: ${seedUser.email} (role=${seedUser.role})`);
    }
  } finally {
    await db.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
