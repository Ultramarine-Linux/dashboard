import type Sqlite from 'better-sqlite3';
import { readAppSchema, readDatabaseSchema } from './db/snapshots';
import { isKermoError, type KermoErrorCode } from './kermo/protocol';

/**
 * The `/health` checks. Update checks (a new bootc deployment, a new image)
 * treat the dashboard as healthy only when all of them pass.
 */

export const HEALTH_TIMEOUT_MS = 5_000;

export type HealthCheckName = 'database' | 'migrations' | 'kermo';

export type HealthReport = { ok: boolean; failed: HealthCheckName[] };

export type HealthDependencies = {
	/** The open database connection, opening (and migrating) it if needed. */
	openDatabase: () => Promise<Sqlite.Database>;
	migrationsFolder: string;
	/** A request Kermo must answer, not just a cached connection. */
	pingKermo: () => Promise<unknown>;
	timeoutMs?: number;
	log?: Pick<Console, 'error'>;
};

/**
 * Every migration this release ships is recorded in the database. A database
 * migrated by a newer release also counts: migrations only add, so this
 * release's schema is all there (see docs/migrations.md).
 */
export function migrationsApplied(connection: Sqlite.Database, migrationsFolder: string) {
	return readDatabaseSchema(connection).version >= readAppSchema(migrationsFolder).version;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, what: string): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timeout = new Promise<never>((_, reject) => {
		timer = setTimeout(
			() => reject(new Error(`${what} timed out after ${timeoutMs} ms`)),
			timeoutMs
		);
	});
	return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function checkDatabase(deps: HealthDependencies, timeoutMs: number) {
	const failed: HealthCheckName[] = [];
	let connection: Sqlite.Database;
	try {
		connection = await withTimeout(deps.openDatabase(), timeoutMs, 'opening the database');
		connection.prepare('select 1').get();
	} catch (cause) {
		deps.log?.error('[health] database:', cause);
		return ['database', 'migrations'] satisfies HealthCheckName[];
	}
	try {
		if (!migrationsApplied(connection, deps.migrationsFolder)) {
			deps.log?.error('[health] migrations: the database is missing migrations');
			failed.push('migrations');
		}
	} catch (cause) {
		deps.log?.error('[health] migrations:', cause);
		failed.push('migrations');
	}
	return failed;
}

/**
 * Errors Kermo answers a working, correctly identified dashboard with when it
 * is busy. Kermo is up, so they don't fail the check. Anything else (no
 * socket, no answer, the wrong peer, an internal error) does.
 */
const BUSY_CODES: readonly KermoErrorCode[] = ['rate_limited', 'queue_full'];

async function checkKermo(deps: HealthDependencies, timeoutMs: number) {
	try {
		await withTimeout(deps.pingKermo(), timeoutMs, 'Kermo');
		return [];
	} catch (cause) {
		if (isKermoError(cause) && BUSY_CODES.includes(cause.code)) return [];
		deps.log?.error('[health] kermo:', cause);
		return ['kermo'] satisfies HealthCheckName[];
	}
}

/**
 * Share one run of `check` between concurrent callers until it settles. The
 * health route wraps both the whole check and the Kermo ping, so polling
 * `/health` (which Caddy serves publicly) sends Kermo at most one request at a
 * time, even when checks time out before Kermo answers.
 */
export function singleFlight<T>(check: () => Promise<T>): () => Promise<T> {
	let running: Promise<T> | null = null;
	return () =>
		(running ??= check().finally(() => {
			running = null;
		}));
}

export async function checkHealth(deps: HealthDependencies): Promise<HealthReport> {
	const timeoutMs = deps.timeoutMs ?? HEALTH_TIMEOUT_MS;
	const results = await Promise.all([checkDatabase(deps, timeoutMs), checkKermo(deps, timeoutMs)]);
	const failed = results.flat();
	return { ok: failed.length === 0, failed };
}
