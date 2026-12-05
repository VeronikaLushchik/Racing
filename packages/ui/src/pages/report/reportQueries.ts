import { useMutation } from 'react-query';

import { apiFetch } from 'src/services/apiFetch';
import { saveBlob } from './reportDocument';

import { API_PATHS } from 'src/constants/apiConstants';

interface TReportPdfRequest {
	title: string;
	html: string;
	footer: string;
}

const requestReportPdf = (request: TReportPdfRequest): Promise<Blob> =>
	apiFetch.blob(API_PATHS.reportPdf, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(request),
	});

/** Has the relay print the report with Puppeteer and saves the PDF it returns. */
export const useReportPdf = () => {
	const mutation = useMutation<Blob, unknown, TReportPdfRequest>(requestReportPdf, {
		onSuccess: (blob, request) => saveBlob(blob, `${request.title}.pdf`),
	});
	return {
		downloadPdf: mutation.mutate,
		isPdfLoading: mutation.isLoading,
		pdfError: mutation.error,
	};
};
