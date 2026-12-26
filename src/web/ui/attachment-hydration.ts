export type AttachmentHydrationDeps = {
  sharedAttachmentResolver: ((cid: string, mimeType: string) => Promise<string | null>) | undefined;
  saveObjectUrlAs: (objectUrl: string, name: string, mimeType: string) => Promise<void>;
  openLightbox: (url: string, name: string, mime: string) => void;
  /** Everything but a photo: its own app, after the warning (open-file-elsewhere.ts). */
  openElsewhere: (url: string, name: string, mime: string) => void;
};

/**
 * After rendering, turn the bytes this device holds into a usable blob URL for each
 * attachment: photos get a preview and open in the app, any other file opens in its own app.
 */
export function hydrateAttachmentImages(container: HTMLElement, deps: AttachmentHydrationDeps): void {
  if (!deps.sharedAttachmentResolver) return;
  const cards = container.querySelectorAll('.ipfs-attachment[data-ipfs-cid]');
  cards.forEach((cardEl) => {
    const card = cardEl as HTMLElement;
    if (card.dataset.localReady === '1') return; // already using local bytes
    const cid = card.getAttribute('data-ipfs-cid') || '';
    const mime = card.getAttribute('data-ipfs-mime') || '';
    const name = card.getAttribute('data-ipfs-name') || 'download';
    const img = card.querySelector('img.ipfs-attachment-img') as HTMLImageElement | null;
    const dl = card.querySelector('a.ipfs-attachment-download') as HTMLAnchorElement | null;
    let objectUrl = '';
    const isImage = mime.startsWith('image/');
    const save = (e: Event) => { e.preventDefault(); e.stopPropagation(); void deps.saveObjectUrlAs(objectUrl, name, mime); };
    const leave = (e: Event) => { e.preventDefault(); e.stopPropagation(); deps.openElsewhere(objectUrl, name, mime); };
    const view = (e: Event) => { e.stopPropagation(); deps.openLightbox(objectUrl, name, mime); };
    void deps.sharedAttachmentResolver!(cid, mime).then((url) => {
      if (!url) return; // bytes not here yet — a later fetch/re-render resolves it
      objectUrl = url;
      card.dataset.localReady = '1';
      card.style.cursor = 'pointer';
      card.onclick = isImage ? view : leave;
      const loading = card.querySelector('.ipfs-attachment-loading') as HTMLElement | null;
      if (loading) loading.hidden = true;
      if (img) {
        img.src = url;
        img.hidden = false;
      }
      if (dl) {
        dl.hidden = false;
        dl.onclick = isImage ? save : leave;
      }
    }).catch(() => { /* leave the loading state; a later fetch/re-render can resolve it */ });
  });
}
