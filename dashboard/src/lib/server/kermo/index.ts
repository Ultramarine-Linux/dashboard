import { dev } from '$app/env';
import { KERMO_MOCK, ACCESSIBILITY_FIXTURES, KERMO_SOCKET_PATH } from '$app/env/private';
import { DEFAULT_KERMO_SOCKET, SocketKermoClient } from './client';
import { MockKermo } from './mock';
import type { KermoClient } from './protocol';

export * from './protocol';

/** The token the accessibility fixtures are logged in with. */
export const ACCESSIBILITY_FIXTURE_TOKEN = 'tts_accessibility-fixture';

let client: KermoClient | null = null;

export type KermoMode = 'socket' | 'mock' | 'fixtures';

/**
 * Which Kermo to talk to. Both development switches are refused by production
 * builds when set to anything at all: the mock accepts any registered passkey
 * without checking its signature, and the accessibility fixtures log every
 * visitor in as an administrator.
 */
export function resolveKermoMode(options: {
	development: boolean;
	mock: string | undefined;
	fixtures: string | undefined;
}): KermoMode {
	const mock = options.mock?.trim();
	const fixtures = options.fixtures?.trim();
	if (!options.development) {
		for (const [name, value] of [
			['KERMO_MOCK', mock],
			['ACCESSIBILITY_FIXTURES', fixtures]
		] as const) {
			if (value) {
				throw new Error(
					`${name} is set, but it is only available in development builds. ` +
						`Unset ${name} to start Dashboard.`
				);
			}
		}
	}
	if (fixtures === '1') return 'fixtures';
	return mock === '1' ? 'mock' : 'socket';
}

function currentMode() {
	return resolveKermoMode({
		development: dev,
		mock: KERMO_MOCK,
		fixtures: ACCESSIBILITY_FIXTURES
	});
}

/** Called from the server `init` hook, so a misconfigured server fails to start. */
export function checkKermoConfiguration() {
	currentMode();
}

/** The Kermo connection: the local socket, or the mock in development. */
export function getKermo(): KermoClient {
	if (client) return client;

	switch (currentMode()) {
		case 'fixtures':
			client = new MockKermo({ fixtureToken: ACCESSIBILITY_FIXTURE_TOKEN });
			break;
		case 'mock':
			console.warn('[kermo] using the in-memory Kermo mock (users admin/admin and user/user)');
			client = new MockKermo();
			break;
		case 'socket':
			client = new SocketKermoClient(KERMO_SOCKET_PATH?.trim() || DEFAULT_KERMO_SOCKET);
	}
	return client;
}

/**
 * Close the Kermo connection when adapter-node shuts down. Its open WebSocket
 * would otherwise keep Node running after SIGTERM until Podman kills it.
 */
export function closeKermoOnShutdown(target: NodeJS.EventEmitter = process) {
	// The closed client stays in place, so nothing reconnects afterwards.
	target.once('sveltekit:shutdown', () => {
		void client?.close?.().catch((error) => console.error('[kermo] closing failed:', error));
	});
}

/** Replace the client, for tests. */
export function setKermoForTesting(value: KermoClient | null) {
	client = value;
}
