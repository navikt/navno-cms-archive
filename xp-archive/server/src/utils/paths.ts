// Siste sti-segment, brukt som visningsnavn på nodenivå i innholdstreet.
export const getPathName = (path: string): string => {
    const lastSlash = path.lastIndexOf('/');
    return lastSlash < 0 ? path : path.slice(lastSlash + 1);
};
