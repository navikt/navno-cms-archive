import { fetchHtml, fetchJson } from '@common/shared/fetchUtils';
import { xpServiceUrl } from '../utils/urls';
import {
    Content,
    ContentServiceResponse,
    VersionReference,
    XPContentServiceResponse,
} from '../../../shared/types';
import { RequestHandler } from 'express';
import { validateQuery } from '../utils/params';
import { XpArchiveOpenSearchClient } from '../opensearch/XpArchiveOpenSearchClient';
import { readFromIndex } from '../utils/readFromIndex';
import { findShownVersion, getPageKey, toContent, toVersionReferences } from '../utils/snapshots';
import { renderSnapshotDocument } from '../utils/snapshotDocument';

export class ContentService {
    private readonly CONTENT_PROPS_API = xpServiceUrl('externalArchive/content');
    private readonly HTML_RENDER_API = process.env.HTML_RENDER_API;
    private readonly openSearchClient = process.env.OPEN_SEARCH_URI
        ? new XpArchiveOpenSearchClient()
        : null;

    public getContentHandler: RequestHandler = async (req, res) => {
        if (!validateQuery(req.query, ['id', 'locale'], ['versionId'])) {
            res.status(400).send('Missing or invalid parameters');
            return;
        }

        const { id, locale, versionId } = req.query;

        const contentResponse = await this.fetchContent(id, locale, versionId);

        res.status(200).json(contentResponse);
    };

    public async fetchContent(
        contentId: string,
        locale: string,
        versionId?: string,
        expandAll?: boolean
    ): Promise<ContentServiceResponse | null> {
        if (this.openSearchClient && readFromIndex()) {
            return this.fetchFromArchive(
                this.openSearchClient,
                contentId,
                locale,
                versionId,
                expandAll
            );
        }

        const xpResponse = await fetchJson<XPContentServiceResponse>(this.CONTENT_PROPS_API, {
            headers: { secret: process.env.SERVICE_SECRET },
            params: { id: contentId, locale, versionId },
        });

        if (!xpResponse) {
            return null;
        }

        const { contentRaw, contentRenderProps, versions } = xpResponse;

        if (contentRenderProps && expandAll) {
            contentRenderProps.expandAll = true;
        }

        // Hvis contentRenderProps mangler valueItems, bruk fra contentRaw som fallback
        if (
            contentRenderProps &&
            contentRaw?.data?.valueItems &&
            Array.isArray(contentRaw.data.valueItems) &&
            Array.isArray(contentRenderProps.data.valueItems) &&
            contentRenderProps.data.valueItems.length === 0
        ) {
            contentRenderProps.data.valueItems = contentRaw.data.valueItems;
        }

        const html = (await this.getContentHtml(contentRenderProps)) ?? undefined;

        return {
            html,
            json: contentRaw,
            versions,
            source: 'xp',
        };
    }

    // A page from the archive that navno-cms-archive-ingestion writes. Null when the archive has no snapshot of that
    // version of the page.
    private async fetchFromArchive(
        archive: XpArchiveOpenSearchClient,
        contentId: string,
        locale: string,
        versionId?: string,
        expandAll?: boolean
    ): Promise<ContentServiceResponse | null> {
        const key = getPageKey(contentId, locale);

        const snapshots = await archive.getSnapshots(key);
        if (!snapshots) {
            return null;
        }

        const versions = toVersionReferences(snapshots, contentId, locale);
        const version = findShownVersion(versions, versionId);
        if (!version) {
            return null;
        }

        const [snapshot, css] = await Promise.all([
            archive.getPageSnapshot(key, Number(version.versionId)),
            archive.getStylesheet(),
        ]);
        if (!snapshot) {
            return null;
        }

        return {
            html: renderSnapshotDocument(snapshot, css, expandAll ? 'open' : 'closed'),
            json: toContent(snapshot, version),
            versions,
            source: 'opensearch',
        };
    }

    public async fetchVersions(nodeId: string, locale: string): Promise<VersionReference[] | null> {
        const xpResponse = await fetchJson<XPContentServiceResponse>(this.CONTENT_PROPS_API, {
            headers: { secret: process.env.SERVICE_SECRET },
            params: { id: nodeId, locale },
        });

        return xpResponse?.versions ?? null;
    }

    private async getContentHtml(contentProps?: Content) {
        if (!contentProps) {
            return undefined;
        }

        return fetchHtml(this.HTML_RENDER_API, {
            headers: {
                secret: process.env.SERVICE_SECRET,
                Accept: 'text/html',
                'Content-Type': 'application/json',
            },
            method: 'POST',
            body: JSON.stringify({
                contentProps: { ...contentProps, noRedirect: true, noDecorator: true },
            }),
        });
    }
}
