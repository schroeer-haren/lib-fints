import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const supportsRequireEsm = Boolean(
	(process.features as { require_module?: boolean }).require_module,
);

describe('package entry point', () => {
	it.runIf(supportsRequireEsm)('loads the public API through require(esm)', () => {
		const mod = require('@schroeer-haren/lib-fints') as typeof import('./index.js');

		expect(typeof mod.FinTSClient).toBe('function');
		expect(typeof mod.CamtParser).toBe('function');
	});
});
