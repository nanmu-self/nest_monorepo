import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseIntPipe,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsNumber, IsOptional, IsString } from 'class-validator';
import { ALL_USER_ROLES, UserRole } from '@app/shared';
import type { UserDTO, UserListDTO } from '@app/shared';

import { UsersService } from './users.service';
import { JwtAuthGuard } from '@/guards/jwt-auth.guard';
import { RolesGuard } from '@/guards/roles.guard';
import { Roles } from '@/decorators/roles.decorator';

/**
 * 用户查询参数。
 *
 * 必须使用 class（不能是 interface），否则 ValidationPipe 的反射校验会静默失效。
 *
 * 注意：ValidationPipe 未开启 enableImplicitConversion，query 参数默认是 string，
 * number 字段必须显式 @Type(() => Number) 转换，否则 service 里的
 * `typeof page === 'number'` 判断永远为 false，会退化到全量查询分支。
 */
export class QueryUsersDto {
  /** 页码（从 1 开始） */
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  page?: number;

  /** 每页条数 */
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  pageSize?: number;

  /** 按邮箱模糊搜索 */
  @IsOptional()
  @IsString()
  search?: string;
}

/** 修改用户角色的请求体 */
export class UpdateUserRoleDto {
  /**
   * 目标角色。
   *
   * `@IsIn(ALL_USER_ROLES)` 复用 shared 的常量列表，与契约 enum 同源——
   * 新增角色只需改契约 + shared，不用在这里补字符串。
   * 即便这里漏了校验，数据库的 CHECK 约束也会拒（见 contract.prisma 的 enum 注释）。
   */
  @IsIn(ALL_USER_ROLES)
  role!: UserRole;
}

@ApiTags('users')
@ApiBearerAuth()
@Controller('users')
// 守卫顺序不能反：JwtAuthGuard 先认证（无凭证 401），
// RolesGuard 再授权（角色不符 403）。反了会把「未登录」误报成「无权限」。
@UseGuards(JwtAuthGuard, RolesGuard)
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  // RBAC 示例：用户列表只对管理员开放。
  // 这是模板里第一个用到角色限制的路由——按你的业务需要增删 @Roles，
  // 不加 @Roles 的路由只要过了 JwtAuthGuard 就放行。
  @Roles(UserRole.ADMIN)
  @ApiOperation({
    summary: '查询用户（支持分页与邮箱搜索）',
    description:
      '传 page/pageSize 时返回 { list, total }；不传时返回全量数组（旧行为）。仅管理员可访问。',
  })
  @ApiOkResponse({ description: '用户列表（不含密码哈希），分页时附带 total' })
  async findAll(@Query() query: QueryUsersDto): Promise<UserDTO[] | UserListDTO> {
    return this.usersService.findAll({
      page: query.page,
      pageSize: query.pageSize,
      search: query.search?.trim() || undefined,
    });
  }

  /**
   * 修改用户角色（管理员）。
   *
   * 存在的意义是给模板一个**真实的 update 写入路径**，好让 `updated_at`
   * 的自动维护有处可验：请求体里没有、service 里也不写 updated_at，
   * 它由契约上的 `@onUpdate(now())` 在客户端补上。
   */
  @Patch(':id/role')
  @Roles(UserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '修改用户角色',
    description: '仅管理员。updated_at 由契约的 @onUpdate(now()) 自动维护，无需传参。',
  })
  @ApiOkResponse({ description: '更新后的用户（updated_at 已刷新）' })
  async updateRole(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdateUserRoleDto,
  ): Promise<UserDTO> {
    const updated = await this.usersService.updateRole(id, body.role);
    if (!updated) {
      throw new NotFoundException('用户不存在');
    }
    return updated;
  }
}
