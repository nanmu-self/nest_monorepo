import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { UserRole } from '@app/shared';
import { JWT_SECRET } from '@/config/env';

/**
 * JWT 策略配置。
 *
 * 从 Authorization: Bearer <token> 头提取 Token，
 * 使用 JWT_SECRET 验证签名，验证通过后将 payload
 * 挂载到 Request.user 上。
 */
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor() {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: JWT_SECRET,
    });
  }

  /**
   * 验证通过后调用，返回值会被挂载到 Request.user
   *
   * role 从载荷里带出来，RolesGuard 直接读它做授权判断（省一次查库）。
   * 旧 token（签发于加 role 之前）载荷里没有 role，这里兜底成普通用户：
   * 宁可用最低权限，也不要因为字段缺失把请求判成 500 或误当成管理员。
   */
  validate(payload: { sub: number; email: string; role?: UserRole }) {
    return {
      id: payload.sub,
      email: payload.email,
      role: payload.role ?? UserRole.USER,
    };
  }
}
