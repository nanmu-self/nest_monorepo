import { Controller, Post, Body, Get, UseGuards, Request } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { LoginResponse, UserDTO } from '@app/shared';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from '@/guards/jwt-auth.guard';
import { LoginDto } from './dto/login.dto';

/**
 * 认证相关接口。
 *
 * 登录接口公开，其他接口需 JWT Token 认证。
 */
@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  /**
   * 用户登录
   *
   * 限流：单 IP 每分钟最多 5 次，防止密码暴力破解。
   * 这里不再挂 @UseGuards(ThrottlerGuard)——AppModule 已注册全局 guard，
   * 再挂一次会让同一次请求计数两次（5 次的配额实际只放行 3 次）。
   */
  @Post('login')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: '用户登录' })
  @ApiOkResponse({ description: '登录成功，返回 JWT 与用户信息' })
  @ApiUnauthorizedResponse({ description: '邮箱或密码错误' })
  async login(@Body() body: LoginDto): Promise<LoginResponse> {
    return this.authService.login(body);
  }

  /**
   * 获取当前登录用户信息
   */
  @Get('profile')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: '获取当前登录用户信息' })
  @ApiOkResponse({ description: '当前用户信息' })
  async getProfile(@Request() req: { user: { id: number } }): Promise<UserDTO> {
    return this.authService.getProfile(req.user.id);
  }
}
