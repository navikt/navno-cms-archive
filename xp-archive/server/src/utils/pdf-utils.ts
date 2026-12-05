import escape from 'escape-html';
import { formatTimestamp, formatTimestampForPDF } from '@common/shared/timestamp';
import { pruneString } from '@common/shared/pruneString';
import { ContentServiceResponse } from '../../../shared/types';

const PUPPETEER_PDF_DPI = 96;
const A4_INCH_WIDTH = 8.27;
const SCALE_FACTOR = PUPPETEER_PDF_DPI * A4_INCH_WIDTH;

const MIN_SCALE = 0.1;
const MAX_SCALE = 2;

export const pixelWidthToA4Scale = (pxWidth: number) =>
    Math.max(MIN_SCALE, Math.min(MAX_SCALE, (1 / pxWidth) * SCALE_FACTOR));

export const generatePdfInfo = (content: ContentServiceResponse) => {
    const unpublishedTime = content?.json?.unpublishedTime;

    return `
    <div style="font-size: 10px; margin-top:-16px; padding: 4px; width: 100%; display: flex; justify-content: space-between; white-space: nowrap">
    <div style="overflow-x: hidden; text-overflow: ellipsis">${escape(pruneString(content.json.displayName, 110))}</div>
    <div>
            [Endret: ${formatTimestamp(content.json.modifiedTime)}${unpublishedTime ? ` | Avpublisert: ${formatTimestamp(unpublishedTime)}` : ''}] - (side <span class="pageNumber"></span>/<span class="totalPages"></span>)
        </div>
    </div>`;
};

// The header of each page in a PDF from navno-cms-archive-pdf-generator. Gotenberg needs a complete HTML document, with
// inline styles.
export const generatePdfHeaderDocument = (content: ContentServiceResponse) =>
    `<!doctype html><html><head><meta charset="utf-8"></head><body>${generatePdfInfo(content)}</body></html>`;

// A slash would make a folder in the zip, and the other characters aren't allowed in file names on Windows
const toSafeFilename = (text: string) => text.replaceAll(/[\\/:*?"<>|\p{Cc}]/gu, '-');

const generateFilename = (content: ContentServiceResponse) =>
    toSafeFilename(
        `${formatTimestampForPDF(content.json.modifiedTime)}_${content.json.displayName}_${content.json._versionKey}`
    );

export const generatePdfFilename = (content: ContentServiceResponse) =>
    `${generateFilename(content)}.pdf`;

export const generateErrorFilename = (content: ContentServiceResponse) =>
    `${generateFilename(content)}.txt`;

// filename must be percent-encoded, otherwise non-Latin1 characters (e.g. em dash) crash Node's header validation
export const contentDispositionHeader = (filename: string) =>
    `attachment; filename="${encodeURIComponent(filename)}"`;
