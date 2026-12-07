import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { createHttp } from './create-http';
import type { CreateHttpOptions } from './types';
import { HttpError } from '../errors';
import { ErrorCode } from '../constants/error-codes';

/**
 * createHttp 的行为测试。
 *
 * 这是前后端契约的另一半（服务端由 TransformInterceptor / AllExceptionFilter 封套，
 * 前端在这里解包）。两边任何一边改坏，另一边都不会报错——只会静默拿到错数据，
 * 所以这里逐条钉住解包规则。
 *
 * fetch 用 vi.stubGlobal 替换，不发真实请求。
 */

/**
 * 构造一个假的 fetch Response。
 *
 * 用真实的 `Response` 而不是手写对象字面量：alova 的 fetch adapter 会对
 * 返回值调 `response.clone()`，还会读 `response.headers`——
 * 手写对象缺这两个成员会在 adapter 层就抛错，测不到 createHttp 自己的逻辑。
 */
function jsonResponse(body: unknown, init: { status?: number; statusText?: string } = {}) {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    statusText: init.statusText ?? '',
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('createHttp', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /**
   * 构造测试用 http 实例。
   *
   * statesHook 是 alova 的必填项（用于响应式状态），但这些测试只验证
   * 请求/响应处理链路、不涉及 React/Vue 的状态同步，所以传 undefined。
   * 用 `Omit` + 显式补齐，让调用方只需关心自己关心的选项。
   */
  const makeHttp = (options: Partial<Omit<CreateHttpOptions, 'statesHook'>> = {}) =>
    createHttp({
      baseURL: '/api/v1',
      // 测试不涉及响应式状态，statesHook 传 undefined（alova 允许）
      statesHook: undefined as unknown as CreateHttpOptions['statesHook'],
      ...options,
    });

  describe('成功响应解封套', () => {
    it('code === 0 时返回 data', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ code: 0, data: { id: 1 }, message: 'ok' }));

      const http = makeHttp();
      const result = await http.Get<{ id: number }>('/users/me');

      expect(result).toEqual({ id: 1 });
    });

    it('非标准封套原样返回（如健康检查、第三方代理）', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ status: 'ok', details: {} }));

      const http = makeHttp();
      const result = await http.Get('/health');

      expect(result).toEqual({ status: 'ok', details: {} });
    });
  });

  describe('业务错误（2xx 但 code !== 0）', () => {
    it('抛出 HttpError 并携带业务码', async () => {
      fetchMock.mockResolvedValue(
        jsonResponse({ code: ErrorCode.USER_NOT_FOUND, message: '用户不存在' }),
      );

      const http = makeHttp();

      await expect(http.Get('/users/999')).rejects.toMatchObject({
        name: 'HttpError',
        bizCode: ErrorCode.USER_NOT_FOUND,
        message: '用户不存在',
      });
    });

    it('错误封套没有 data 字段时仍被识别（回归：曾被误判为非标准封套）', async () => {
      // AllExceptionFilter 只在有详情时才写 data，
      // 所以业务错误响应常常只有 { code, message }。
      // 早期 isApiResponse 要求 data 必须存在，这类响应会被原样返回、
      // 错误被静默吞掉——这里钉住修复。
      fetchMock.mockResolvedValue(
        jsonResponse({ code: ErrorCode.STORAGE_NOT_CONFIGURED, message: '对象存储未配置' }),
      );

      const onError = vi.fn();
      const http = makeHttp({ onError });

      const error = (await http.Get('/storage/token').catch((e: unknown) => e)) as HttpError;

      expect(error).toBeInstanceOf(HttpError);
      expect(error.bizCode).toBe(ErrorCode.STORAGE_NOT_CONFIGURED);
      expect(onError).toHaveBeenCalledOnce();
    });

    it('触发 onError 回调', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ code: ErrorCode.INTERNAL, message: '炸了' }));

      const onError = vi.fn();
      const http = makeHttp({ onError });

      await expect(http.Get('/x')).rejects.toBeInstanceOf(HttpError);
      expect(onError).toHaveBeenCalledOnce();
      expect(onError.mock.calls[0][0]).toBeInstanceOf(HttpError);
    });
  });

  describe('HTTP 错误（非 2xx）', () => {
    it('抛出 HttpError，status 为 HTTP 状态码', async () => {
      fetchMock.mockResolvedValue(
        jsonResponse({ code: 404, message: '记录不存在或已被删除' }, { status: 404 }),
      );

      const http = makeHttp();

      await expect(http.Get('/users/1')).rejects.toMatchObject({
        status: 404,
        message: '记录不存在或已被删除',
      });
    });

    it('HTTP 错误码不会被当成业务码（code < 10000）', async () => {
      fetchMock.mockResolvedValue(
        jsonResponse({ code: 400, message: '参数错误' }, { status: 400 }),
      );

      const http = makeHttp();

      const error = (await http.Get('/x').catch((e: unknown) => e)) as HttpError;
      expect(error.bizCode).toBeUndefined();
    });

    it('响应体不是 JSON 时不崩溃，message 退回 statusText', async () => {
      fetchMock.mockResolvedValue(
        new Response('<html>502</html>', {
          status: 502,
          statusText: 'Bad Gateway',
          headers: { 'Content-Type': 'text/html' },
        }),
      );

      const http = makeHttp();

      await expect(http.Get('/x')).rejects.toMatchObject({
        status: 502,
        message: 'Bad Gateway',
      });
    });

    it('网络错误（fetch 本身失败）status 为 0', async () => {
      fetchMock.mockRejectedValue(new Error('Failed to fetch'));

      const http = makeHttp();

      await expect(http.Get('/x')).rejects.toMatchObject({
        name: 'HttpError',
        status: 0,
      });
    });
  });

  describe('401 处理', () => {
    it('token 过期的 401 触发 onUnauthorized', async () => {
      fetchMock.mockResolvedValue(
        jsonResponse(
          { code: ErrorCode.AUTH_TOKEN_EXPIRED, message: '登录已过期' },
          { status: 401 },
        ),
      );

      const onUnauthorized = vi.fn();
      const http = makeHttp({ onUnauthorized });

      await expect(http.Get('/users')).rejects.toBeInstanceOf(HttpError);
      expect(onUnauthorized).toHaveBeenCalledOnce();
    });

    it('未携带 token 的 401（无业务码）也触发跳转', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ message: 'Unauthorized' }, { status: 401 }));

      const onUnauthorized = vi.fn();
      const http = makeHttp({ onUnauthorized });

      await expect(http.Get('/users')).rejects.toBeInstanceOf(HttpError);
      expect(onUnauthorized).toHaveBeenCalledOnce();
    });

    it('登录凭证错误的 401 不触发跳转（用户在登录页，跳转会冲掉错误提示）', async () => {
      fetchMock.mockResolvedValue(
        jsonResponse(
          { code: ErrorCode.AUTH_INVALID_CREDENTIALS, message: '邮箱或密码错误！' },
          { status: 401 },
        ),
      );

      const onUnauthorized = vi.fn();
      const http = makeHttp({ onUnauthorized });

      await expect(
        http.Post('/auth/login', { email: 'a@b.c', password: 'x' }),
      ).rejects.toMatchObject({ bizCode: ErrorCode.AUTH_INVALID_CREDENTIALS });
      // 关键断言：不能跳转
      expect(onUnauthorized).not.toHaveBeenCalled();
    });

    it('账号被注销的 401（USER_NOT_FOUND）仍触发跳转', async () => {
      fetchMock.mockResolvedValue(
        jsonResponse(
          { code: ErrorCode.USER_NOT_FOUND, message: '账号不存在或已被注销' },
          { status: 401 },
        ),
      );

      const onUnauthorized = vi.fn();
      const http = makeHttp({ onUnauthorized });

      await expect(http.Get('/users/me')).rejects.toBeInstanceOf(HttpError);
      expect(onUnauthorized).toHaveBeenCalledOnce();
    });
  });

  describe('token 注入', () => {
    it('getToken 返回值注入 Authorization 头', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ code: 0, data: null, message: 'ok' }));

      const http = makeHttp({ getToken: () => 'my-token' });

      await http.Get('/users');

      const [, requestInit] = fetchMock.mock.calls[0];
      expect(requestInit.headers.Authorization).toBe('Bearer my-token');
    });

    it('getToken 返回空时不注入 Authorization 头', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ code: 0, data: null, message: 'ok' }));

      const http = makeHttp({ getToken: () => null });

      await http.Get('/users');

      const [, requestInit] = fetchMock.mock.calls[0];
      expect(requestInit.headers?.Authorization).toBeUndefined();
    });
  });
});
