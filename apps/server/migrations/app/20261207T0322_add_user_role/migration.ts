#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/66dd7037b0316b9286fe8da6246a7b0f0868dc144f6beb1917f96c329a12927b/contract';
import startContract from '../../snapshots/66dd7037b0316b9286fe8da6246a7b0f0868dc144f6beb1917f96c329a12927b/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/89f74f18bd01e964fa3789d952a2d797223222c2126230aefb50b3926fa0f208/contract';
import endContract from '../../snapshots/89f74f18bd01e964fa3789d952a2d797223222c2126230aefb50b3926fa0f208/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'users',
        column: col('role', 'text', {
          notNull: true,
          default: lit('user'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'users',
        constraint: 'users_role_check_b73ac96c',
        expression: sql`"role" IN ('admin', 'user')`,
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
