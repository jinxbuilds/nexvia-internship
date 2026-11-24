/** Query parameters of a CloudFront custom-policy signed URL. */
const SIGNATURE_PARAMS = ["Policy", "Signature", "Key-Pair-Id"] as const;

/**
 * HLS playlists reference their children with relative URIs ("720p/index.m3u8",
 * "seg_000.ts"), and resolving those drops the master URL's query string, so CloudFront
 * would refuse them. The API signs the master URL with a policy that covers the whole asset
 * folder (`videos/<lesson>/<asset>/*`), so the same query is valid for every playlist and
 * segment. This copies it onto `requestUrl`, but only for files of that same asset on the
 * same host: the signature never leaks to another origin or another video.
 *
 * Unsigned master URLs (local storage, served by the API with the session cookie) and
 * requests outside the asset folder are returned unchanged. An existing signature is
 * replaced, which is how a renewed signature takes over mid-playback.
 */
export function withSignature(requestUrl: string, signedMasterUrl: string): string {
  const base = typeof window === "undefined" ? "http://localhost/" : window.location.href;
  const master = new URL(signedMasterUrl, base);
  if (!SIGNATURE_PARAMS.every((p) => master.searchParams.has(p))) return requestUrl;

  const request = new URL(requestUrl, master);
  if (request.origin !== master.origin) return requestUrl;
  const hlsAt = master.pathname.lastIndexOf("/hls/");
  const assetFolder = master.pathname.slice(0, hlsAt >= 0 ? hlsAt + 1 : master.pathname.lastIndexOf("/") + 1);
  if (!request.pathname.startsWith(assetFolder) || request.pathname.includes("/../")) return requestUrl;

  for (const p of SIGNATURE_PARAMS) request.searchParams.set(p, master.searchParams.get(p)!);
  return request.toString();
}
