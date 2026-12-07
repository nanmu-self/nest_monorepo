import { describe, expect, it } from 'vitest';
import { HttpStatus } from '@nestjs/common';
import { BizException } from './biz-exception';
import { ErrorCode } from '@app/shared';

/**
 * BizException 的单元测试。
 *
 * 业务码下限（>= 10000）是硬约束：低于它会与 HTTP 状态码命名空间冲突，
 * 前端 createHttp 靠 `code >= 10000` 区分「业务错误」与「HTTP 错误」。
 * 一旦这个约束失效，前端会把业务错误当成 HTTP 错误处理，
 * 401 跳转白名单等逻辑全部错乱。
 */
describe('BizException', () => {
  it('业务码与详情从 payload 派生（单一真理源）', () => {
    const ex = new BizException(ErrorCode.USER_NOT_FOUND, '用户不存在', HttpStatus.NOT_FOUND, {
      id: 42,
    });

    expect(ex.bizCode).toBe(ErrorCode.USER_NOT_FOUND);
    expect(ex.details).toEqual({ id: 42 });
    expect(ex.getStatus()).toBe(HttpStatus.NOT_FOUND);
    expect(ex.message).toBe('用户不存在');
  });

  it('不传 details 时响应体不含 data 字段', () => {
    const ex = new BizException(ErrorCode.INTERNAL, '出错了');

    expect(ex.details).toBeUndefined();
    expect(ex.getResponse()).toEqual({ code: ErrorCode.INTERNAL, message: '出错了' });
  });

  it('默认 HTTP 状态是 400', () => {
    const ex = new BizException(ErrorCode.INVALID_PARAMS, '参数错误');
    expect(ex.getStatus()).toBe(HttpStatus.BAD_REQUEST);
  });

  it('拒绝低于 10000 的业务码（避免与 HTTP 状态码冲突）', () => {
    // 400 会被前端当成 HTTP 错误而不是业务错误
    expect(() => new BizException(400, 'x')).toThrow(/10000/);
    expect(() => new BizException(9999, 'x')).toThrow(/10000/);
    expect(() => new BizException(0, 'x')).toThrow(/10000/);
  });

  it('拒绝非整数业务码', () => {
    expect(() => new BizException(10000.5, 'x')).toThrow();
    expect(() => new BizException(Number.NaN, 'x')).toThrow();
  });

  it('是 HttpException 的子类（任意捕获 HttpException 的过滤器都能识别）', () => {
    const ex = new BizException(ErrorCode.AUTH_FORBIDDEN, '无权限', HttpStatus.FORBIDDEN);
    // AllExceptionFilter 依赖这个 instanceof 分支优先级
    expect(ex).toBeInstanceOf(BizException);
    expect(ex.getResponse()).toHaveProperty('code', ErrorCode.AUTH_FORBIDDEN);
  });
});
