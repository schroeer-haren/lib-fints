import { type CustomerMessage, type CustomerOrderMessage, Message } from './message.js';
import { HNSHA, type HNSHASegment } from './segments/HNSHA.js';

const MASK = '***';

// PIN and TAN travel in the HNSHA signature segment. Mask them before writing
// decoded or raw FinTS messages to debug logs.
function toRedactedString(message: Message, includeUnknown = false): string {
	const segments = message.segments.map((segment) => {
		const { customSignature } = segment as HNSHASegment;
		return segment.header.segId === HNSHA.Id && customSignature
			? {
					...segment,
					customSignature: { pin: MASK, tan: customSignature.tan ? MASK : undefined },
				}
			: segment;
	});
	return new Message(segments).toString(includeUnknown);
}

// Must run on the unsplit text: a PIN may itself contain an escaped separator (?').
function toRedactedRawLines(text: string): string {
	return text
		.replace(/(HNSHA:[\d:]+\+)(?:\?[\s\S]|[^?'])*/g, `$1${MASK}`)
		.split("'")
		.join('\n');
}

export class HttpClient {
	constructor(
		public url: string,
		public debug = false,
		public debugRaw = false,
	) {}

	async sendMessage(message: CustomerMessage): Promise<Message> {
		const encodedMessage = message.encode();
		const requestBuffer = Buffer.from(encodedMessage);

		if (this.debug) {
			console.log('Request Message:\n');

			if (this.debugRaw) {
				console.log(toRedactedRawLines(encodedMessage));
			} else {
				console.log(toRedactedString(message));
			}
		}

		const response = await fetch(this.url, {
			method: 'POST',
			headers: { 'Content-Type': 'text/plain' },
			body: requestBuffer.toString('base64'),
		});

		if (response.ok) {
			const responseBuffer = Buffer.from(await response.text(), 'base64');
			const responseText = responseBuffer.toString('latin1');

			try {
				const customerOrderMessage = message as CustomerOrderMessage;
				const responseMessage = Message.decode(
					responseText,
					customerOrderMessage.supportsPartedResponseSegments
						? customerOrderMessage.orderResponseSegId
						: undefined,
				);
				if (this.debug) {
					console.log('Response Message:\n');

					if (this.debugRaw) {
						console.log(toRedactedRawLines(responseText));
					} else {
						console.log(`Response Message:\n${toRedactedString(responseMessage, true)}\n`);
					}
				}
				return responseMessage;
			} catch (error) {
				console.error('Error decoding response message:', error);
				console.error('Response Message Content:\n', toRedactedRawLines(responseText));
				throw error;
			}
		} else {
			throw Error(`Request failed with status code ${response.status}: ${await response.text()}`);
		}
	}
}
