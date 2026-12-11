// The part of the D1 binding the services use. They take it as a parameter, so the unit
// tests run the same SQL against `node:sqlite` with the real migrations.
//
// Raw SQL instead of Drizzle (TECH_STACK uses Drizzle): every exact rule here is a
// conditional write inside one `batch()`, which D1 runs as one transaction, and the SQL
// says that more plainly than a query builder. The tradeoff is that column names are not
// type checked; the tests cover each statement.

export interface SqlStatement {
  bind(...values: unknown[]): SqlStatement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}

export interface SqlDb {
  prepare(query: string): SqlStatement;
  /** Runs the statements in order in one transaction. */
  batch(statements: SqlStatement[]): Promise<unknown>;
}
