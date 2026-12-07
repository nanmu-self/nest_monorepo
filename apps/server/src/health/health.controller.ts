import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HealthCheck, HealthCheckService, type HealthIndicatorResult } from '@nestjs/terminus';
import { SkipThrottle } from '@nestjs/throttler';
import { PrismaService } from '@/prisma/prisma.service';

/**
 * 健康检查接口（公开，无需认证）。
 *
 * 供 Docker / K8s / 负载均衡探针使用，路由挂载在 /api/v1/health 与 /api/v2/health。
 * 数据库不可达时由 terminus 抛出 503，经 AllExceptionFilter 统一封套，
 * 探针只需要看 HTTP 状态码即可判定存活。
 *
 * Prisma 8 移除了 PrismaClient，@nestjs/terminus 的 PrismaHealthIndicator
 * （依赖 v7 客户端）不再可用，这里改为自定义指标：跑一条最便宜的
 * SELECT id ... LIMIT 1 验证连通性，超时 1s——探针要的是快速失败，
 * 不是完整查询能力。
 */
const PING_TIMEOUT_MS = 1000;

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  @HealthCheck()
  // 探针不限流：K8s liveness/readiness 与 LB 健康检查是高频固定流量，
  // 被限流返回 429 会让编排器把健康实例判成不健康并重启。
  // 限流对探针也没有意义——它不携带凭证、参数固定、没有放大效应。
  @SkipThrottle()
  @ApiOperation({ summary: '健康检查（含数据库连通性）' })
  @ApiOkResponse({ description: '服务与数据库均可用' })
  check() {
    return this.health.check([
      async (): Promise<HealthIndicatorResult> => {
        try {
          await Promise.race([
            this.prisma.ping(),
            new Promise((_, reject) =>
              setTimeout(() => reject(new Error('database ping timeout')), PING_TIMEOUT_MS),
            ),
          ]);
          return { database: { status: 'up' } };
        } catch {
          // 必须「返回」down，而不是让异常穿透。
          //
          // terminus 的 HealthCheckExecutor 用 Promise.allSettled 跑指标：
          // rejected 的指标会 `throw error` 原样穿透，落到 AllExceptionFilter
          // 变成 500；而返回 `{ status: 'down' }` 才会被归入 errors、
          // 由 HealthCheckService 抛 ServiceUnavailableException（503）。
          //
          // 探针按状态码判定存活：500 与 503 在 K8s 里都会判为不健康，
          // 但 503 才是语义正确的答案（依赖不可用，而非服务自身出错），
          // 也在 LB / 告警规则里区分得开。
          //
          // 这里只放固定文案，不透传 error.message：
          // 数据库连接错误里常带主机名、端口、用户名甚至连接串片段。
          return {
            database: {
              status: 'down',
              // 详情留在服务端日志里（terminus 会记一条 error），
              // 响应体只给探针需要的结论
              message: 'database unreachable',
            },
          };
        }
      },
    ]);
  }
}
