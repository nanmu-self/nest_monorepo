import { describe, expect, it } from 'vitest';
import { HttpError } from './errors';
import { ErrorCode } from './constants/error-codes';

/**
 * HttpError 与 ErrorCode 的单元测试。
 *
 * `status = 0` 约定为网络错误（fetch 本身失败），
 * `bizCode` 只在业务码 >= 10000 时存在——前端靠这两个字段
 * 区分「网络断了」「HTTP 错误」「业务错误」三种情况。
 */
describe('HttpError', () => {
  it('保留 status / message / data / bizCode', () => {
    const error = new HttpError(404, '记录不存在', { id: 1 }, ErrorCode.USER_NOT_FOUND);

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('HttpError');
    expect(error.status).toBe(404);
    expect(error.message).toBe('记录不存在');
    expect(error.data).toEqual({ id: 1 });
    expect(error.bizCode).toBe(ErrorCode.USER_NOT_FOUND);
  });

  it('status = 0 表示网络错误', () => {
    const error = new HttpError(0, '网络连接失败');
    expect(error.status).toBe(0);
    expect(error.bizCode).toBeUndefined();
  });

  it('bizCode 与 data 可省略', () => {
    const error = new HttpError(500, '服务器内部错误');
    expect(error.bizCode).toBeUndefined();
    expect(error.data).toBeUndefined();
  });

  it('data 为 null 时仍保留字段（区别于 undefined）', () => {
    const error = new HttpError(400, 'x', null);
    expect(error.data).toBeNull();
  });
});

describe('ErrorCode', () => {
  it('业务码全部 >= 10000，不与 HTTP 状态码冲突', () => {
    for (const [name, code] of Object.entries(ErrorCode)) {
      expect(code, `${name} = ${code}`).toBeGreaterThanOrEqual(10000);
    }
  });

  it('业务码互不重复', () => {
    const codes = Object.values(ErrorCode);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('认证类业务码落在 10100–10199', () => {
    const authCodes = [
      ErrorCode.AUTH_INVALID_CREDENTIALS,
      ErrorCode.AUTH_TOKEN_EXPIRED,
      ErrorCode.AUTH_TOKEN_INVALID,
      ErrorCode.AUTH_FORBIDDEN,
    ];
    for (const code of authCodes) {
      expect(code).toBeGreaterThanOrEqual(10100);
      expect(code).toBeLessThan(10200);
    }
  });
});
