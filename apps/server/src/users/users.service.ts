import { Injectable } from '@nestjs/common';
import type { UserDTO, UserListDTO, UserRole } from '@app/shared';
import { PrismaService } from '@/prisma/prisma.service';
import { mapUserToDTO } from './user.mapper';

/**
 * 分页/查询参数。
 *
 * 未传 page/pageSize 时走“全量查询”分支，保持与旧接口的兼容行为。
 */
export interface FindUsersOptions {
  page?: number;
  pageSize?: number;
  search?: string;
}

/** 查询用户列表时始终投影的列（不含 password_hash） */
const USER_COLUMNS = ['id', 'email', 'role', 'created_at', 'updated_at'] as const;

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(options?: FindUsersOptions): Promise<UserDTO[] | UserListDTO> {
    const { page, pageSize, search } = options ?? {};

    if (typeof page === 'number' && typeof pageSize === 'number') {
      const offset = (page - 1) * pageSize;

      let dataCollection = this.prisma.orm.User.select(...USER_COLUMNS);
      let countCollection = this.prisma.orm.User;
      if (search) {
        dataCollection = dataCollection.where((u) => u.email.like(`%${search}%`));
        countCollection = countCollection.where((u) => u.email.like(`%${search}%`));
      }

      // 数据与计数并行发出：两条查询互不依赖，串行会白等一个 RTT。
      const [users, totals] = await Promise.all([
        dataCollection.limit(pageSize).offset(offset).all(),
        // 顶层 aggregate 终端：数据库里 COUNT(*)，只回一个数字。
        // 注意 count() 是 number 且空集返回 0（非 null），无需 ?? 0。
        countCollection.aggregate((aggregate) => ({ total: aggregate.count() })),
      ]);

      return { list: users.map(mapUserToDTO), total: totals.total };
    }

    let collection = this.prisma.orm.User.select(...USER_COLUMNS);
    if (search) {
      collection = collection.where((u) => u.email.like(`%${search}%`));
    }
    const users = await collection.all();
    return users.map(mapUserToDTO);
  }

  /**
   * 修改用户角色。
   *
   * 这是模板里第一个 update 写入路径，用来演示 `updated_at` 的维护方式：
   * **业务代码不需要碰 updated_at**——契约上声明的
   * `@onCreate(now()) @onUpdate(now())` 会让客户端在每次 update 时自动填入当前时刻
   * （见 prisma/contract.prisma 与 contract.json 的 `execution.mutations.defaults`）。
   *
   * 显式传入 updated_at 反而会覆盖生成器，所以这里刻意不写。
   *
   * @returns 更新后的用户；目标不存在时返回 null
   */
  async updateRole(id: number, role: UserRole): Promise<UserDTO | null> {
    const updated = await this.prisma.orm.User.where((u) => u.id.eq(id))
      .select(...USER_COLUMNS)
      .update({ role });

    return updated ? mapUserToDTO(updated) : null;
  }
}
