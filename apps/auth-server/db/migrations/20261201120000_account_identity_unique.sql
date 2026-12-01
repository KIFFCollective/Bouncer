-- Hand-written (M6, D18): one Bouncer user per outside identity. Better Auth checks the
-- (providerId, accountId) pair in code only. The Drizzle schema Void generates from
-- auth.ts cannot state a two-column unique index on a Better Auth table, so the snapshot
-- in meta/ leaves it out on purpose: `void db generate` then neither repeats nor drops it.
CREATE UNIQUE INDEX IF NOT EXISTS `account_providerId_accountId_uidx` ON `account` (`providerId`,`accountId`);
