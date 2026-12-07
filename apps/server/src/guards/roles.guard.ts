import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { UserRole } from '@app/shared';
import { ErrorCode } from '@app/shared';
import { BizException } from '@/common/biz-exception';
import { ROLES_KEY } from '@/decorators/roles.decorator';

/** JwtStrategy.validate() 挂到 request.user 上的形状 */
interface RequestUser {
  id: number;
  email: string;
  role: UserRole;
}

/**
 * 角色守卫（RBAC 的授权环节）。
 *
 * 与 `JwtAuthGuard` 的分工：
 *   - JwtAuthGuard 回答「你是谁」（认证，401）
 *   - RolesGuard   回答「你能做这件事吗」（授权，403）
 *
 * 两者必须同时挂（`@UseGuards(JwtAuthGuard, RolesGuard)`，顺序不能反）：
 * RolesGuard 读 `request.user.role`，而 `request.user` 是 JwtStrategy 校验
 * 通过后才挂上的。顺序反了会在无 token 时报 403 而不是 401，
 * 前端无法区分「需要登录」与「权限不足」。
 *
 * 角色来源是 **JWT 载荷**而非查库：省掉每个请求一次数据库往返，
 * 代价是角色变更要等 token 过期或重新登录才生效（模板当前 7 天有效期）。
 * 对「后台管理」这种角色很少变的场景可接受；
 * 若需要即时生效，改成在守卫里按 `request.user.id` 查库，或缩短 token 有效期。
 *
 * 无 `@Roles` 元数据时直接放行——所以可以安全地挂成全局守卫，
 * 现有路由不受影响，只有显式标注的路由才受限。
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    // getAllAndOverride：方法上的 @Roles 覆盖类上的
    const requiredRoles = this.reflector.getAllAndOverride<UserRole[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    // 未声明角色要求 -> 不限制
    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest<{ user?: RequestUser }>();
    const user = request.user;

    // 理论上不会走到这里：JwtAuthGuard 排在前面，无凭证时已经 401 了。
    // 留着是为了防止有人只挂 RolesGuard 忘了挂 JwtAuthGuard——
    // 那时必须明确拒绝，而不是因为 user 为 undefined 就放行。
    if (!user) {
      throw new BizException(ErrorCode.AUTH_TOKEN_INVALID, '请先登录', HttpStatus.UNAUTHORIZED);
    }

    if (!requiredRoles.includes(user.role)) {
      throw new BizException(
        ErrorCode.AUTH_FORBIDDEN,
        '权限不足，无法执行该操作',
        HttpStatus.FORBIDDEN,
      );
    }

    return true;
  }
}
