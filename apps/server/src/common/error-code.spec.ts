import { describe, expect, it } from 'vitest';
import { ErrorCode } from '@app/shared';

/**
 * 业务错误码分段的单元测试。
 *
 * 分段约定（见 @app/shared 的 api-response.ts）：
 *   10000–10099 通用 / 10100–10199 认证授权 / 20100+ 业务域
 *
 * 这些区间是「约定」而非「类型约束」——TS 拦不住手滑写错，
 * 只能靠测试守住。冲突的后果很具体：前端按 code 分段决定
 * 是否清 token 跳登录页、是否弹错误提示。
 */
describe('ErrorCode 分段', () => {
  const entries = Object.entries(ErrorCode) as [string, number][];

  it('全部业务码都 >= 10000（不与 HTTP 状态码命名空间冲突）', () => {
    for (const [name, code] of entries) {
      expect(code, `${name} = ${code} 必须 >= 10000`).toBeGreaterThanOrEqual(10000);
    }
  });

  it('全部业务码都是整数', () => {
    for (const [name, code] of entries) {
      expect(Number.isInteger(code), `${name} = ${code} 必须是整数`).toBe(true);
    }
  });

  it('业务码互不重复', () => {
    const seen = new Map<number, string>();
    for (const [name, code] of entries) {
      const dup = seen.get(code);
      expect(dup, `${name} 与 ${dup} 的业务码都是 ${code}`).toBeUndefined();
      seen.set(code, name);
    }
  });

  it('通用段落在 10000–10099', () => {
    for (const name of ['INTERNAL', 'INVALID_PARAMS', 'NOT_FOUND'] as const) {
      const code = ErrorCode[name];
      expect(code).toBeGreaterThanOrEqual(10000);
      expect(code).toBeLessThan(10100);
    }
  });

  it('认证授权段落在 10100–10199', () => {
    for (const name of [
      'AUTH_INVALID_CREDENTIALS',
      'AUTH_TOKEN_EXPIRED',
      'AUTH_TOKEN_INVALID',
      'AUTH_FORBIDDEN',
    ] as const) {
      const code = ErrorCode[name];
      expect(code).toBeGreaterThanOrEqual(10100);
      expect(code).toBeLessThan(10200);
    }
  });

  it('业务域段从 20000 起', () => {
    for (const name of [
      'USER_NOT_FOUND',
      'USER_EMAIL_EXISTS',
      'STORAGE_TOKEN_FAILED',
      'STORAGE_FILE_NOT_FOUND',
      'STORAGE_DELETE_FAILED',
      'STORAGE_NOT_CONFIGURED',
    ] as const) {
      expect(ErrorCode[name]).toBeGreaterThanOrEqual(20000);
    }
  });
});
