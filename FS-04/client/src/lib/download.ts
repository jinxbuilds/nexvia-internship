/**
 * Starts a browser download of `url`. The server sends `Content-Disposition: attachment`,
 * so the current page stays where it is. Kept in its own module so tests can replace it.
 */
export function startDownload(url: string) {
  const link = document.createElement("a");
  link.href = url;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
}
