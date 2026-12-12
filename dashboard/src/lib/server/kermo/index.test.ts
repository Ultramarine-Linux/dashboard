import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { closeKermoOnShutdown, getKermo, resolveKermoMode, setKermoForTesting } from './index';
import type { KermoClient } from './protocol';

describe('resolveKermoMode', () => {
	it('uses the socket by default', () => {
		expect(resolveKermoMode({ development: false, mock: undefined, fixtures: undefined })).toBe(
			'socket'
		);
		expect(resolveKermoMode({ development: true, mock: '', fixtures: undefined })).toBe('socket');
	});

	it('uses the mock in development when KERMO_MOCK=1', () => {
		expect(resolveKermoMode({ development: true, mock: '1', fixtures: undefined })).toBe('mock');
	});

	it('refuses to run a production build with KERMO_MOCK set to anything', () => {
		for (const mock of ['1', '0', 'true', 'no']) {
			expect(
				() => resolveKermoMode({ development: false, mock, fixtures: undefined }),
				mock
			).toThrow(/KERMO_MOCK is set, but it is only available in development/);
		}
		expect(() => resolveKermoMode({ development: false, mock: '1', fixtures: '1' })).toThrow();
	});

	it('refuses to run a production build with ACCESSIBILITY_FIXTURES set to anything', () => {
		for (const fixtures of ['1', '0', 'true', 'no']) {
			expect(
				() => resolveKermoMode({ development: false, mock: undefined, fixtures }),
				fixtures
			).toThrow(/ACCESSIBILITY_FIXTURES is set, but it is only available in development/);
		}
	});

	it('uses the fixture mock for the accessibility suite in development', () => {
		expect(resolveKermoMode({ development: true, mock: undefined, fixtures: '1' })).toBe(
			'fixtures'
		);
		expect(resolveKermoMode({ development: true, mock: undefined, fixtures: '0' })).toBe('socket');
	});
});

describe('closeKermoOnShutdown', () => {
	afterEach(() => setKermoForTesting(null));

	function fakeClient() {
		const close = vi.fn(async () => {});
		const client: KermoClient = {
			hello: vi.fn<KermoClient['hello']>(),
			call: vi.fn<KermoClient['call']>(),
			close
		};
		return { client, close };
	}

	it("closes the client on adapter-node's shutdown event, once", () => {
		const { client, close } = fakeClient();
		setKermoForTesting(client);
		const events = new EventEmitter();
		closeKermoOnShutdown(events);

		expect(close).not.toHaveBeenCalled();
		events.emit('sveltekit:shutdown', 'SIGTERM');
		events.emit('sveltekit:shutdown', 'SIGTERM');
		expect(close).toHaveBeenCalledTimes(1);
		// The closed client stays, so nothing opens a new connection.
		expect(getKermo()).toBe(client);
	});

	it('does nothing when Kermo was never used', () => {
		const events = new EventEmitter();
		closeKermoOnShutdown(events);
		expect(() => events.emit('sveltekit:shutdown', 'SIGTERM')).not.toThrow();
	});
});
