import { Client, errors } from '@opensearch-project/opensearch';
import { getErrorMessage } from '@common/shared/fetchUtils';
import { XpArchiveDocument } from './types';
import { ContentTreeEntryData, XPContentTreeServiceResponse } from '../../../shared/types';
import { getPathName } from '../utils/paths';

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

    private toContentTreeEntry(doc: XpArchiveDocument, numChildren: number): ContentTreeEntryData {
        return {
            id: doc.nodeId,
            versionId: doc.versionId,
            path: doc.path,
            name: getPathName(doc.path),
            displayName: doc.displayName,
            type: doc.type,
            locale: doc.locale,
            numChildren,
            // XP-lag-konsepter vi ikke lagrer i dag – forenklet
            // bevisst i stedet for å late som vi vet svaret.
            isLocalized: true,
            hasLocalizedDescendants: false,
        };
    }

    private buildEmptyContentTreeEntry(
        path: string,
        locale: string,
        numChildren: number
    ): ContentTreeEntryData {
        // Ingen egen arkiv-dokument finnes på denne stien (typisk rot-nivå \u2013
        // node-list.ts enumererer kun etterkommere, aldri roten selv), men noden har
        // barn og må fortsatt kunne navigeres til. Speiler XP sitt eget
        // buildEmptyContentTreeEntry-konsept (content-tree-archive.ts) for strukturelle
        // "tomme" tre-noder.
        return {
            id: path,
            versionId: '',
            path,
            name: getPathName(path),
            displayName: getPathName(path) || 'Forside',
            type: 'base:folder',
            locale,
            numChildren,
            isLocalized: true,
            hasLocalizedDescendants: false,
            isEmpty: true,
        };
    }

    // Bygger et nivå av innholdstreet direkte fra OpenSearch (uten å spørre XP).
    // Forbehold: rekkefølge på barn er alfabetisk på sti, ikke XP sin authored
    // childOrder.
    //
    // current og children hentes parallelt (uavhengige spørringer). Hvis current mangler
    // et eget dokument MEN har barn (typisk rot-nivå), bygges en syntetisk "tom" node i
    // stedet for å returnere null \u2013 kun genuint ukjente stier (verken dokument eller
    // barn) gir null. numChildren for barna hentes med \u00e9n aggregering på tvers av alle
    // (unngår N+1 kall for å vite om de har egne barn).
    public async getContentTreeLevel(
        index: string,
        path: string,
        locale: string
    ): Promise<XPContentTreeServiceResponse | null> {
        type SearchBody = {
            hits: { hits: Array<{ _source: XpArchiveDocument }> };
        };

        // collapse + sort i spørringene under er det som faktisk velger "siste versjon
        // per node" – denne henter bare ut de rå dokumentene fra svaret.
        const extractDocs = (searchBody: SearchBody) => searchBody.hits.hits.map((h) => h._source);

        try {
            const [currentResult, childrenResult] = await Promise.all([
                this.client.search({
                    index,
                    body: {
                        query: {
                            bool: {
                                filter: [
                                    { term: { path } },
                                    { term: { 'locale.keyword': locale } },
                                ],
                            },
                        },
                        collapse: { field: 'nodeId.keyword' },
                        sort: [{ timestamp: { order: 'desc' } }],
                        size: 1,
                    },
                }),
                this.client.search({
                    index,
                    body: {
                        query: {
                            bool: {
                                filter: [
                                    { term: { parentPath: path } },
                                    { term: { 'locale.keyword': locale } },
                                ],
                            },
                        },
                        collapse: { field: 'nodeId.keyword' },
                        sort: [{ timestamp: { order: 'desc' } }],
                        size: 1000,
                    },
                }),
            ]);

            const currentDoc = extractDocs(currentResult.body as unknown as SearchBody)[0];
            const childDocs = extractDocs(childrenResult.body as unknown as SearchBody);

            if (!currentDoc && childDocs.length === 0) {
                return null;
            }

            // Ett enkelt én-tallsspørsmål per barn ("har du egne barn?") – tregere enn én
            // aggregering på tvers av alle, men langt lettere å lese. Tre-nivåer her er små
            // (typisk titalls barn, ikke tusenvis), så den ekstra rundturen er uproblematisk.
            const childCounts = await Promise.all(
                childDocs.map((doc) =>
                    this.client.count({
                        index,
                        body: { query: { term: { parentPath: doc.path } } },
                    })
                )
            );
            const numChildrenByPath = new Map(
                childDocs.map((doc, i) => [doc.path, childCounts[i].body.count])
            );

            return {
                current: currentDoc
                    ? this.toContentTreeEntry(currentDoc, childDocs.length)
                    : this.buildEmptyContentTreeEntry(path, locale, childDocs.length),
                children: childDocs.map((doc) =>
                    this.toContentTreeEntry(doc, numChildrenByPath.get(doc.path) ?? 0)
                ),
            };
        } catch (e: unknown) {
            logException(e);
            return null;
        }
    }

    public async searchDocuments(
        index: string,
        query: string,
        searchType?: string
    ): Promise<{ total: number; hits: XpArchiveDocument[] }> {
        const curatedTypes = [
            'no.nav.navno:content-page-with-sidemenus',
            'no.nav.navno:themed-article-page',
            'no.nav.navno:situation-page',
            'no.nav.navno:guide-page',
            'no.nav.navno:main-article',
            'no.nav.navno:current-topic-page',
            'no.nav.navno:external-link',
            'no.nav.navno:internal-link',
            'no.nav.navno:product-details',
            'no.nav.navno:global-case-time-set',
            'no.nav.navno:payout-dates',
        ];

        const typeFilter =
            searchType === 'curated'
                ? { terms: { 'type.keyword': curatedTypes } }
                : searchType === 'other'
                  ? { bool: { must_not: { terms: { 'type.keyword': curatedTypes } } } }
                  : null;

        const body = {
            query: {
                bool: {
                    must: {
                        wildcard: {
                            'displayName.keyword': { value: `*${query}*`, case_insensitive: true },
                        },
                    },
                    ...(typeFilter && { filter: typeFilter }),
                },
            },
            collapse: { field: 'nodeId.keyword' },
            aggs: {
                // Teller distinkte sider (noder), ikke versjoner, slik at treff-tallet
                // blir per side – som i main. collapse styrer visningen, denne styrer tallet.
                total_pages: { cardinality: { field: 'nodeId.keyword' } },
            },
            sort: [{ timestamp: { order: 'desc' as const } }],
            size: 50,
        };

        type SearchBody = {
            hits: { hits: Array<{ _source: XpArchiveDocument }> };
            aggregations: { total_pages: { value: number } };
        };

        return this.client
            .search({ index, body })
            .then((result) => {
                const searchBody = result.body as unknown as SearchBody;
                return {
                    total: searchBody.aggregations.total_pages.value,
                    hits: searchBody.hits.hits.map((h) => h._source),
                };
            })
            .catch((e: unknown) => {
                logException(e);
                return { total: 0, hits: [] };
            });
    }
}
