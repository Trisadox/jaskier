/** The local realm sends no real email. It all lands in a test mailbox, which this reads. */
const BOX = 'http://127.0.0.1:54324/api/v1';
const read = new Set<string>();

/** The newest letter to an address, once there is one that was not read before. */
export async function letterTo(address: string): Promise<{ code: string; link: string }> {
  const get = async <T>(path: string) => (await (await fetch(`${BOX}/${path}`)).json()) as T;
  for (let i = 0; i < 60; i++) {
    const { messages } = await get<{ messages: { ID: string }[] }>(`search?query=${encodeURIComponent(`to:${address}`)}`);
    if (messages[0] && !read.has(messages[0].ID)) {
      read.add(messages[0].ID);
      const { HTML } = await get<{ HTML: string }>(`message/${messages[0].ID}`);
      await new Promise((r) => setTimeout(r, 1100)); // an address gets one letter a second at most
      return { code: /\b\d{8}\b/.exec(HTML)![0], link: /href="([^"]+)"/.exec(HTML)![1].replaceAll('&amp;', '&') };
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`No letter came for ${address}`);
}
