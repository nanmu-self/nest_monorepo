import { NestFactory } from '@nestjs/core';
import { NodeAdapter } from '@nestjs/platform-node';
import { AppModule } from './app.module';
import { setupApp } from './bootstrap';
// env 模块自身加载 dotenv，无需在此先 import 'dotenv/config'
import { PORT, TRUST_PROXY } from './config/env';

async function bootstrap() {
  // bufferLogs：把 useLogger(pino) 之前的启动期日志先缓存，
  // 待 setupApp 接管 logger 后统一回放，避免 Nest 模块加载日志
  // 一半走默认 console、一半走 pino 的割裂输出。
  // HTTP 适配器换成 @nestjs/platform-node 的 NodeAdapter：直接跑在 node:http 上，
  // 不再经过 Express。中间件仍是 connect 风格，但只保证 Express 兼容子集
  // （NodeRequest / NodeResponse），不要再写依赖 Express 专有 API 的中间件。
  //
  // trustProxy 只能在构造时传（不是 Express 的 app.set('trust proxy')）：
  // 它决定 req.ip / req.ips / req.protocol 是否读 X-Forwarded-* 头。
  // 挂在 Nginx/LB 后面却不开，限流会把所有用户算成同一个代理 IP。
  const app = await NestFactory.create(AppModule, new NodeAdapter({ trustProxy: TRUST_PROXY }), {
    bufferLogs: true,
  });
  setupApp(app);
  await app.listen(PORT);
}
bootstrap();
