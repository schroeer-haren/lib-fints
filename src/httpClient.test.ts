import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpClient } from './httpClient.js';
import { CustomerMessage } from './message.js';
import { registerSegments } from './segments/registry.js';

registerSegments();

const PIN = 's3cr3t-pin';
const TAN = 'tan-987654';

function signedMessage(pin = PIN): CustomerMessage {
	const message = new CustomerMessage();
	message.sign(280, '10020030', 'user', pin, 'system', 1, TAN);
	return message;
}

function mockServerError() {
	const fetchMock = vi.fn<typeof fetch>(async () => new Response('server error', { status: 500 }));
	vi.stubGlobal('fetch', fetchMock);
	return fetchMock;
}

function logOutput(logSpy: { mock: { calls: unknown[][] } }): string {
	return logSpy.mock.calls.map((call) => call.join(' ')).join('\n');
}

function wireMessageFor(fetchMock: ReturnType<typeof mockServerError>): string {
	const init = fetchMock.mock.calls[0]?.[1];
	if (!init || typeof init.body !== 'string') throw new Error('missing request body');
	return Buffer.from(init.body, 'base64').toString('latin1');
}

describe('HttpClient debug logging', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('redacts PIN and TAN from decoded request logs without changing the wire message', async () => {
		const fetchMock = mockServerError();
		const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
		const client = new HttpClient('https://bank.example.com/fints', true, false);

		await expect(client.sendMessage(signedMessage())).rejects.toThrow('status code 500');

		const output = logOutput(logSpy);
		expect(output).not.toContain(PIN);
		expect(output).not.toContain(TAN);
		expect(output).toContain('pin: ***');

		const wireMessage = wireMessageFor(fetchMock);
		expect(wireMessage).toContain(PIN);
		expect(wireMessage).toContain(TAN);
	});

	it('redacts PIN and TAN from raw request logs without changing the wire message', async () => {
		const fetchMock = mockServerError();
		const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
		const client = new HttpClient('https://bank.example.com/fints', true, true);

		await expect(client.sendMessage(signedMessage())).rejects.toThrow('status code 500');

		const output = logOutput(logSpy);
		expect(output).not.toContain(PIN);
		expect(output).not.toContain(TAN);
		expect(output).toContain('HNSHA');
		expect(output).toContain('+***');

		const wireMessage = wireMessageFor(fetchMock);
		expect(wireMessage).toContain(PIN);
		expect(wireMessage).toContain(TAN);
	});

	it.each([
		"'",
		';',
		']',
		'+',
		':',
		'?',
		'@',
	])('redacts the whole PIN when it contains %s', async (separator) => {
		mockServerError();
		const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

		for (const debugRaw of [false, true]) {
			const client = new HttpClient('https://bank.example.com/fints', true, debugRaw);
			await expect(client.sendMessage(signedMessage(`front${separator}back`))).rejects.toThrow(
				'status code 500',
			);
		}

		const output = logOutput(logSpy);
		expect(output).toContain('HNSHA');
		expect(output).not.toContain('front');
		expect(output).not.toContain('back');
	});
});
