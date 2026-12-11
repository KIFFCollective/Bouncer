// A stand-in for D1 on Node's built-in SQLite, loaded with the real migrations. `batch`
// is one transaction, as in D1.

import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

import type { SqlDb, SqlStatement } from "../server/db.ts";

class Statement implements SqlStatement {
  private values: SQLInputValue[] = [];

  constructor(
    private readonly db: DatabaseSync,
    private readonly query: string,
  ) {}

  bind(...values: unknown[]): SqlStatement {
    const bound = new Statement(this.db, this.query);
    bound.values = values as SQLInputValue[];
    return bound;
  }

  first<T>(): Promise<T | null> {
    const row = this.db.prepare(this.query).get(...this.values);
    return Promise.resolve(row === undefined ? null : ({ ...row } as T));
  }

  all<T>(): Promise<{ results: T[] }> {
    const rows = this.db.prepare(this.query).all(...this.values);
    return Promise.resolve({ results: rows.map((row) => ({ ...row }) as T) });
  }

  execute(): void {
    this.db.prepare(this.query).run(...this.values);
  }

  run(): Promise<unknown> {
    this.execute();
    return Promise.resolve();
  }
}

export function testDb(): SqlDb & { rows<T>(query: string): T[] } {
  const db = new DatabaseSync(":memory:");
  const folder = new URL("../db/migrations/", import.meta.url);
  for (const file of readdirSync(folder).sort()) {
    if (file.endsWith(".sql")) db.exec(readFileSync(new URL(file, folder), "utf8"));
  }
  return {
    prepare: (query) => new Statement(db, query),
    batch(statements) {
      db.exec("BEGIN");
      try {
        for (const statement of statements) (statement as Statement).execute();
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        return Promise.reject(error as Error);
      }
      return Promise.resolve([]);
    },
    rows: <T>(query: string) =>
      db
        .prepare(query)
        .all()
        .map((row) => ({ ...row }) as T),
  };
}
