import { NestFactory } from '@nestjs/core';
import { NodeAdapter } from '@nestjs/platform-node';
import { AppModule } from './app.module';
import { setupApp } from './bootstrap';
// env 模块自身加载 dotenv，无需在此先 import 'dotenv/config'
import { PORT } from './config/env';

async function bootstrap() {
  // bufferLogs：把 useLogger(pino) 之前的启动期日志先缓存，
  // 待 setupApp 接管 logger 后统一回放，避免 Nest 模块加载日志
  // 一半走默认 console、一半走 pino 的割裂输出。
  // HTTP 适配器换成 @nestjs/platform-node 的 NodeAdapter：直接跑在 node:http 上，
  // 不再经过 Express。中间件仍是 connect 风格，但只保证 Express 兼容子集
  // （NodeRequest / NodeResponse），不要再写依赖 Express 专有 API 的中间件。
  const app = await NestFactory.create(AppModule, new NodeAdapter(), { bufferLogs: true });
  setupApp(app);
  await app.listen(PORT);
}
bootstrap();
