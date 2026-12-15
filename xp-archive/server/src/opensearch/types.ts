// The fields the viewer reads from a snapshot in the indices of navno-cms-archive-ingestion. Its own types are
// `Snapshot` in src/ingest/sink.ts and `ParsedPage` in src/parser/parsePage.ts there.

// A page snapshot has the content of the page. A gone snapshot records that the page was no longer there, and a
// redirect snapshot that its URL redirected.
export type SnapshotStatus = 'page' | 'gone' | 'redirect';

export type SnapshotSummary = {
    // 1 for the first snapshot of a page, 2 for the second, and so on
    number: number;
    status: SnapshotStatus;
    // When the page started to look like this, for a snapshot from the replay
    capturedAt: string;
    url: string;
    title?: string;
    meta?: {
        displayName?: string;
        type?: string;
        language?: string;
    };
};

export type PageSnapshot = SnapshotSummary & {
    status: 'page';
    // The content only: a <main> element without classes, styles or scripts
    html: string;
    title: string;
    lang?: string;
};
