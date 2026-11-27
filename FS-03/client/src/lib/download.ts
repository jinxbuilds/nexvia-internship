import { apiUrl } from "../api/client";

/**
 * Starts a file download by navigating to its URL. The server answers with
 * Content-Disposition: attachment, so the page stays where it is. A module of its own so tests can mock it.
 */
export function startDownload(url: string): void {
  window.location.assign(apiUrl(url));
}
