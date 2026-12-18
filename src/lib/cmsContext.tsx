import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { CmsState } from '../types/media';
import { tryResolveApiUrl } from './apiUrl';
import {
  createEmptyPublishedCmsState,
  sanitizePublishedCmsForPublic,
} from './cmsEmptyState';
import { fetchPublishedCmsFromFirestore } from './firestoreClient';

export { createEmptyPublishedCmsState, sanitizePublishedCmsForPublic };

interface CmsContextValue {
  cms: CmsState;
  loading: boolean;
  source: 'firestore' | 'empty';
  refreshCms: () => Promise<void>;
  setCmsDirect: (next: CmsState) => void;
}

const CmsContext = createContext<CmsContextValue>({
  cms: createEmptyPublishedCmsState(),
  loading: false,
  source: 'empty',
  refreshCms: async () => {},
  setCmsDirect: () => {},
});

const PUBLISHED_API_TIMEOUT_MS = 6000;

export function CmsProvider({
  children,
  deferFetch = false,
}: {
  children: React.ReactNode;
  deferFetch?: boolean;
}) {
  const [cms, setCms] = useState<CmsState>(() => createEmptyPublishedCmsState());
  const [loading, setLoading] = useState(!deferFetch);
  const [source, setSource] = useState<'firestore' | 'empty'>('empty');

  const refreshCms = useCallback(async () => {
    try {
      // 1. Direct read of published content from Cloud Firestore (updates live without rebuild/redeploy)
      const publishedFromFirestore = await fetchPublishedCmsFromFirestore();
      if (publishedFromFirestore) {
        setCms(sanitizePublishedCmsForPublic(publishedFromFirestore));
        setSource('firestore');
        return;
      }

      // 2. Optional Express published fallback only when an explicit API origin (or dev proxy) is configured
      const publishedApiUrl = tryResolveApiUrl('/api/cms/published');
      if (publishedApiUrl) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), PUBLISHED_API_TIMEOUT_MS);
        try {
          const response = await fetch(publishedApiUrl, {
            cache: 'no-store',
            signal: controller.signal,
          });
          if (response.ok) {
            const payload = (await response.json()) as { cms?: CmsState | null };
            if (payload.cms) {
              setCms(sanitizePublishedCmsForPublic(payload.cms));
              setSource('firestore');
              return;
            }
          }
        } finally {
          clearTimeout(timeoutId);
        }
      }

      setCms(createEmptyPublishedCmsState());
      setSource('empty');
    } catch {
      setCms(createEmptyPublishedCmsState());
      setSource('empty');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (deferFetch) {
      setLoading(false);
      return;
    }
    void refreshCms();
  }, [deferFetch, refreshCms]);

  const setCmsDirect = useCallback((next: CmsState) => {
    setCms(sanitizePublishedCmsForPublic(next));
    setSource('firestore');
  }, []);

  const value = useMemo(
    () => ({ cms, loading, source, refreshCms, setCmsDirect }),
    [cms, loading, source, refreshCms, setCmsDirect]
  );

  return <CmsContext.Provider value={value}>{children}</CmsContext.Provider>;
}

export function useCms(): CmsContextValue {
  return useContext(CmsContext);
}
