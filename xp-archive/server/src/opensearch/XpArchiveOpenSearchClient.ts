import { Client, errors } from '@opensearch-project/opensearch';
import { getErrorMessage } from '@common/shared/fetchUtils';
import { PageSnapshot, SnapshotSummary } from './types';

const { OpenSearchClientError, ResponseError } = errors;

// The indices that navno-cms-archive-ingestion writes to. A test run of its replay writes them with a prefix,
// such as `replay-test-`.
const INDEX_PREFIX = process.env.ARCHIVE_INDEX_PREFIX ?? '';
const SNAPSHOTS_INDEX = `${INDEX_PREFIX}ingestion-snapshots-v1`;
const STATE_INDEX = `${INDEX_PREFIX}ingestion-state-v1`;

// A page with more snapshots than this gets only the newest in its version list
const MAX_SNAPSHOTS = 1000;

// Everything the version list needs. The html and the text of a snapshot are left out, as they are large.
const SUMMARY_FIELDS = [
    'number',
    'status',
    'capturedAt',
    'url',
    'title',
    'meta.displayName',
    'meta.type',
    'meta.language',
];

//TODO: logException foreløpig duplisert fra legacy-archive
const logException = (e: unknown) => {
    if (e instanceof ResponseError) {
        console.log(
            `OpenSearch response error: status=${e.meta.statusCode} body=${JSON.stringify(e.meta.body)}`
        );
    } else if (e instanceof OpenSearchClientError) {
        console.log(`OpenSearch error: ${e.message} - ${e.stack}`);
    } else {
        console.log(`Unknown error: ${getErrorMessage(e)}`);
    }
};

export class XpArchiveOpenSearchClient {
    private readonly client: Client;

    constructor() {
        const username = process.env.OPEN_SEARCH_USERNAME;
        const password = process.env.OPEN_SEARCH_PASSWORD;

        this.client = new Client({
            node: process.env.OPEN_SEARCH_URI,
            auth: username && password ? { username, password } : undefined,
        });
    }

    // The snapshots of a page, newest first, without their content. A page has the key `<content id>:<locale>`.
    public async getSnapshots(key: string): Promise<SnapshotSummary[] | null> {
        type SearchBody = { hits: { hits: Array<{ _source: SnapshotSummary }> } };

        return this.client
            .search({
                index: SNAPSHOTS_INDEX,
                body: {
                    query: { term: { key } },
                    sort: [{ number: { order: 'desc' } }],
                    size: MAX_SNAPSHOTS,
                    _source: SUMMARY_FIELDS,
                },
            })
            .then((result) => {
                const searchBody = result.body as unknown as SearchBody;
                return searchBody.hits.hits.map((hit) => hit._source);
            })
            .catch((e: unknown) => {
                logException(e);
                return null;
            });
    }

    // One snapshot of a page with its content, or null when it isn't a page snapshot
    public async getPageSnapshot(key: string, number: number): Promise<PageSnapshot | null> {
        return this.client
            .get({ index: SNAPSHOTS_INDEX, id: `${key}:${number}` }, { ignore: [404] })
            .then((result) => {
                const snapshot = result.body._source as PageSnapshot | undefined;
                return snapshot?.status === 'page' ? snapshot : null;
            })
            .catch((e: unknown) => {
                logException(e);
                return null;
            });
    }

    // The stylesheet that every snapshot is shown with. The ingestion stores it each time it starts.
    public async getStylesheet(): Promise<string | null> {
        return this.client
            .get({ index: STATE_INDEX, id: 'stylesheet' }, { ignore: [404] })
            .then((result) => {
                const css: unknown = result.body._source?.css;
                return typeof css === 'string' ? css : null;
            })
            .catch((e: unknown) => {
                logException(e);
                return null;
            });
    }
}
