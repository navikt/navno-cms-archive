// Converts HTML documents to PDFs with navno-cms-archive-pdf-generator, which is Gotenberg on Nais. The README of that
// repository has the reason for each setting.

// The generator converts two documents at a time, and a request to it fails after 30 seconds, also while it waits for
// its turn. So this app sends at most two at a time, and gives up a little after the generator would have.
const MAX_REQUESTS_AT_ONCE = 2;
const TIMEOUT_MS = 35_000;

let requestsInProgress = 0;
const waitingRequests: (() => void)[] = [];

const inTurn = async <T>(request: () => Promise<T>): Promise<T> => {
    while (requestsInProgress >= MAX_REQUESTS_AT_ONCE) {
        await new Promise<void>((resolve) => waitingRequests.push(resolve));
    }

    requestsInProgress += 1;
    try {
        return await request();
    } finally {
        requestsInProgress -= 1;
        waitingRequests.shift()?.();
    }
};

const htmlFile = (html: string) => new Blob([html], { type: 'text/html' });

// Converts a complete HTML document to an A4 PDF. `headerHtml` is a complete HTML document with inline styles, shown
// at the top of each page. The generator puts the page number and the number of pages in the elements with the classes
// pageNumber and totalPages.
export const convertToPdf = (
    generatorUrl: string,
    html: string,
    headerHtml?: string
): Promise<Buffer> =>
    inTurn(async () => {
        const form = new FormData();
        form.append('files', htmlFile(html), 'index.html');
        if (headerHtml) {
            form.append('files', htmlFile(headerHtml), 'header.html');
        }
        form.append('emulatedMediaType', 'print');
        form.append('paperWidth', '8.27in');
        form.append('paperHeight', '11.69in');
        form.append('printBackground', 'true');
        form.append('skipNetworkIdleEvent', 'false');

        const response = await fetch(`${generatorUrl}/forms/chromium/convert/html`, {
            method: 'POST',
            body: form,
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (!response.ok) {
            throw new Error(
                `The PDF generator answered ${response.status}: ${await response.text()}`
            );
        }

        return Buffer.from(await response.arrayBuffer());
    });
