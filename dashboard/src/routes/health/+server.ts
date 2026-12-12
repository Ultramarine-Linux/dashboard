import type { RequestHandler } from './$types';
import { getSqlite, resolveMigrationsFolder } from '#lib/server/db/index.js';
import { checkHealth, singleFlight } from '#lib/server/health.js';
import { getKermo } from '#lib/server/kermo/index.js';

/**
 * `OK` (200) only when the database opens, every migration is applied and
 * Kermo answers on its socket; otherwise 503 with the failed checks. Details
 * go to the journal, not the response, since Caddy serves this path too.
 */
// Needs no session token, and Kermo answers it on every connection. Shared
// until Kermo answers, not just until a check gives up on it, so a hung Kermo
// still gets one request at a time.
const pingKermo = singleFlight(() => getKermo().call('setup.status', {}));

const check = singleFlight(() =>
	checkHealth({
		openDatabase: getSqlite,
		migrationsFolder: resolveMigrationsFolder(),
		pingKermo,
		log: console
	})
);

export const GET: RequestHandler = async () => {
	const report = await check();
	const body = report.ok ? 'OK\n' : report.failed.map((check) => `${check}: failed\n`).join('');
	return new Response(body, {
		status: report.ok ? 200 : 503,
		headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }
	});
};
