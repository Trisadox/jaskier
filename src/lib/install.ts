import { create } from 'zustand';

interface Offer extends Event {
  prompt: () => Promise<unknown>;
}

/** The browser's offer to put the website on the home screen. It comes early and once, so it is kept until it is wanted. */
export const useInstall = create<{ offer?: Offer }>(() => ({}));

if (typeof window !== 'undefined') {
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    useInstall.setState({ offer: e as Offer });
  });
  addEventListener('appinstalled', () => useInstall.setState({ offer: undefined }));
}

export async function install(): Promise<void> {
  const { offer } = useInstall.getState();
  useInstall.setState({ offer: undefined }); // each offer can be used once
  await offer?.prompt();
}