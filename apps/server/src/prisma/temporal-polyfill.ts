/**
 * Temporal 全局对象装载（**必须在任何 Prisma 查询之前求值**）。
 *
 * 为什么需要它：
 *   契约把 `created_at` / `updated_at` 声明为 `TimestamptzTemporal(6)`，
 *   对应 codec `pg/timestamptz-temporal@1`。该 codec 解码时调用
 *   `@prisma/orm-framework/type-implementations/temporal` 的 `findTemporal()`：
 *   先读 `globalThis.Temporal`，读不到则退到 fallback。
 *
 *   而 fallback **只由 target 的 control 入口注册**
 *   （`@prisma/orm-target-postgres/target/control`，CLI 的迁移/校验路径会走到），
 *   应用运行时走的 `@prisma/orm-postgres/runtime` → `target/runtime` **不注册**。
 *   于是 Node 没有全局 Temporal 时，`requireTemporal()` 直接抛：
 *     Codec 'pg/timestamptz-temporal@1' cannot decode a value because
 *     this runtime has no global Temporal implementation.
 *
 *   也就是说：只要真的查一次带 timestamptz 的表，登录、用户列表等接口全崩。
 *   Node 22 / 24 都没有全局 Temporal（原生 Temporal 要到 Node ≥ 26.8.2）。
 *
 * 为什么用 polyfill 而不是抬 engines：
 *   - polyfill 是 `@prisma/orm-postgres` 的**非 optional peer**，本就该显式声明；
 *   - `temporal-polyfill/global` 的 `install()` 是**条件**安装
 *     （`NativeTemporal || installImplementation()`），
 *     将来 Node 原生支持后不会覆盖原生实现，无需回来删这行；
 *   - 抬 engines 到 Node 26 会把当前 LTS 用户全部挡在门外。
 *
 * 覆盖面：basic 入口提供 Instant / PlainDate / PlainDateTime / PlainTime /
 * PlainYearMonth / PlainMonthDay / Duration / ZonedDateTime / Now，
 * 以及 patched 的 `Intl.DateTimeFormat` 与 `Date.prototype.toTemporalInstant`，
 * 足够契约里所有 temporal codec 使用。
 *
 * 副作用：装的是全局对象，因此**只需 import 一次**。
 * 放在这里而不是 main.ts，是为了让「谁需要它」这件事显式可见，
 * 且测试入口（test/create-test-app.ts）与 seed 脚本都能复用同一处。
 */
import 'temporal-polyfill/global';
