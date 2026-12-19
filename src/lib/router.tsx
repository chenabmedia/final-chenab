import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { normalizePathname } from './seo';

interface RouterContextValue {
  pathname: string;
  navigate: (to: string) => void;
}

const RouterContext = createContext<RouterContextValue>({
  pathname: '/',
  navigate: () => {},
});

export function RouterProvider({ children }: { children: React.ReactNode }) {
  const [pathname, setPathname] = useState<string>(() =>
    normalizePathname(window.location.pathname)
  );

  useEffect(() => {
    const onPopState = () => {
      setPathname(normalizePathname(window.location.pathname));
      window.scrollTo({ top: 0, behavior: 'auto' });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((to: string) => {
    const queryIdx = to.indexOf('?');
    const hashIdx = to.indexOf('#');
    const pathEnd =
      queryIdx === -1
        ? hashIdx === -1
          ? to.length
          : hashIdx
        : hashIdx === -1
          ? queryIdx
          : Math.min(queryIdx, hashIdx);
    const rawPath = to.slice(0, pathEnd);
    const suffix = to.slice(pathEnd);
    const normalizedPath = normalizePathname(rawPath);
    const targetUrl = `${normalizedPath}${suffix}`;
    const currentUrl = `${normalizePathname(window.location.pathname)}${window.location.search}${window.location.hash}`;
    if (targetUrl !== currentUrl) {
      window.history.pushState({}, '', targetUrl);
      setPathname(normalizedPath);
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const value = useMemo(() => ({ pathname, navigate }), [pathname, navigate]);

  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

export function useRouter(): RouterContextValue {
  return useContext(RouterContext);
}

interface LinkProps extends React.AnchorHTMLAttributes<HTMLAnchorElement> {
  href: string;
}

export function Link({ href, onClick, children, ...rest }: LinkProps) {
  const { navigate } = useRouter();
  const isInternal = href.startsWith('/');

  const handleClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (
      !isInternal ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      rest.target === '_blank'
    ) {
      return;
    }

    event.preventDefault();
    navigate(href);
  };

  return (
    <a href={href} onClick={handleClick} {...rest}>
      {children}
    </a>
  );
}
