import { INestApplication, ValidationPipe, VersioningType } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { CORS_ORIGIN, SWAGGER_ENABLED } from './config/env';

/**
 * 挂载 Swagger 文档（/api/docs）。
 *
 * 无需配置 servers：@nestjs/swagger 能识别 URI 版本化，
 * 记录的 path 已自带 /api/v1、/api/v2 前缀，默认 server（当前 origin）即可。
 */
function setupSwagger(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle('Admin API')
    .setDescription('管理后台 API。统一响应封套：`{ code: 0, data, message }`。')
    .setVersion('1.0')
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document, {
    swaggerOptions: { persistAuthorization: true }, // 刷新页面保留 Bearer token
  });
}

/**
 * 统一应用配置，供 main.ts 复用。
 */
export function setupApp(app: INestApplication) {
  // 接管 Nest 全局 logger：模块加载、路由映射、AllExceptionFilter 的错误日志
  // 全部路由到 pino（配合 main.ts 的 bufferLogs，启动期日志也不丢）。
  // 必须放在最前：后续 setupApp 里若有日志调用也能走 pino。
  app.useLogger(app.get(Logger));

  // 优雅关闭：注册 SIGTERM / SIGINT 监听，收到信号后 Nest 依次调用
  // onModuleDestroy / beforeApplicationShutdown / onApplicationShutdown。
  // 不开的话容器滚动更新时 PrismaService.onModuleDestroy 不会执行，
  // 连接池不会 close()——进程被 SIGKILL 掉，数据库侧只能等 TCP 超时回收连接。
  app.enableShutdownHooks();

  // 安全响应头。helmet 只用 res.setHeader，不依赖 Express 专有 API，
  // 因此与 NodeAdapter 兼容。
  //
  // contentSecurityPolicy / crossOriginEmbedderPolicy 显式关掉：
  // 前者对纯 JSON API 没有意义，却会让 Swagger UI 的内联脚本与样式全部被拦、
  // 文档页直接白屏；后者会阻止前端跨域读取响应（前端与 API 不同源时）。
  // 其余头（X-Content-Type-Options、X-Frame-Options、Referrer-Policy、
  // Strict-Transport-Security 等）保持默认。
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    }),
  );

  app.setGlobalPrefix('api');

  app.enableVersioning({
    type: VersioningType.URI,
    defaultVersion: ['1', '2'],
  });

  app.enableCors({
    origin: CORS_ORIGIN,
    credentials: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );

  if (SWAGGER_ENABLED) {
    setupSwagger(app);
  }
}
