/**
 * Installs react-router's bindings for the UI kit's links (packages/ui/src/adapters/router.ts): the kit imports no
 * router, so the app hands it the four hooks its links need. Imported by src/main.tsx before anything renders.
 */
import { installRouterAdapter, type RouterAdapter } from '@cuckcode/ui/internal/adapters/router.ts';
import { useHref, useInRouterContext, useLinkClickHandler, useNavigate } from 'react-router';

export const reactRouterAdapter: RouterAdapter = {
  useInRouter: useInRouterContext,
  useHref,
  useLinkClickHandler,
  useNavigate: () => {
    const navigate = useNavigate();
    return (to) => {
      void navigate(to);
    };
  },
};

installRouterAdapter(reactRouterAdapter);
