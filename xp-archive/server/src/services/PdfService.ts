import { Page } from 'puppeteer';
import { ContentService } from './ContentService';
import {
    contentDispositionHeader,
    generateErrorFilename,
    generatePdfFilename,
    generatePdfHeaderDocument,
    generatePdfInfo,
    pixelWidthToA4Scale,
} from 'utils/pdf-utils';
import { convertToPdf } from 'utils/pdfGenerator';
import { getBrowser } from '@common/server/utils/browser';
import { RequestHandler, Response } from 'express';
import { validateQuery } from 'utils/params';
import archiver from 'archiver';
import { ContentServiceResponse } from '../../../shared/types';
import { getErrorMessage } from '@common/shared/fetchUtils';

const DEFAULT_WIDTH_PX = 1024;
const MIN_WIDTH_PX = 400;

type PdfResult = {
    data: Buffer;
    timestamp: string;
    filename: string;
    displayName: string;
};

type PdfServiceProps = {
    contentService: ContentService;
};

export class PdfService {
    private readonly contentService: ContentService;

    constructor({ contentService }: PdfServiceProps) {
        this.contentService = contentService;
    }

    public generatePdfHandler: RequestHandler = async (req, res) => {
        if (!validateQuery(req.query, ['versionIds', 'locale'])) {
            res.status(400).send('Parameters versionIds and locale are required');
            return;
        }

        const versionIds = req.query.versionIds.split(',').map((v) => v.split(':'));
        const { locale } = req.query;

        if (versionIds.length === 0) {
            res.status(400).send('Version keys array must be non-empty');
            return;
        }
        const contents = await Promise.all(
            versionIds.map(([nodeId, versionId]) =>
                this.contentService
                    .fetchContent(nodeId, locale, versionId, true)
                    .then((val) => (val ? this.generateContentPdf(val, DEFAULT_WIDTH_PX) : null))
            )
        );
        const allPdfs = contents.filter((c) => c !== null);
        if (allPdfs.length === 0) {
            res.status(404).send('No content versions found');
            return;
        }

        if (allPdfs.length === 1) {
            this.singlePdf(allPdfs[0], res);
            return;
        }

        this.createPdfZip(allPdfs, res);
    };

    private singlePdf(content: PdfResult, res: Response) {
        const { filename, data } = content;

        return res
            .setHeader('Content-Disposition', contentDispositionHeader(filename))
            .setHeader('Content-Type', 'application/pdf')
            .send(data);
    }

    private createPdfZip(pdfs: PdfResult[], res: Response) {
        const newestVersion = pdfs[0];
        const zipFilename = `${newestVersion.displayName.slice(0, 50)}.zip`;

        res.setHeader('Content-Disposition', contentDispositionHeader(zipFilename))
            .setHeader('Content-Type', 'application/zip')
            .setHeader('Transfer-Encoding', 'chunked');

        const archive = archiver('zip');

        archive.on('data', (chunk) => {
            res.write(chunk);
        });

        archive.on('end', () => {
            res.end();
        });

        for (const pdf of pdfs) {
            archive.append(pdf.data, { name: pdf.filename });
        }

        archive.finalize().catch(() => {});
    }

    private async generateContentPdf(
        content: ContentServiceResponse,
        width: number
    ): Promise<PdfResult> {
        const { html, json } = content;
        if (!html) {
            return {
                data: Buffer.from(
                    `Could not generate PDF from content version ${json._versionKey} - HTML field was empty`
                ),
                timestamp: json.createdTime,
                filename: generateErrorFilename(content),
                displayName: json.displayName,
            };
        }

        const generatorUrl = process.env.PDF_GENERATOR_URL;
        if (generatorUrl && content.source === 'opensearch') {
            return this.generateArchivePdf(content, html, generatorUrl);
        }

        const widthActual = width >= MIN_WIDTH_PX ? width : DEFAULT_WIDTH_PX;

        let page: Page | undefined;

        try {
            const browser = await getBrowser();
            page = await browser.newPage();

            // Log Page events for debugging should generation fail
            page.on('request', (request) => {
                console.log(`Puppeteer: Request: ${request.method()} ${request.url()}`);
            });

            page.on('requestfailed', (request) => {
                console.error(
                    `Puppeteer: Request failed: ${request.url()} - ${request.failure()?.errorText}`
                );
            });

            page.on('response', (response) => {
                console.log(`Puppeteer: Response: ${response.status()} ${response.url()}`);
            });

            page.on('console', (msg) => {
                console.log(`Puppeteer: Browser console: ${msg.type()} - ${msg.text()}`);
            });

            page.on('pageerror', (error) => {
                console.error(`Puppeteer: Page error:`, error);
            });

            // Remove decorator-code in print
            const htmlWithoutDecorator = html.replaceAll(
                /(<decorator-header([^;]*)<\/decorator-header>|<decorator-footer([^;]*)<\/decorator-footer>|<decorator-footer([^;]*)<\/decorator-footer>)/g,
                ''
            );

            await page.setViewport({ width: widthActual, height: 1024, deviceScaleFactor: 1 });
            await page.emulateMediaType('screen');
            await page.setContent(htmlWithoutDecorator);

            const pdf = await page.pdf({
                printBackground: true,
                format: 'A4',
                scale: pixelWidthToA4Scale(widthActual),
                displayHeaderFooter: true,
                headerTemplate: generatePdfInfo(content),
                margin: {
                    top: '24px',
                    right: '4px',
                    bottom: '4px',
                    left: '4px',
                },
            });

            return {
                data: Buffer.from(pdf),
                timestamp: json.createdTime,
                filename: generatePdfFilename(content),
                displayName: json.displayName,
            };
        } catch (e) {
            const msg = `Error while generating PDF for content version ${json._versionKey} - ${getErrorMessage(e)}`;
            console.error(msg);
            return {
                data: Buffer.from(msg),
                timestamp: json.createdTime,
                filename: generateErrorFilename(content),
                displayName: json.displayName,
            };
        } finally {
            // A page left open on the error path leaks a renderer process until the browser dies
            if (page) {
                await page.close().catch((e) => {
                    console.error(
                        `Failed to close page for ${json._versionKey} - ${getErrorMessage(e)}`
                    );
                });
            }
        }
    }

    // A snapshot from the archive is converted by navno-cms-archive-pdf-generator, with the stylesheet of the archive.
    // Its accordions are open, since generatePdfHandler fetches the content with expandAll.
    private async generateArchivePdf(
        content: ContentServiceResponse,
        html: string,
        generatorUrl: string
    ): Promise<PdfResult> {
        const { json } = content;

        try {
            const pdf = await convertToPdf(generatorUrl, html, generatePdfHeaderDocument(content));

            return {
                data: pdf,
                timestamp: json.createdTime,
                filename: generatePdfFilename(content),
                displayName: json.displayName,
            };
        } catch (e) {
            const msg = `Error while generating PDF for content version ${json._versionKey} - ${getErrorMessage(e)}`;
            console.error(msg);
            return {
                data: Buffer.from(msg),
                timestamp: json.createdTime,
                filename: generateErrorFilename(content),
                displayName: json.displayName,
            };
        }
    }
}
