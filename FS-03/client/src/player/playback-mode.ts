export type PlaybackMode = "hls" | "mp4" | "none";

/**
 * How a lesson video is played.
 * - "hls": the HLS renditions through hls.js. It needs Media Source Extensions: Chrome,
 *   Edge and Firefox, desktop Safari, and Safari on iOS/iPadOS 17.1+ (ManagedMediaSource).
 * - "mp4": the original upload, while transcoding is pending or failed, or in a browser
 *   without MSE. Native HLS (`<video src="….m3u8">`, older iOS) is deliberately not used:
 *   the native player requests child playlists and segments without the signature query,
 *   so CloudFront would refuse them.
 * - "none": nothing playable yet.
 */
export function choosePlayback(video: { hlsUrl: string | null; streamUrl: string | null }, hlsSupported: boolean): PlaybackMode {
  if (video.hlsUrl && hlsSupported) return "hls";
  if (video.streamUrl) return "mp4";
  return "none";
}
