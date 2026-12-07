import { SetMetadata } from '@nestjs/common';
import type { UserRole } from '@app/shared';

/** 路由所需角色的元数据 key */
export const ROLES_KEY = 'roles';

/**
 * 声明访问该路由所需的角色。
 *
 * 必须与 `JwtAuthGuard` 一起使用（RolesGuard 依赖 `request.user`）：
 *
 * ```ts
 * @UseGuards(JwtAuthGuard, RolesGuard)
 * @Roles(UserRole.ADMIN)
 * @Delete(':id')
 * remove() {}
 * ```
 *
 * 语义是「或」：`@Roles(UserRole.ADMIN, UserRole.USER)` 表示任一角色即可。
 * 需要「与」语义（同时具备多个角色）时改用权限位或自定义 guard。
 *
 * 不加 `@Roles` 的路由不受 RolesGuard 限制——守卫只在读到元数据时才校验，
 * 因此可以安全地把 RolesGuard 挂成全局守卫。
 */
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);
