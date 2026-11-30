import React, { useCallback, useEffect, useState } from 'react';
import { AppStateContext } from './AppStateContext';
import { xpArchiveConfig } from '../../../../common/src/shared/siteConfigs';

type Props = {
    children: React.ReactNode;
};

export type SelectedContent = {
    contentId: string;
    locale: string;
    versionId: string | undefined;
};

const CONTENT_PATH_REGEX = /\/xp\/(?<contentId>[^/]+)\/(?<locale>[^/]+)(?:\/(?<versionId>[^/]+))?/;

const getSelectedContentFromPath = (): SelectedContent | undefined => {
    if (typeof window === 'undefined') {
        return undefined;
    }

    const pathMatch = CONTENT_PATH_REGEX.exec(window.location.pathname);

    if (!pathMatch?.groups) {
        return undefined;
    }

    const { contentId, locale, versionId } = pathMatch.groups;
    return {
        contentId,
        locale,
        versionId,
    };
};

export const AppStateProvider = ({ children }: Props) => {
    const [selectedContent, setSelectedContent] = useState<SelectedContent>();
    const [versionViewOpen, setVersionViewOpen] = useState(true);
    const activeSelectedContent = selectedContent ?? getSelectedContentFromPath();

    useEffect(() => {
        const handlePopState = () => setSelectedContent(getSelectedContentFromPath());

        window.addEventListener('popstate', handlePopState);
        return () => window.removeEventListener('popstate', handlePopState);
    }, []);

    const updateSelectedContent = useCallback(
        (newSelectedContent: SelectedContent, options?: { replaceUrl?: boolean }) => {
            setSelectedContent(newSelectedContent);

            const newUrl = `${xpArchiveConfig.basePath}/${newSelectedContent.contentId}/${newSelectedContent.locale}/${newSelectedContent.versionId || ''}`;
            if (options?.replaceUrl) {
                window.history.replaceState({}, '', newUrl);
            } else {
                window.history.pushState({}, '', newUrl);
            }
        },
        []
    );

    return (
        <AppStateContext.Provider
            value={{
                selectedContentId: activeSelectedContent?.contentId,
                selectedVersion: activeSelectedContent?.versionId,
                selectedLocale: activeSelectedContent?.locale,
                updateSelectedContent,
                versionViewOpen,
                setVersionViewOpen,
            }}
        >
            {children}
        </AppStateContext.Provider>
    );
};
