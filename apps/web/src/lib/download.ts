// The site's last door: run the whole thing yourself. One place names it, so
// the queue, the settings offer and the spoken limit all point at the same
// address. A deployment can point it elsewhere with NEXT_PUBLIC_DOWNLOAD_URL;
// unset, it is this project's releases page.
const FALLBACK = "https://github.com/antonpictures/imperialdaily.com/releases/latest";

export const downloadUrl = (): string => process.env.NEXT_PUBLIC_DOWNLOAD_URL?.trim() || FALLBACK;
