import { Client, errors } from '@opensearch-project/opensearch';
import { getErrorMessage } from '@common/shared/fetchUtils';
import { XpArchiveDocument } from './types';

// v3: ny indeks trengs for hver mapping-endring (kan ikke endre mapping på en
// eksisterende indeks, og app-brukeren har ikke tilgang til å slette indekser).
// v3 legger til parentPath (eksakt sti til direkte forelder) for å kunne bygge et
// innholdstre fra OpenSearch i stedet for å være avhengig av XP live.
// html forblir index: false fra v2.
export const XP_ARCHIVE_INDEX = 'xp-archive-content-v3';

const { OpenSearchClientError, ResponseError } = errors;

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

    public async getDocument<Document>(index: string, id: string): Promise<Document | null> {
        return this.client
            .get({ index, id })
            .then((result) => {
                if (result.statusCode !== 200) {
                    console.error(`Failed to get document: ${result.statusCode}`);
                    return null;
                }
                return (result.body._source as Document) || null;
            })
            .catch((e: unknown) => {
                logException(e);
                return null;
            });
    }

    public async getLatestDocument(
        index: string,
        nodeId: string,
        locale: string
    ): Promise<XpArchiveDocument | null> {
        type SearchBody = {
            hits: { hits: Array<{ _source: XpArchiveDocument }> };
        };

        return this.client
            .search({
                index,
                body: {
                    query: {
                        bool: {
                            filter: [
                                { term: { 'nodeId.keyword': nodeId } },
                                { term: { 'locale.keyword': locale } },
                            ],
                        },
                    },
                    sort: [{ timestamp: { order: 'desc' } }],
                    size: 1,
                },
            })
            .then((result) => {
                const searchBody = result.body as unknown as SearchBody;
                return searchBody.hits.hits[0]?._source ?? null;
            })
            .catch((e: unknown) => {
                logException(e);
                return null;
            });
    }

    // Henter alle indekserte versjoner av én node, sortert nyest først.
    // Brukes i stedet for å spørre XP om versjonslisten når dokumentet allerede
    // er funnet i OpenSearch – slik at innholdsvisning ikke trenger XP live.
    public async getVersionsFromIndex(
        index: string,
        nodeId: string,
        locale: string
    ): Promise<XpArchiveDocument[] | null> {
        type SearchBody = { hits: { hits: Array<{ _source: XpArchiveDocument }> } };

        return this.client
            .search({
                index,
                body: {
                    query: {
                        bool: {
                            filter: [
                                { term: { 'nodeId.keyword': nodeId } },
                                { term: { 'locale.keyword': locale } },
                            ],
                        },
                    },
                    sort: [{ timestamp: { order: 'desc' } }],
                    // 1000 versjoner er en praktisk grense: de fleste sider har
                    // noen hundre versjoner (AAP-siden har ~283). Nås taket er UI-et
                    // uansett ubrukelig (1000 knapper i versjonslisten) før grensen
                    // her blir det egentlige problemet – håndter begge samtidig da.
                    size: 1000,
                },
            })
            .then((result) => {
                const searchBody = result.body as unknown as SearchBody;
                const docs = searchBody.hits.hits.map((h) => h._source);
                return docs.length > 0 ? docs : null;
            })
            .catch((e: unknown) => {
                logException(e);
                return null;
            });
    }
}
