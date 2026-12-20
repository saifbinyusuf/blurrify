import { useCallback, useEffect, useState, type MouseEvent } from 'react';
import { findSeoRoute, normalizePathname, type SeoRoute } from './routes';

const ROUTE_CHANGE_EVENT = 'blurrify:routechange';

export function isModifiedClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  );
}

export interface NavigateOptions {
  replace?: boolean;
  scroll?: boolean;
}

function resolveNavigateOptions(
  options?: boolean | NavigateOptions,
): { replace: boolean; scroll: boolean } {
  if (typeof options === 'boolean') {
    return { replace: options, scroll: true };
  }
  return {
    replace: options?.replace ?? false,
    scroll: options?.scroll ?? true,
  };
}

export function navigateToPath(
  targetPath: string,
  options?: boolean | NavigateOptions,
): void {
  if (typeof window === 'undefined') return;
  const { replace, scroll } = resolveNavigateOptions(options);
  const normalized = normalizePathname(targetPath);
  const current = normalizePathname(window.location.pathname);
  if (normalized === current && !replace) {
    if (scroll) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    return;
  }
  if (replace) {
    window.history.replaceState(null, '', normalized);
  } else {
    window.history.pushState(null, '', normalized);
  }
  window.dispatchEvent(new Event(ROUTE_CHANGE_EVENT));
  if (scroll) {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }
}

export function useAppRoute(initialPath?: string): {
  pathname: string;
  route: SeoRoute;
  navigate: (targetPath: string, options?: boolean | NavigateOptions) => void;
} {
  const [pathname, setPathname] = useState<string>(() => {
    if (initialPath) return normalizePathname(initialPath);
    if (typeof window !== 'undefined') {
      return normalizePathname(window.location.pathname);
    }
    return '/';
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sync = () => {
      setPathname(normalizePathname(window.location.pathname));
    };
    window.addEventListener('popstate', sync);
    window.addEventListener(ROUTE_CHANGE_EVENT, sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener(ROUTE_CHANGE_EVENT, sync);
    };
  }, []);

  const navigate = useCallback(
    (targetPath: string, options?: boolean | NavigateOptions) => {
      navigateToPath(targetPath, options);
    },
    [],
  );

  return {
    pathname,
    route: findSeoRoute(pathname),
    navigate,
  };
}
