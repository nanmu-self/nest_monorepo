# AGENTS.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repository

pnpm workspace monorepo template for full-stack admin services (general-purpose starter). Runtime targets Node ≥ 24 (Prisma 8 hard requirement) and pnpm ≥ 11. Root package is `{{projectName}}`; workspaces live under `apps/*` and `packages/*`.

- `apps/server` - NestJS 12 backend (`@app/server`), SWC-compiled, Prisma 8 (contract workflow) + PostgreSQL.
- `apps/web-admin` - React 19 admin UI (`@app/web-admin`) built with Vite 8 and the React Compiler Babel plugin.
- `packages/shared` - `@app/shared`, published via tsup + tsc into `dist/` and consumed as `workspace:*`. Uses **subpath exports** to keep framework-specific code isolated: root (`@app/shared`) exports framework-agnostic types/classes (`HttpError`, `ErrorCode` enum, API DTO types — `UserDTO`, `LoginRequest`, `LoginResponse`, `ApiResponse`, `UploadTokenResponse`); `@app/shared/http` exports the alova-based `createHttp` client. Server-side code that only needs shared types will not pull alova into its module graph.
- `packages/config-tailwind` - `@app/config-tailwind`, Tailwind 4 design tokens (`@theme` + `@layer components`) bundled via tsup. Consumed as `@import '@app/config-tailwind/styles.css'` from the consumer's CSS entry; has no JS API beyond the empty `index.ts` placeholder.
- `packages/ui` - `@app/ui`, shadcn-style components bundled via tsup. `lucide-react` and `react` are peer dependencies — consumers must install them themselves. Radix primitives + `cmdk` are regular `dependencies` (组件自包含，消费方无需安装).

## Common commands

Run from the repo root unless noted:

- `pnpm dev` - starts server (`nest start --watch`) and web-admin (`vite`) in parallel.
- `pnpm build` - `pnpm -r build` across all workspaces.
- `pnpm typecheck` - `tsc --build` walks the root Project References graph incrementally.
- `pnpm lint` / `pnpm lint:fix` - oxlint over the whole repo.
- `pnpm format` / `pnpm format:check` - Prettier.
- `pnpm clean` - removes every `dist` and `.tsbuildinfo`.

Inside `apps/server`:

- `pnpm migrate:create` - `prisma migration plan`：把契约变更生成可审查的 TS 迁移（graph-based）。
- `pnpm migrate:apply` - `prisma db migrate`：按迁移图推进数据库。
- `pnpm db:emit` / `db:infer` / `db:sign` - 契约编译 / 从线上库反推契约 / 给数据库写签名。
- `pnpm db:seed` - 幂等写入 `prisma/seed.ts` 里的 `SEED_USERS`（`upsert` 按 email 去重）。**上生产前改掉其中的明文密码或删除该文件。**
- `postinstall` runs `prisma contract emit`，重新产出 `prisma/contract.json` + `contract.d.ts`（两个都要提交进 git）。

- `pnpm test` - `pnpm -r test`，跑 shared（单测）+ server（e2e + 单测）。`pretest` 会先构建 `@app/shared`——server 消费它的 dist 产物，不构建会找不到导出。
  - 单包内：`cd apps/server && pnpm test`（或 `pnpm test:watch` 监听模式）。
  - server 的测试**不需要数据库**：`PrismaService` 在 `test/create-test-app.ts` 里被整体 mock，`DATABASE_URL` 指向一个必然连不上的地址。
  - server 用 **unplugin-swc** 转译（见 `vitest.config.mts`）：Nest 的 DI 与 `ValidationPipe` 依赖 `emitDecoratorMetadata`，vitest 默认的 esbuild 不支持它——去掉插件会让注入静默失效，测试「通过」但测的不是真实行为。
  - 测试文件是 `src/**/*.spec.ts`，**不进构建产物**（`tsconfig.build.json` 已排除）。新增测试辅助放 `apps/server/test/`。
  - 改全局行为（封套、限流、守卫、DTO 校验）时先看有没有对应 spec——它们钉住的是前后端契约，改坏不会报错只会静默错数据。

## Architecture

### TypeScript Project References

The root `tsconfig.json` has empty `files` and only lists references to `packages/shared`, `packages/config-tailwind`, `packages/ui`, `apps/server`, `apps/web-admin`. Every leaf project extends `tsconfig.base.json`, sets `composite: true`, and writes its build-info file under `node_modules/.tmp/`. When adding a workspace, add it to `tsconfig.json` references AND to `pnpm-workspace.yaml`, otherwise `pnpm typecheck` will not see it.

Path alias `@/*` -> `./src/*` is configured per-project (`apps/server/tsconfig.json`, `apps/server/.swcrc`, `apps/web-admin/tsconfig.app.json`, `apps/web-admin/vite.config.ts`). Match this in new subprojects if you want the alias to resolve at build AND runtime.

### Server (`apps/server`)

- **HTTP 适配器是 `@nestjs/platform-node` 的 `NodeAdapter`**（Nest 12 起比 Fastify 更快，直接跑在 `node:http` 上）：`main.ts` 里 `NestFactory.create(AppModule, new NodeAdapter(), ...)`，已移除 `@nestjs/platform-express` / `@types/express`。中间件仍是 connect 风格，但只保证 `NodeRequest` / `NodeResponse` 的 Express 兼容子集（`originalUrl`、`params`、`query`、`res.status/json/sendFile` 等）；新增中间件 / 异常过滤器不要用 Express 专有 API，全局过滤器 `AllExceptionFilter` 已改用 `NodeRequest` / `NodeResponse` 类型。
- Entry is `src/main.ts`, which delegates to `setupApp()` in `src/bootstrap.ts`. **dotenv is NOT loaded here** — `@/config/env` loads it on its own (top of the module), so anywhere that imports `@/config/env` triggers the load regardless of import order. `setupApp` sets global prefix `api`, URI versioning with `defaultVersion: ['1', '2']` (so any route without `@Version()` is served under both `/api/v1` and `/api/v2`), CORS from `CORS_ORIGIN` (comma-split), and a `ValidationPipe` with `whitelist`, `transform`, `forbidNonWhitelisted`. Reuse `setupApp` if you add a second entry (e.g. tests).
- Nest CLI uses the SWC builder (`nest-cli.json` -> `.swcrc`) with `legacyDecorator` + `decoratorMetadata` for Nest DI. If you add server-side decorators or reflection, keep those flags aligned in both `.swcrc` and `apps/server/tsconfig.json`.
- Prisma is wrapped in `PrismaModule` (`src/prisma/prisma.module.ts`), marked `@Global()`. It does **not** provide `DATABASE_URL` — that env var is validated at startup by `@/config/env` (which throws if missing) and `PrismaService` imports the already-validated `DATABASE_URL` constant. Consumers inject `PrismaService` directly; do not re-import `PrismaModule` into feature modules.
- **Prisma 8（contract 工作流）**：数据模型写在 `prisma/contract.prisma`（PSL，顶部必须 `// use prisma-next`）。没有 PrismaClient 类：`PrismaService` 用 `@prisma/orm-postgres/runtime` 的 `postgres()` 工厂创建客户端，`onModuleInit` 里 `connect()`。`PrismaService.orm` getter 返回 `client.orm.public`（即 Namespace），业务代码通过 `this.prisma.orm.User` 访问模型 Collection。查询写法：
  - `postgres()` 的参数是 `{ contract, url }`：contract 必须先经 `contractFromJson<Contract>(contractJson)`（`@prisma/orm-postgres/static`）校验，rc.25 起不再接受旧写法 `contractJson`。
  - `upsert()` 必须显式传 `conflictOn`（唯一键值），rc.25 起不再从 `update` 推断冲突目标。
  - `this.prisma.orm.User.where((u) => u.email.eq('test@example.com')).first()`
  - `this.prisma.orm.User.select('id', 'email').where((u) => u.email.like(`%search%`)).limit(10).offset(20).all()`
  - 终端方法：`.all()`（返回 AsyncIterableResult，可 await 得数组）、`.first()`（返回 Promise<Row | null>）等
  - 聚合：集合上**没有** `.count()` 终端。计数走顶层 `.aggregate((a) => ({ total: a.count() }))`——单条 SQL 的 `COUNT(*)`，只回一个数字（`number`，空集为 `0` 而非 `null`，无需 `?? 0`）。`count()` / `sum()` 等作为 `include()` 回调里的 to-many 关系归约器另有用处；分组聚合走 `.groupBy(...).aggregate(...)`。**不要**为计数去 `.select('id').all()` 再取 `.length`——那会把整表主键搬进 Node 内存
  - 写入终端：`.create(...)`、`.update({...})`（需先 `.where(...)`）、`.delete()`、`.upsert({ create, update, conflictOn })`
  - 链式方法：`.where(...)`、`.select(...)`、`.orderBy(...)`、`.limit(...)`、`.offset(...)`、`.cursor(...)`、`.include(...)`
  - 操作符：`.eq()`, `.neq()`, `.gt()`, `.gte()`, `.lt()`, `.lte()`, `.like()`, `.ilike()`, `.in([...])`, `.isNull()`, `.isNotNull()`
  - 改契约后先 `pnpm db:emit` 再做迁移。
- PSL 8 语法注意：原生类型写在类型位置（`Varchar(128)`、`TimestamptzTemporal(6)`，不是 `@db.VarChar`；`VarChar` 已弃用、`Timestamptz` 在 rc.25 已移除——需要 Temporal 用 `TimestamptzTemporal(6)`，需要 ISO 文本 / JS Date 用 `TimestamptzString(6)` / `TimestamptzJsDate(6)`）；`Varchar(N)` 在 TS 侧是 branded string，写入处需 `as Varchar<N>` 断言；timestamptz 读出是 `Temporal.Instant`（不是 Date）。连接串与扩展在 `prisma.config.ts`（`definePrismaConfig` + `@prisma/orm-postgres/config`），该文件被排除在 tsconfig 之外（CLI 经 jiti 评估）。
- **`updated_at` 由契约自动维护**：v8 没有 `@updatedAt` 这个属性，但有等价写法 `@onCreate(now())` / `@onUpdate(now())`（客户端写入时填值，可与数据库默认值 `@default(now())` 共存）。生成器声明落在 `contract.json` 的 `execution.mutations.defaults`。**业务代码不要手动写 `updated_at`**——显式传值会覆盖生成器（参考 `UsersService.updateRole`，只传 `{ role }`）。只在 update payload 非空时触发。
- **全局 `Temporal` 必须显式装载**：`src/prisma/temporal-polyfill.ts`（`import 'temporal-polyfill/global'`）由 `PrismaService` 与 `prisma/seed.ts` 在建 client 前 import。**不能删**——codec 解码 timestamptz 时调 `findTemporal()`（先读 `globalThis.Temporal`，否则用 fallback），而 fallback **只由 target 的 control 入口注册**（CLI 迁移路径），应用运行时走的 `runtime` → `target/runtime` 不注册；Node 22/24 无全局 Temporal（原生要到 ≥ 26.8.2），缺失时一查带时间戳的表就抛 `cannot decode a value because this runtime has no global Temporal implementation`。polyfill 的 `install()` 是**条件**安装，不会覆盖将来的原生实现。回归测试见 `src/prisma/temporal-polyfill.spec.ts`。`temporal-polyfill` 是 `@prisma/orm-postgres` 的非 optional peer，已在 `apps/server/package.json` 显式声明。
- `prisma/contract.json` + `contract.d.ts` 是确定性产物，提交进版本控制；`prisma db update`（开发直改）会同步写数据库签名。`@nestjs/terminus` 的 `PrismaHealthIndicator` 依赖 v7 客户端已弃用，健康检查走 `HealthController` 里的自定义指标（`PrismaService.ping()`）。
- Feature modules follow the `users/` shape: `*.module.ts`, `*.controller.ts`, `*.service.ts`, wired into `AppModule.imports`. Services select explicit columns to avoid leaking sensitive fields (see `UsersService.findAll` excluding `password_hash`) - preserve that habit when adding new tables.
- `UsersService` 已支持分页（`page`/`pageSize`）与邮箱模糊搜索（`search`），前端 `UsersPage` 对应实现了搜索框、每页条数选择器和分页控件。新增列表接口时参考该形状。分页的 `total` 走 `.aggregate()` 在数据库里 `COUNT(*)`，数据与计数用 `Promise.all` 并行发出。`PATCH /users/:id/role`（管理员）是模板里的 update 写入示例。
- **DTO 必须是 class**：全局 `ValidationPipe` 依赖 `emitDecoratorMetadata` 反射出的设计期类型做校验，interface 在编译期被擦除，会导致校验静默失效。SWC 构建器不支持 `@nestjs/swagger` 的 CLI 插件，所以 `@ApiProperty` / `@ApiPropertyOptional` 需要显式标注。
- **Query DTO 的 number 字段必须 `@Type(() => Number)`**：ValidationPipe 未开启 `enableImplicitConversion`，query 参数默认是 string，仅声明 `page?: number` 不会转换——`typeof page === 'number'` 判断会静默失败、走错分支（参考 `QueryUsersDto`，需配 `@IsNumber()`）。

#### Error handling & logging

- **统一错误封套**：`AllExceptionFilter` 把所有异常包装成 `{ code, message, data? }`。`BizException` 携带业务码（>= 10000），普通 HTTP 异常的 code 等于 HTTP 状态码。生产环境 500 错误会脱敏。
- **结构化日志**：`nestjs-pino` + `pino-http`，每个 HTTP 请求自动记一行（method、路径、状态码、耗时），携带 `reqId` 便于关联——`reqId` 优先沿用入站 `X-Request-Id`（跨实例可关联，格式非法则丢弃），否则生成 UUID，两种情况都回写响应头。敏感头（Authorization、Cookie）自动脱敏。健康检查路径不记访问日志。
- **业务异常**：继承 `HttpException`，在响应体里同时携带业务码和 HTTP 状态码。详见 `src/common/biz-exception.ts`。
- **Prisma 错误**：`AllExceptionFilter` 识别 Prisma 已知错误码（`P2002` 唯一约束冲突、`P2025` 记录未找到），映射为合适的 HTTP 状态码。

#### Rate limiting

- `ThrottlerModule.forRoot` 在 `AppModule`（不是 `AuthModule`），并注册了全局 `ThrottlerGuard`（`APP_GUARD`）：所有路由默认单 IP 300 req/min 兜底。
- 路由级覆盖用 `@Throttle({ default: { limit, ttl } })`（登录是 5 次/分钟），整体跳过用 `@SkipThrottle()`（健康检查已加，避免探针被限）。
- **不要在路由上再挂 `@UseGuards(ThrottlerGuard)`**：全局 guard 已生效，重复挂载会让一次请求计数两次（5 次配额实际只放行 3 次）。
- 限流按 `req.ip` 计，挂在反代后面必须配 `TRUST_PROXY`，否则所有用户共用一个配额。

#### RBAC（角色授权）

- 角色取值定义在 `packages/shared/src/constants/user-role.ts`（`UserRole.ADMIN` / `UserRole.USER`），与 `contract.prisma` 的 `enum user_role` 一一对应。**加角色必须先改契约**并跑 `db:emit` + 迁移——数据库有 CHECK 约束，写入未知取值会被拒。
- 用法：`@UseGuards(JwtAuthGuard, RolesGuard)` + `@Roles(UserRole.ADMIN)`。
  - **守卫顺序不能反**：JwtAuthGuard 先认证（401），RolesGuard 再授权（403）。反了会把「未登录」误报成「无权限」，前端无法区分该跳登录页还是该提示权限不足。
  - 多个角色是「或」语义：`@Roles(A, B)` 任一即可。
  - 不加 `@Roles` 的路由不受角色限制（只要过了 JwtAuthGuard）。
- **RolesGuard 刻意不注册成全局守卫**：Nest 的守卫顺序是「全局 → 控制器 → 路由」，全局守卫先于路由级 `JwtAuthGuard` 执行，那时 `request.user` 还没挂上，所有 `@Roles` 路由都会被误判。
- 角色从 **JWT 载荷**读（`JwtStrategy.validate` 返回 `role`），不查库：省一次往返，代价是角色变更要等 token 过期或重新登录才生效。需要即时生效就在守卫里按 `request.user.id` 查库。
- 旧 token（加 role 之前签发）载荷里没有 `role`，`JwtStrategy` 兜底成 `UserRole.USER`——用最低权限，绝不误判成管理员。
- 示例：`UsersController` 的 `GET /users` 已标 `@Roles(UserRole.ADMIN)`；`seed.ts` 的种子账号是 `admin`。

#### 生产化

- `setupApp` 里 `app.enableShutdownHooks()`：SIGTERM/SIGINT 会触发 `PrismaService.onModuleDestroy` 关闭连接池。**不要用 pnpm/npm 作为容器 entrypoint**——多一层父进程会吞掉信号，Dockerfile 的 `CMD` 直接用 `node dist/main.js` 让 node 成为 PID 1。
- `helmet` 已挂载，但**关闭了 `contentSecurityPolicy` 与 `crossOriginEmbedderPolicy`**：前者会让 Swagger UI 的内联脚本被拦而白屏，后者会阻止前端跨域读取响应。加安全头时注意这两项。
- `TRUST_PROXY` 是 `NodeAdapter` 的**构造选项**（`main.ts` 里 `new NodeAdapter({ trustProxy })`），不是 Express 的 `app.set('trust proxy')`——`NodeAdapter` 没有这个方法。
- `apps/server/Dockerfile` 用多阶段 + `pnpm deploy --prod`：`dist/prisma/prisma.service.js` 里 `require('../../prisma/contract.json')` 解析到 `apps/server/prisma/contract.json`（不在 dist 内，deploy 也不带），Dockerfile 显式拷了它。改产物路径时注意这条依赖。

### Web Admin (`apps/web-admin`)

- Vite dev server proxies `/api` to `VITE_SERVER_URL` (default `http://localhost:3000`); frontend code should always call `/api/...`, never a hardcoded host.
- React 19 with the React Compiler enabled via `@rolldown/plugin-babel` + `babel-plugin-react-compiler` (see `vite.config.ts`). tsconfig sets `erasableSyntaxOnly`, `verbatimModuleSyntax`, `noUnusedLocals/Parameters` - expect the compiler to reject non-erasable TS syntax (enum bodies, namespaces, param-properties in non-decorator classes) and unused bindings.
- HTTP client is `src/lib/http.ts`, an Alova instance built from `createHttp` in the shared package. Default `baseURL` is `/api/v1`, overridable with `VITE_API_BASE_URL`.
- **全局 button 样式约定（已根治的历史陷阱）**：`src/index.css` 的 `@layer base` 曾给所有原生 `<button>` 设过黑底白字 + `padding` + `border-radius: 980px` 的皮肤，结果 shadcn Button 的 outline / ghost / link variant **静态态刻意不声明背景与文字色、靠继承工作**，皮肤从继承口子灌入 —— outline 白字白底整颗隐身、ghost 图标按钮变黑胶囊（2026-10 在下游项目实测确诊）。现已把 base 层 button 退回**无外观 reset**（font / cursor / transition / active 缩放 / disabled 光标，零颜色零背景零圆角零内边距）。**硬约束：不要再往 base 层加回任何按钮外观**，也不要用裸 `<button>` 加 Tailwind utilities 手搓带背景色的按钮。
- **按钮外观归属**：常规文字按钮一律用 `@app/ui` 的 `Button`（variant: default / secondary / outline / ghost / destructive；链接按钮用 `<Button asChild><Link to="..."/></Button>`）；布局壳层的裸按钮用 components 层 class（`.btn-sidebar-toggle` / `.btn-logout`，胶囊形在各自 class 里声明）；列表行内图标按钮用 `.icon-btn`（危险操作追加 `.icon-btn-danger`）。**不要新建 `.btn-primary` 之类的全局快捷类** —— 会与共享包 Button 形成双真理源。若发现按钮配色与 shadcn 主题不符（`packages/ui/src/styles.css` 的语义 token），先查是否有哪层在给 button 灌皮肤，**而不是改 token**。
- **数据请求约定：** 参数/状态驱动的列表请求用 `useWatcher`（alova 默认 `abortLast`，只有最后一次请求的响应会写入状态，天然防竞态；支持 `debounce` 按监听项配置），一次性请求才用 `useRequest` + `send()`。

#### 列表页基建（TanStack Table + URL 状态）

新增列表页用这套现成基建，不要再手写 `<table>` + `useState` 分页：

- **`useTableUrlState`（`src/hooks/use-table-url-state.ts`）** —— 把分页 / 搜索 / 列过滤映射到 URL query（`page` / `pageSize` / `filter`）。刷新、分享链接、前进后退都能还原视图。与上游实现的两点刻意差异：搜索走**防抖 + `replace: true`**（每次击键都 push 历史的话，点一次后退要按几十次）；翻页仍然 push。
  **一个页面只能调一次**——hook 内部有本地 state + 定时器，多处调用会出现多个定时器互相打架。列表页把结果透传给表格组件，参考 `pages/users/use-users-list.ts` → `users-table.tsx` 的切分。
- **`components/data-table/`** —— `DataTableToolbar`（搜索 + 分面筛选 + 列显隐）、`DataTablePagination`（首/末页跳转 + 页码序列）、`DataTableColumnHeader`（排序列头菜单）、`DataTableBulkActions`（底部浮动批量条，含方向键/Home/End/Esc 导航与 `aria-live` 播报）。
- **服务端分页写法**：TanStack Table v9 的 `useTable` 必须开 `manualPagination: true` + 传 `pageCount`（由后端 `total` 换算）。不传的话 `table.getPageCount()` 会拿当前页的 10 行去算，分页控件永远显示「第 1 / 1 页」。
- **搜索框是受控组件**：`searchValue` / `onSearchChange` 由 hook 提供，不走 `table.setGlobalFilter`（服务端过滤时浏览器里不该再过滤一遍）。
- TanStack Table 已升到 v9（显式 feature 注册）：`src/components/data-table/features.ts` 集中声明 `dataTableFeatures`，表格 / 列 / 分页组件的类型都带 `DataTableFeatures` 泛型；新增 feature（或列级 meta 字段）只改这个文件，不再用 `declare module` 合并 `ColumnMeta`。v9 没有 `table.getState()`，状态从 `table.atoms.<slice>.get()`（或 `table.store.state`）读取。

#### 主题（深色模式）

- `ThemeProvider`（`src/context/theme-provider.tsx`）把 `light` / `dark` class 写到 `<html>`，偏好存 cookie（`admin-theme`，一年）。`useTheme` 在 `src/context/theme-context.ts` —— 与 Provider 分文件是因为 Fast Refresh 不允许一个文件混导出组件与 hook。
- `index.html` 有一段同步内联脚本，在样式加载前就把 class 落到 `<html>`，避免深色模式用户看到一帧白闪。
- `index.css` 的 `@layer base` 里 `:root` 定义 Apple 语义 token（`--text` / `--bg` / `--panel` / `--border` / `--action` / `--danger`），`.dark` 只覆盖这些 token，组件类本身不含颜色声明。
- **所有「黑色低透明度」底色一律走 `--overlay-1/2/3`**：深色模式下黑低透明度等于什么都没有，hover 反馈会静默消失。不要写死 `rgba(0,0,0,0.05)`。

### Shared package (`packages/shared`)

- **Build:** `tsup` emits ESM into `dist/` (one entry per subpath), then `tsc -p tsconfig.build.json` emits the `.d.ts` files. tsup's built-in dts pipeline has trouble with multi-entry `composite: true` projects, so we split the responsibilities. `pnpm dev` runs `tsup --watch`, which is why the root `dev` script starts shared alongside server + web-admin - server/web-admin depend on `dist/` at runtime.
- **Subpath exports:** `.` -> `dist/index.js` (framework-agnostic — `HttpError` class, `ErrorCode` enum, API DTO types); `./http` -> `dist/http/index.js` (alova client, also re-exports `HttpError` for convenience). Add new subpaths by extending both `tsup.config.ts` `entry` and the `exports` map in `package.json`.
- **Adding new business types:** Business DTOs (response/request shapes that the API exchanges) go under `src/contracts/<domain>.ts` (e.g. `src/contracts/user.ts`) and are re-exported from `src/contracts/index.ts` so the root `./` subpath picks them up. `ErrorCode` entries go in `src/constants/error-codes.ts` and follow the existing numeric ranges (10000–10099 generic, 10100–10199 auth, 20000+ per-domain — see the segment table at the top of that file).
- **`createHttp(options)`** builds an Alova instance. It injects `Authorization: Bearer <token>` from `getToken()`, calls `onUnauthorized()` on 401, and normalises non-2xx responses and network failures into `HttpError { status, message, data }` before rethrowing. The server's `AllExceptionFilter` wraps errors into the same `{ code, message, data? }` envelope used by successful responses, and `extractErrorMessage` reads `message` from that body. The `statesHook` must be injected by the caller (`ReactHook` in `apps/web-admin`), so shared stays framework-neutral.
- Consumers must declare `alova` (and their own states-hook adapter) as direct dependencies - shared no longer re-exports them at runtime.

### UI / styles packages (`packages/config-tailwind`, `packages/ui`)

Both packages are CSS-first — `tsup` bundles the JS entry and `onSuccess` copies the CSS file into `dist/`. Consumers import the CSS via `@import '@app/<pkg>/styles.css';` from their own CSS entry (see `apps/web-admin/src/index.css` for the canonical order: tailwind → tw-animate-css → config-tailwind → ui → consumer overrides).

- **`@app/config-tailwind`** — the design-token source of truth: brand color ramp (`--color-brand-50` through `--color-brand-900`), functional colors (`--color-success / -warning / -danger`), font families. Defines utility class shortcuts in `@layer components`: layout helpers (`.flex-center` / `.flex-between` / `.flex-col-center`, used by web-admin) plus `.btn-primary` / `.btn-ghost` / `.card`. Components added in the consumer's `@layer components` later in the cascade **override** these (same specificity, later wins).
  - **web-admin 刻意不使用 `.btn-primary` / `.btn-ghost` / `.card`**：按钮外观统一归 `@app/ui` 的 `Button`，卡片归 `Card` 组件，否则会形成双真理源（详见下文「按钮外观归属」）。只用布局类 `.flex-center` 等。
- **`@app/ui`** — shadcn-style semantic tokens (`--color-background / -foreground / -primary / -border / ...`) and the component set. `Button` uses cva variants (`variant` + `size`); `Field` is the form-binding primitive (uses `data-invalid` for error styling). Adding a new component: place it under `src/components/ui/`, re-export from `src/index.ts`, and let Tailwind's `@source './**/*.{ts,tsx,js}';` in `styles.css` auto-pick up cva classes — no separate consumer registration needed.
  - **现有组件**：表单类 `Input` / `Textarea` / `Label` / `Field` / `Checkbox` / `Switch`；展示类 `Card` / `Badge` / `Table` / `Avatar` / `Separator` / `Skeleton` / `Tabs` / `Collapsible`；浮层类 `Dialog` / `AlertDialog` / `Sheet` / `Popover` / `DropdownMenu` / `Select` / `Tooltip` / `Command`。`CommandDialog` 同时提供命令面板与组合框两种形态。
  - **色值一律 oklch**，不用 hex：同色相下改亮度不漂移，深浅模式过渡均匀，也方便 `color-mix()` 派生。图表色板 `--color-chart-1..5` 已内置，深浅各一套。

## Code style

- **界面文案一律中文**：面向用户的字符串（页面标题、按钮、占位符、错误提示、`aria-label` / `sr-only`、空状态文案、API `message` 兜底）全部用中文；注释和文档同理。唯一例外是**协议/标识类**的字面量——接口封套的 `message: 'ok'`、`error.name`、技术术语引用（代码示例里的 `import`/`from`）保持原样，改了反而对不上。
  - **注意英文复数后缀**：中文没有复数，不要跟上游实现一样拼 `{n > 1 ? 's' : ''}`。
  - 用户可见文案优先在**源头**改（服务端 `message` / `@app/ui` 组件默认值），而不是在各个前端调用点打补丁。
- oxlint config (`.oxlintrc.json`) enforces the `correctness` category as errors, plus `eqeqeq`, `no-var`, `prefer-const`, `no-unused-private-class-members`; `no-console` is a warning. `apps/web-admin/**` additionally enables the `react` plugin with `rules-of-hooks` and `only-export-components`.
- Prettier is the source of truth for formatting; run `pnpm format` before committing.
- Comments and docstrings in the existing code are written in Chinese - match that when editing nearby code.

## Adding a new feature module (server)

1. Create `src/<feature>/<feature>.module.ts`, `<feature>.controller.ts`, `<feature>.service.ts`
2. Wire the module into `AppModule.imports`
3. Add DTOs under `src/<feature>/dto/` — remember: **must be `class`**, not `interface`, for ValidationPipe to work. Add `@ApiProperty` / `@ApiPropertyOptional` for Swagger docs.
4. Add shared contract types in `packages/shared/src/contracts/<feature>.ts` and re-export from `src/contracts/index.ts`
5. Add business error codes in `packages/shared/src/constants/error-codes.ts` following the existing numeric ranges
6. Use `PrismaService` for data access; select explicit columns to avoid leaking sensitive fields
7. Throw `BizException` with business error codes for expected failures; let unexpected errors bubble to `AllExceptionFilter`

## Adding a new page (web-admin)

1. Create `src/pages/<page>/index.tsx` and add the route in `src/router/index.tsx`
2. Add API functions in `src/api/<feature>.ts` using the shared `http` client
3. Use `useWatcher` from alova for param/state-driven data fetching (see「数据请求约定」above); handle `loading`, `error`, and empty states
4. Use shared UI components from `@app/ui` and styles from `@app/config-tailwind`
5. For forms, use the `Field` family from `@app/ui` with `data-invalid` for error styling
6. For error messages, use `resolveErrorMessage` from `@/lib/error-message` to map business codes to user-friendly text

## Missing features & TODOs

The following are **not yet implemented** and should not be assumed to exist:

- **Dockerfiles**: `apps/server/Dockerfile` exists (multi-stage + `pnpm deploy --prod`, non-root). No Dockerfile for web-admin.
- **OpenAPI codegen**: Frontend API clients (`apps/web-admin/src/api/*.ts`) are handwritten. No auto-generated clients from Swagger spec.
- **Health check endpoint**: `HealthModule` exists but only checks Prisma connectivity. No `/health/live` or `/health/ready` separation.
- **Database migration CI**: CI workflow does not run `prisma migrate deploy` against a test database.
- **Refresh tokens**: Single 7-day JWT, no refresh token, no server-side revocation; logout is client-side only.
- **RBAC 细粒度**: 只有两档角色（`admin` / `user`）的扁平 RBAC，没有权限位、资源级授权或多租户隔离。需要更细的模型时在 `contract.prisma` 的 `enum user_role` 上扩展，或换成权限表。
- **Web-admin feature modules**: All pages are in `src/pages/` without feature-level module separation. Shared building blocks (data-table, theme, error views, long-text) live in `src/components/` and `src/hooks/`.
- **CRUD 弹窗表单**: Only `ConfirmDialog` / `SelectDropdown` / `PasswordInput` primitives exist. No `mutate-drawer` / `action-dialog` pattern yet — build on `Dialog` + `Field` + `useDialogState` rather than porting upstream's react-hook-form + zod stack (this project validates via NestJS `ValidationPipe`, so client-side schema validation is redundant).
- **Charts**: `--chart-1..5` tokens exist but no charting library is installed. Add `recharts` when needed.

## Environment variables

### Server (`apps/server/.env`)

| Variable                                                                                   | Required    | Description                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------ | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                                                                 | Yes         | `development` \| `production` \| `test`                                                                                                                                                |
| `PORT`                                                                                     | No          | Server port (default 3000; `0` = let the OS pick)                                                                                                                                      |
| `DATABASE_URL`                                                                             | Yes         | PostgreSQL connection string                                                                                                                                                           |
| `CORS_ORIGIN`                                                                              | Conditional | Comma-separated allowed origins; **required in production** (unconfigured non-prod allows all)                                                                                         |
| `TRUST_PROXY`                                                                              | No          | Proxies to trust for `X-Forwarded-*` (default `false`). `true` / `loopback` / comma-separated CIDRs. **Set this behind a reverse proxy**, or rate limiting counts every user as one IP |
| `JWT_SECRET`                                                                               | Yes         | JWT signing secret, length ≥ 32; known placeholder values are rejected at startup                                                                                                      |
| `SWAGGER_ENABLED`                                                                          | No          | Swagger UI at `/api/docs` (default: on outside production, off in production)                                                                                                          |
| `LOG_LEVEL`                                                                                | No          | Pino log level (default: `debug` outside production, `info` in production)                                                                                                             |
| `QINIU_ACCESS_KEY` / `QINIU_SECRET_KEY` / `QINIU_BUCKET` / `QINIU_REGION` / `QINIU_DOMAIN` | Conditional | Qiniu cloud storage — **all five or none**; partial config fails startup, none disables the feature (503)                                                                              |

### Web Admin (`apps/web-admin/.env`)

| Variable            | Required | Description                                                 |
| ------------------- | -------- | ----------------------------------------------------------- |
| `VITE_SERVER_URL`   | No       | Backend URL for dev proxy (default `http://localhost:3000`) |
| `VITE_API_BASE_URL` | No       | API base path override (default `/api/v1`)                  |

## CI/CD

GitHub Actions workflow (`.github/workflows/ci.yml`) runs on push to `main` and pull requests:

1. Setup pnpm (reads version from root `package.json` `packageManager` field)
2. Setup Node.js 24
3. Install dependencies with `--frozen-lockfile` (triggers `postinstall` → `prisma contract emit`)
4. Lint (`pnpm lint`)
5. Format check (`pnpm format:check`)
6. Typecheck (`pnpm typecheck`)
7. Build (`pnpm build`)

Concurrency groups cancel in-progress runs on the same branch.
