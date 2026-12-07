/**
 * 用户角色常量，前后端共享。
 *
 * 与 `apps/server/prisma/contract.prisma` 的 `enum user_role` 一一对应。
 * 单一真理源是契约（数据库用 CHECK 约束强制取值）——这里只是把字面量
 * 导出成带类型的常量，避免前后端各写一遍魔法字符串导致漂移。
 *
 * 新增角色时必须同步改契约并跑 `pnpm db:emit` + 迁移，
 * 否则数据库会拒绝写入新取值（CHECK 约束）。
 */
export const UserRole = {
  ADMIN: 'admin',
  USER: 'user',
} as const;

export type UserRole = (typeof UserRole)[keyof typeof UserRole];

/** 所有合法角色值（用于校验与遍历） */
export const ALL_USER_ROLES: readonly UserRole[] = Object.values(UserRole);
