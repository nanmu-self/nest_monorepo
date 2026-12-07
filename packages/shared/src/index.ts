/**
 * `@app/shared` 根入口 -- 仅导出与运行时框架无关的类型/工具/常量。
 *
 * 需要 alova HTTP 客户端，请从 `@app/shared/http` 引入，
 * 避免服务端应用被拉入前端专用依赖。
 */
export { HttpError } from './errors';
export { ErrorCode } from './constants/error-codes';
export { UserRole, ALL_USER_ROLES } from './constants/user-role';
export type {
  UserDTO,
  UserListDTO,
  LoginRequest,
  LoginResponse,
  ApiResponse,
  UploadTokenResponse,
} from './contracts';
