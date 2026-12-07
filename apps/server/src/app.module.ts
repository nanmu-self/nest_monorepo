import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR, APP_FILTER } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { PrismaModule } from '@/prisma/prisma.module';
import { UsersModule } from '@/users/users.module';
import { AuthModule } from '@/auth/auth.module';
import { QiniuModule } from '@/qiniu/qiniu.module';
import { HealthModule } from '@/health/health.module';
import { AppLoggerModule } from '@/logger/logger.module';
import { TransformInterceptor } from '@/interceptors/transform.interceptor';
import { AllExceptionFilter } from '@/filters/all-exception.filter';

/**
 * 全局限流兜底阈值：单 IP 每分钟 300 次。
 *
 * 这只是「防失控」的底线，不是业务配额——正常后台操作（列表分页、搜索、
 * 切换页面）远低于它。敏感接口用 @Throttle 单独收紧（登录是 5 次/分钟）。
 * 需要更精细的配额时改这里，或在具体路由上覆盖。
 */
const GLOBAL_THROTTLE = { ttl: 60_000, limit: 300 };

@Module({
  imports: [
    AppLoggerModule,
    PrismaModule,
    // ThrottlerModule 自身是 @Global()，在这里 forRoot 后全应用可用。
    // 必须放在 AppModule 而不是 AuthModule：全局 ThrottlerGuard 依赖
    // THROTTLER_OPTIONS，挂在业务模块里会让「兜底限流」的语义与
    // 「登录限流」耦合在一起。
    ThrottlerModule.forRoot([GLOBAL_THROTTLE]),
    UsersModule,
    AuthModule,
    QiniuModule,
    HealthModule,
  ],
  controllers: [],
  providers: [
    // 全局拦截器：统一成功响应封套 { code: 0, data: T, message: 'ok' }
    { provide: APP_INTERCEPTOR, useClass: TransformInterceptor },
    // 全局过滤器：统一错误响应封套 { code: number, message: string, data?: any }
    { provide: APP_FILTER, useClass: AllExceptionFilter },
    // 全局限流兜底：所有路由默认受 GLOBAL_THROTTLE 约束。
    // 路由上的 @Throttle 会覆盖阈值（登录 5 次/分钟），
    // @SkipThrottle 则整体跳过（健康检查探针）。
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    // 注意：RolesGuard 刻意**不**注册成全局守卫。
    //
    // Nest 的守卫执行顺序是「全局 -> 控制器 -> 路由」，全局守卫先于
    // 路由上的 @UseGuards(JwtAuthGuard) 执行——那时 request.user 还没挂上，
    // RolesGuard 读不到角色，任何 @Roles 路由都会被误判成无权限。
    //
    // 正确用法是在路由上按顺序声明：
    //   @UseGuards(JwtAuthGuard, RolesGuard) @Roles(UserRole.ADMIN)
    // 顺序不能反：JwtAuthGuard 先认证（401），RolesGuard 再授权（403）。
  ],
})
export class AppModule {}
