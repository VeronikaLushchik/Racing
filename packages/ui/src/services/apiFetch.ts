import { ServerStatusError } from './serverStatusError';

const ensureOk = async (response: Response): Promise<void> => {
	if (!response.ok) {
		let body: { messageKey?: string; message?: string } = {};
		try {
			body = await response.json();
		} catch {
			// Non-JSON error body.
		}
		throw new ServerStatusError(
			response.status,
			body.messageKey ?? null,
			body.message ?? response.statusText,
		);
	}
};

const json = async <T>(url: string, init?: RequestInit): Promise<T> => {
	const response = await fetch(url, init);
	await ensureOk(response);
	return (await response.json()) as T;
};

const blob = async (url: string, init?: RequestInit): Promise<Blob> => {
	const response = await fetch(url, init);
	await ensureOk(response);
	return response.blob();
};

export const apiFetch = { json, blob };
