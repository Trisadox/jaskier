import { parseFeed } from './feedParser';

self.onmessage = (e: MessageEvent<{ n: number; xml: string; feedUrl: string }>) => {
  const { n, xml, feedUrl } = e.data;
  try {
    self.postMessage({ n, feed: parseFeed(xml, feedUrl) });
  } catch (err) {
    self.postMessage({ n, error: err instanceof Error ? err.message : 'The feed could not be read.' });
  }
};
