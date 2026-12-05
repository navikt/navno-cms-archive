import type { Content, ContentType, VersionReference } from '../../../shared/types';
import type { PageSnapshot, SnapshotSummary } from '../opensearch/types';

// The key of a page in the archive: its content id and its layer, which is also its locale
export const getPageKey = (contentId: string, locale: string) => `${contentId}:${locale}`;

// For a snapshot without a content type in its metadata
const UNKNOWN_TYPE: ContentType = 'base:unstructured';

const getDisplayName = (snapshot: SnapshotSummary) =>
    snapshot.meta?.displayName || snapshot.title || snapshot.url;

const getContentType = (snapshot: SnapshotSummary): ContentType => {
    const type = snapshot.meta?.type;
    return type?.includes(':') ? (type as ContentType) : UNKNOWN_TYPE;
};

// The versions of a page, newest first: one for each snapshot of the page itself. A gone or a redirect snapshot is not
// a version. From its time the page was no longer shown at its URL, so the version before it gets that time as
// unpublishedTime, and the version list marks that version «Avpublisert».
export const toVersionReferences = (
    snapshots: SnapshotSummary[],
    contentId: string,
    locale: string
): VersionReference[] => {
    const newestFirst = [...snapshots].sort((a, b) => b.number - a.number);

    return newestFirst.flatMap((snapshot, index) => {
        if (snapshot.status !== 'page') {
            return [];
        }

        const newerSnapshot = newestFirst[index - 1];
        const unpublishedTime =
            newerSnapshot && newerSnapshot.status !== 'page' ? newerSnapshot.capturedAt : undefined;

        return [
            {
                versionId: String(snapshot.number),
                nodeId: contentId,
                nodePath: snapshot.url,
                timestamp: snapshot.capturedAt,
                modifiedTime: snapshot.capturedAt,
                locale,
                displayName: getDisplayName(snapshot),
                type: getContentType(snapshot),
                ...(unpublishedTime ? { unpublishedTime } : {}),
            },
        ];
    });
};

// The version to show: the one with the number in the URL, or the newest when the URL has none. Undefined when the
// page has no version with that number, which is also the case for a number with anything but digits in it.
export const findShownVersion = (
    versions: VersionReference[],
    versionId?: string
): VersionReference | undefined =>
    versionId ? versions.find((version) => version.versionId === versionId) : versions[0];

// The fields of an XP content that the viewer reads, filled from a snapshot. The time of the snapshot is when the page
// started to look like this, so it is also the time the page was changed.
export const toContent = (snapshot: PageSnapshot, version: VersionReference): Content => ({
    _id: version.nodeId,
    _path: snapshot.url,
    _versionKey: version.versionId,
    displayName: version.displayName,
    type: version.type,
    language: snapshot.meta?.language ?? snapshot.lang ?? version.locale,
    locale: version.locale,
    createdTime: snapshot.capturedAt,
    modifiedTime: snapshot.capturedAt,
    data: {},
    ...(version.unpublishedTime ? { unpublishedTime: version.unpublishedTime } : {}),
});
