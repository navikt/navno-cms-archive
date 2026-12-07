import type { PageSnapshot } from '../opensearch/types';

const escapeHtml = (text: string) =>
    text
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;');

// A snapshot has every <details> open, so that its HTML shows everything wherever it is opened. nav.no shows them
// closed, and a PDF needs them open. The same as setDetails() in navno-cms-archive-ingestion, which relies on how its
// HTML writer writes a tag: an attribute without a value is written as open="".
const setDetails = (html: string, state: 'open' | 'closed') =>
    html.replaceAll(/<details\b[^>]*>/g, (tag) => {
        const closedTag = tag.replace(' open=""', '');
        return state === 'closed' ? closedTag : closedTag.replace(/>$/, ' open="">');
    });

// Wraps a snapshot in an HTML document, as renderDocument() in navno-cms-archive-ingestion does. Without the
// stylesheet the page is shown unstyled.
export const renderSnapshotDocument = (
    snapshot: PageSnapshot,
    css: string | null,
    details: 'open' | 'closed'
) =>
    '<!doctype html>' +
    `<html lang="${escapeHtml(snapshot.lang ?? 'no')}">` +
    '<head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    `<title>${escapeHtml(snapshot.title)}</title>` +
    (css ? `<style>${css}</style>` : '') +
    '</head>' +
    `<body>${setDetails(snapshot.html, details)}</body>` +
    '</html>';
