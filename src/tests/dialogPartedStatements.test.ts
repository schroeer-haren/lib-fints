import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BankingInformation } from '../bankingInformation.js';
import type { BankTransaction } from '../bankTransaction.js';
import type { BPD } from '../bpd.js';
import { FinTSConfig } from '../config.js';
import { Dialog } from '../dialog.js';
import type { StatementResponse } from '../interactions/customerInteraction.js';
import { StatementInteractionCAMT } from '../interactions/statementInteractionCAMT.js';
import { StatementInteractionMT940 } from '../interactions/statementInteractionMT940.js';
import { Message } from '../message.js';
import { registerSegments } from '../segments/registry.js';

registerSegments();

const IBAN = 'DE02120300000000202051';
const MORE = '3040::Weitere Daten:PAGE_2';
const DONE = '0020::OK';

/** Messages arrive as bytes and are decoded as latin1, exactly like in HttpClient. */
const toWire = (text: string) => Buffer.from(text, 'utf8').toString('latin1');
const binary = (text: string) => `@${Buffer.byteLength(text, 'utf8')}@${text}`;

const camtXml = (purpose: string) =>
	`<?xml version="1.0" encoding="UTF-8"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.052.001.08"><BkToCstmrAcctRpt><Rpt><Id>1</Id><Acct><Id><IBAN>${IBAN}</IBAN></Id></Acct><Ntry><Amt Ccy="EUR">1.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts><BookgDt><Dt>2026-01-02</Dt></BookgDt><ValDt><Dt>2026-01-02</Dt></ValDt><NtryDtls><TxDtls><RmtInf><Ustrd>${purpose}</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry></Rpt></BkToCstmrAcctRpt></Document>`;
const hicaz = (purpose: string) =>
	toWire(`HICAZ:3:1:3+${IBAN}:BYLADEM1001+camt.052.001.08+${binary(camtXml(purpose))}`);

const mt940 = (purpose: string) =>
	`\r\n:20:STARTUMSE\r\n:25:12030000/0000202051\r\n:28C:00001/001\r\n:60F:C260101EUR100,00\r\n:61:2601020102CR1,00N062NONREF\r\n:86:166?00GUTSCHRIFT?20${purpose}\r\n:62F:C260102EUR101,00\r\n-`;
const hikaz = (booked: string, noted: string) =>
	toWire(`HIKAZ:3:7:3+${binary(mt940(booked))}+${binary(mt940(noted))}`);

describe('Dialog statement continuation with PARTED segments', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	let config: FinTSConfig;

	beforeEach(() => {
		config = FinTSConfig.fromBankingInformation(
			'TestProduct',
			'1.0',
			{
				systemId: 'SYSTEM',
				bankMessages: [],
				bpd: {
					version: 1,
					bankId: '12030000',
					countryCode: 280,
					url: 'http://mock.bank.url',
					allowedTransactions: [
						{ transId: 'HKCAZ', tanRequired: false, versions: [1] },
						{ transId: 'HKKAZ', tanRequired: false, versions: [7] },
					] as BankTransaction[],
					supportedTanMethods: [],
					availableTanMethodIds: [],
				} as unknown as BPD,
			} as BankingInformation,
			'user',
			'pin',
		);
	});

	const page = (status: string, segId: string, segment?: string) =>
		Message.decode(`${segment ? `${segment}'` : ''}HIRMS:4:2:3+${status}'`, segId);

	async function fetchStatements(
		interaction: StatementInteractionCAMT | StatementInteractionMT940,
		...pages: Message[]
	): Promise<StatementResponse> {
		const segId = interaction.segId;
		vi.spyOn(interaction, 'getSegments').mockReturnValue([
			{ header: { segId, segNr: 0, version: 1 } },
		]);
		const dialog = new Dialog(config);
		const sendMessage = vi
			.spyOn(dialog.httpClient, 'sendMessage')
			.mockImplementation(async () => page(DONE, interaction.responseSegId));
		sendMessage.mockResolvedValueOnce(page(DONE, interaction.responseSegId));
		for (const response of pages) sendMessage.mockResolvedValueOnce(response);
		dialog.addCustomerInteraction(interaction);
		return (await dialog.start()).get(segId) as StatementResponse;
	}

	const purposes = (response: StatementResponse, pending: boolean) =>
		response.statements
			.flatMap((statement) => statement.transactions)
			.filter((transaction) => Boolean(transaction.pending) === pending)
			.map((transaction) => transaction.purpose);

	it('merges CAMT pages whose payload contains multi-byte characters', async () => {
		// "@99999@" must not be mistaken for a length prefix inside the payload.
		const first = `${'äöü'.repeat(200)} @99999@`;
		const response = await fetchStatements(
			new StatementInteractionCAMT('1'),
			page(MORE, 'HICAZ', hicaz(first)),
			page(DONE, 'HICAZ', hicaz('Größe')),
		);

		expect(purposes(response, false)).toEqual([first, 'Größe']);
	});

	it('keeps the pages received so far when the final page carries no data', async () => {
		const response = await fetchStatements(
			new StatementInteractionCAMT('1'),
			page(MORE, 'HICAZ', hicaz('first')),
			page('3010::Keine weiteren Umsätze', 'HICAZ'),
		);

		expect(response.success).toBe(true);
		expect(purposes(response, false)).toEqual(['first']);
	});

	it('reports a bank error on a continuation page instead of throwing', async () => {
		const response = await fetchStatements(
			new StatementInteractionCAMT('1'),
			page(MORE, 'HICAZ', hicaz('first')),
			page('9010::Abgelehnt', 'HICAZ'),
		);

		expect(response.success).toBe(false);
		expect(response.bankAnswers.map((answer) => answer.code)).toContain(9010);
	});

	it('keeps booked and noted MT940 transactions apart across pages', async () => {
		const response = await fetchStatements(
			new StatementInteractionMT940('1'),
			page(MORE, 'HIKAZ', hikaz('BOOKED1', 'NOTED1')),
			page(DONE, 'HIKAZ', hikaz('BOOKED2', 'NOTED2')),
		);

		expect(purposes(response, false)).toEqual(['BOOKED1', 'BOOKED2']);
		expect(purposes(response, true)).toEqual(['NOTED1', 'NOTED2']);
	});
});
