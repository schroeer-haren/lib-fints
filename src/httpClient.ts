import { type CustomerMessage, type CustomerOrderMessage, Message } from './message.js';

// PIN and TAN travel in the HNSHA signature segment. Mask them before writing
// decoded or raw FinTS messages to debug logs.
const redactSecrets = (text: string): string =>
	text
		.replace(/(pin|tan):\s*[^\];\n]+/g, '$1: ***')
		.replace(/^(HNSHA:[^\n']*)$/gm, (segment) => segment.replace(/\+[^+'\n]*/g, '+***'));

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
				console.log(redactSecrets(encodedMessage.split("'").join('\n')));
			} else {
				console.log(redactSecrets(message.toString()));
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
						console.log(redactSecrets(responseText.split("'").join('\n')));
					} else {
						console.log(`Response Message:\n${redactSecrets(responseMessage.toString(true))}\n`);
					}
				}
				return responseMessage;
			} catch (error) {
				console.error('Error decoding response message:', error);
				console.error(
					'Response Message Content:\n',
					redactSecrets(responseText.split("'").join('\n')),
				);
				throw error;
			}
		} else {
			throw Error(`Request failed with status code ${response.status}: ${await response.text()}`);
		}
	}
}
