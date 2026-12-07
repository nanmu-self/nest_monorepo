import { Test, type TestingModule } from '@nestjs/testing';
import { NodeAdapter } from '@nestjs/platform-node';
import type { INestApplication } from '@nestjs/common';
import { AppModule } from '@/app.module';
import { PrismaService } from '@/prisma/prisma.service';
import { setupApp } from '@/bootstrap';

/**
 * e2e 测试的应用工厂。
 *
 * 关键点：PrismaService 被整体替换成 mock，因此测试**不需要真实数据库**。
 * PrismaService 的真实实现会在模块初始化时 `connect()`，而 DATABASE_URL
 * 在测试环境指向一个必然连不上的地址（见 test/setup-env.ts）——
 * 不 mock 的话每个测试文件都会在启动阶段卡住或报错。
 *
 * 走 `setupApp` 而不是手工复刻配置：全局前缀、URI 版本化、CORS、
 * ValidationPipe、helmet、优雅关闭都在那里，测试才能覆盖真实请求链路。
 * 只把 Swagger 关掉（SWAGGER_ENABLED=false，见 setup-env）——
 * 文档页与断言无关，且会拖慢启动。
 */

/** 可在测试里按需改写的 mock 行 */
export interface MockUserRow {
  id: number;
  email: string;
  password_hash?: string;
  role?: string;
  created_at: { toString(): string };
  updated_at: { toString(): string };
}

/**
 * 构造一条假的 Prisma User 行。
 *
 * timestamptz 在 Prisma 8 读出来是 Temporal.Instant（不是 Date），
 * mapper 只依赖 `toString()`，所以这里用最小结构模拟即可。
 */
export function makeUserRow(overrides: Partial<MockUserRow> = {}): MockUserRow {
  return {
    id: 1,
    email: 'admin@example.com',
    password_hash: '$2a$10$invalidhashforcomparisononly000000000000000000000000',
    role: 'admin',
    created_at: { toString: () => '2026-01-01T00:00:00Z' },
    updated_at: { toString: () => '2026-01-02T00:00:00Z' },
    ...overrides,
  };
}

/**
 * PrismaService 的最小可用 mock。
 *
 * `orm.User` 的链式方法（select / where / limit / offset）都返回自身，
 * 终端方法 `.all()` / `.first()` 由测试通过 `rows` 与 `firstResult` 控制。
 * 这样不需要为每个用例重新搭一套查询构造器。
 */
export class PrismaMock {
  /** `.all()` 返回的行 */
  rows: MockUserRow[] = [];
  /** `.first()` 返回的行；null 表示查不到 */
  firstResult: MockUserRow | null = null;
  /** `.update()` 返回的行；null 表示 where 没命中任何行 */
  updateResult: MockUserRow | null = null;
  /** `.aggregate((a) => ({ total: a.count() }))` 返回的聚合结果 */
  aggregateResult: Record<string, unknown> = { total: 0 };
  /** 记录最近一次 where 收到的条件构造器调用，便于断言过滤行为 */
  readonly calls: { method: string; args: unknown[] }[] = [];
  /** 记录最近一次 update 收到的 data，便于断言「没手动写 updated_at」 */
  lastUpdateData: Record<string, unknown> | null = null;

  /** ping 抛错可模拟数据库不可达 */
  pingError: Error | null = null;

  /**
   * 构造链式查询集合。
   *
   * select / where / orderBy / limit / offset 都返回自身（链式），
   * 终端方法 `.all()` / `.first()` / `.aggregate()` / `.update()` 读当前的
   * `rows` / `firstResult` / `aggregateResult` / `updateResult`。
   * 用箭头函数而非 `const self = this`，避免 this 别名。
   */
  private collection() {
    const chain = {
      select: (...args: unknown[]) => {
        this.calls.push({ method: 'select', args });
        return chain;
      },
      where: (...args: unknown[]) => {
        this.calls.push({ method: 'where', args });
        return chain;
      },
      orderBy: (...args: unknown[]) => {
        this.calls.push({ method: 'orderBy', args });
        return chain;
      },
      limit: (...args: unknown[]) => {
        this.calls.push({ method: 'limit', args });
        return chain;
      },
      offset: (...args: unknown[]) => {
        this.calls.push({ method: 'offset', args });
        return chain;
      },
      all: async () => this.rows,
      first: async () => this.firstResult,
      aggregate: async (_fn: unknown) => this.aggregateResult,
      update: async (data: Record<string, unknown>) => {
        this.lastUpdateData = data;
        return this.updateResult;
      },
    };
    return chain;
  }

  readonly orm = {
    User: {
      select: (...args: unknown[]) => {
        this.calls.push({ method: 'select', args });
        return this.collection();
      },
      where: (...args: unknown[]) => {
        this.calls.push({ method: 'where', args });
        return this.collection();
      },
      // 计数走顶层 aggregate（不带 where 时直接挂在模型上），
      // 所以模型自身也要有 aggregate 终端。
      aggregate: async (_fn: unknown) => this.aggregateResult,
    },
  };

  async ping() {
    if (this.pingError) throw this.pingError;
  }

  async connect() {}
  async close() {}
}

/**
 * 创建并初始化测试应用。
 *
 * @param prisma 可传入自定义 mock；默认新建一个
 */
export async function createTestApp(prisma: PrismaMock = new PrismaMock()): Promise<{
  app: INestApplication;
  prisma: PrismaMock;
  moduleRef: TestingModule;
}> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  })
    // PrismaModule 是 @Global()，这里覆盖它的 provider
    .overrideProvider(PrismaService)
    .useValue(prisma)
    .compile();

  const app = moduleRef.createNestApplication<INestApplication>(new NodeAdapter());
  setupApp(app);
  await app.init();

  return { app, prisma, moduleRef };
}
