# syntax=docker/dockerfile:1
#
# apps/server 生产镜像（多阶段构建）。
#
# 构建（在仓库根目录执行，因为要读 workspace 的 lockfile 与 packages/shared）：
#   docker build -f apps/server/Dockerfile -t my-app-server .
#
# 运行：
#   docker run --rm -p 3000:3000 --env-file apps/server/.env my-app-server
#
# 迁移/种子不放进启动流程（避免多副本同时迁移、也避免镜像以高权限跑迁移）：
#   docker run --rm --env-file apps/server/.env --entrypoint pnpm my-app-server migrate:apply
#
# 结构：builder 装全量依赖并构建 -> `pnpm deploy --prod` 产出只含生产依赖的
# 自包含目录 -> runner 只拷这个目录，devDependencies（nest CLI、swc、tsx、
# pino-pretty、prisma CLI）与全部源码都不进最终镜像。

# ---------- 阶段 1：装依赖 + 构建 ----------
FROM node:24-slim AS builder

# corepack 按 package.json 的 packageManager 字段取 pnpm 版本，避免手写版本号漂移
RUN corepack enable

WORKDIR /repo

# 注意这里不 COPY .npmrc：本仓库的 .npmrc 是 template/npmrc（由 manifest 映射到
# 生成项目的根 .npmrc），仓库根本身没有这个文件，COPY 会直接构建失败。
# 需要的隔离行为（node-linker=isolated / shamefully-hoist=false）已是 pnpm 默认值。

# 先只拷清单文件，让依赖层能被缓存：只要 lockfile 与各 package.json 没变，
# 改业务代码不会触发重新 install。
# workspace 通配符要逐个列：COPY 不支持 `apps/*/package.json` 保留目录结构。
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY apps/server/package.json apps/server/
COPY packages/shared/package.json packages/shared/
COPY packages/config-tailwind/package.json packages/config-tailwind/
COPY packages/ui/package.json packages/ui/
COPY apps/web-admin/package.json apps/web-admin/

# --frozen-lockfile：lockfile 与清单不一致直接失败，不在构建里偷偷改锁文件
RUN pnpm install --frozen-lockfile

# 拷源码并构建。顺序上先 shared 后 server：server 运行时依赖 @app/shared 的 dist
# （ErrorCode 等枚举是值引用，不是纯类型）。
COPY packages/shared packages/shared
COPY apps/server apps/server

# db:emit 显式再跑一次 contract emit，不依赖 install 阶段的 postinstall 是否已触发
# （--ignore-scripts 或缓存命中时它可能没跑）。
RUN pnpm --filter @app/shared build \
  && pnpm --filter @app/server db:emit \
  && pnpm --filter @app/server build

# 产出只含生产依赖的自包含目录。workspace 依赖（@app/shared）会被就地打包成
# 真实文件而非 symlink，所以镜像里不需要保留 packages/ 源码树。
# --ignore-scripts：跳过 server 的 postinstall（prisma contract emit）——
# contract 产物此时已生成，运行时也不需要 prisma CLI。
RUN pnpm --filter @app/server --prod --ignore-scripts deploy /prod/server

# ---------- 阶段 2：运行时 ----------
FROM node:24-slim AS runner

# Prisma 8 的契约产物是纯 JS（已确认无 .node 原生模块），不需要额外系统库。
# corepack 是为了让 `--entrypoint pnpm migrate:apply` 这类运维命令可用。
RUN corepack enable

ENV NODE_ENV=production
WORKDIR /app

COPY --from=builder /prod/server ./

# dist/prisma/prisma.service.js 里 require('../../prisma/contract.json')，
# 解析到的是 apps/server/prisma/contract.json——它不在 dist 内，deploy 也不会带上，
# 必须显式拷，否则启动即 MODULE_NOT_FOUND。
COPY --from=builder /repo/apps/server/prisma/contract.json prisma/contract.json
COPY --from=builder /repo/apps/server/prisma/contract.prisma prisma/contract.prisma

# 非 root 运行：容器逃逸时的影响面更小。node:24-slim 自带 uid 1000 的 node 用户。
# 放在 COPY 之后：上面拷进来的文件是 root 所有，但只读即可，不需要 chown。
USER node

EXPOSE 3000

# 探针复用应用自己的健康检查（含数据库探活），与 K8s readinessProbe 对齐。
# node:24-slim 没有 curl，用 node 自带的 fetch 发请求，避免为健康检查多装一个包。
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# 直接用 node 启动而非 npm/pnpm：让 node 成为 PID 1，能收到 SIGTERM 并触发
# enableShutdownHooks() 的优雅关闭（经 pnpm/npm 启动会多一层父进程吞信号）。
CMD ["node", "dist/main.js"]
