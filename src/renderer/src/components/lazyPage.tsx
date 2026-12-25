import { useEffect, useState, type ComponentType } from 'react';

/**
 * A page whose code loads the first time it's opened. React's own lazy() can hold the page back
 * for 300 ms after showing a fallback; the files are on this computer, so this shows it as soon as
 * it's there.
 */
export function lazyPage<P extends object>(load: () => Promise<ComponentType<P>>): ComponentType<P> {
  let Page: ComponentType<P> | null = null;
  return function LazyPage(props: P) {
    const [, setLoaded] = useState(Page !== null);
    useEffect(() => {
      if (Page) return;
      void load().then((page) => {
        Page = page;
        setLoaded(true);
      });
    }, []);
    return Page && <Page {...props} />;
  };
}
