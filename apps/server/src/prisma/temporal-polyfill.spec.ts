import { describe, expect, it } from 'vitest';

/**
 * Temporal 全局对象的回归测试。
 *
 * 背景（这是一个真实踩过的坑，不是假想）：
 *   契约的 `created_at` / `updated_at` 是 `TimestamptzTemporal(6)`，
 *   codec `pg/timestamptz-temporal@1` 解码时调用 `findTemporal()`：
 *   先读 `globalThis.Temporal`，读不到才用 fallback。
 *   而 fallback **只由 target 的 control 入口注册**（CLI 迁移路径），
 *   应用运行时走的 `@prisma/orm-postgres/runtime` → `target/runtime` 不注册。
 *
 *   后果：Node 22/24（无全局 Temporal）下，只要真的查一次带 timestamptz 的表，
 *   解码就抛 `cannot decode a value because this runtime has no global Temporal
 *   implementation`，登录 / 用户列表等接口全部 500。
 *
 *   单元测试测不出来——PrismaService 被 mock 了，压根不会走 codec 解码。
 *   所以这里直接断言「模块被加载后全局 Temporal 可用」，把 `src/prisma/temporal-polyfill.ts`
 *   那行 import 钉住：谁删掉它，这个用例立刻红。
 *
 * 注意：本文件**不能**在顶部静态 import 被测模块——静态 import 会被提升到
 * 所有语句之前，若 polyfill 装载恰好已被别的模块触发，断言就失去意义。
 * 这里用动态 import 确保「先断言现状，再装载，再断言结果」。
 */
describe('Temporal 全局对象', () => {
  it('装载前：当前 Node 运行时没有全局 Temporal（前提成立才说明本测试有意义）', () => {
    // 若将来 Node 原生支持 Temporal，此断言会失败——那时可以删掉本测试
    // 与 src/prisma/temporal-polyfill.ts 的 import（polyfill 是条件安装，不会覆盖原生）。
    expect(Reflect.get(globalThis, 'Temporal')).toBeUndefined();
  });

  it('装载 src/prisma/temporal-polyfill 后全局 Temporal 可用', async () => {
    await import('./temporal-polyfill');

    const temporal = Reflect.get(globalThis, 'Temporal') as
      { Instant: { from(text: string): { toString(): string } } } | undefined;

    expect(temporal).toBeDefined();
    // codec 实际会用到的是 Instant.from(...)（timestamptz 解码路径）
    expect(typeof temporal!.Instant).toBe('function');
    expect(temporal!.Instant.from('2026-01-02T03:04:05.123456Z').toString()).toBe(
      '2026-01-02T03:04:05.123456Z',
    );
  });

  it('契约里出现的其余 temporal 类型同样可用', async () => {
    await import('./temporal-polyfill');

    const temporal = Reflect.get(globalThis, 'Temporal') as Record<string, unknown>;
    // contract.d.ts 声明了 date / time / timestamp / timestamptz 四种 temporal codec，
    // 任一缺失都会在对应列上抛同样错误。
    for (const name of ['Instant', 'PlainDate', 'PlainDateTime', 'PlainTime', 'ZonedDateTime']) {
      expect(typeof temporal[name], `Temporal.${name} 不可用`).toBe('function');
    }
  });
});
