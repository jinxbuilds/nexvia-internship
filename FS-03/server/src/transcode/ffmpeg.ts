import { spawn } from "node:child_process";
import { readdir } from "node:fs/promises";
import path from "node:path";

export interface ProbeResult {
  durationSeconds: number;
  width: number;
  height: number;
  hasAudio: boolean;
}

export interface Rendition {
  name: string;
  height: number;
  videoBitrate: string;
  maxRate: string;
  bufSize: string;
  audioBitrate: string;
}

/** The HLS ladder. Renditions taller than the source are skipped (no upscaling); 360p is always made. */
export const LADDER: readonly Rendition[] = [
  { name: "360p", height: 360, videoBitrate: "800k", maxRate: "856k", bufSize: "1200k", audioBitrate: "96k" },
  { name: "720p", height: 720, videoBitrate: "2800k", maxRate: "2996k", bufSize: "4200k", audioBitrate: "128k" },
];

export const SEGMENT_SECONDS = 6;
export const MASTER_PLAYLIST = "master.m3u8";

export interface Binaries {
  ffmpegPath: string;
  ffprobePath: string;
}

/** Runs a binary without a shell; resolves with stdout, rejects with the tail of stderr. */
function run(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const out: Buffer[] = [];
    let errTail = "";
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => {
      errTail = (errTail + chunk.toString("utf8")).slice(-2000);
    });
    child.on("error", (err) => reject(new Error(`${path.basename(command)} could not be started: ${err.message}`)));
    child.on("close", (code, signal) => {
      if (code === 0) return resolve(Buffer.concat(out).toString("utf8"));
      const lines = errTail.trim().split(/\r?\n/).slice(-5).join(" | ");
      reject(new Error(`${path.basename(command)} exited with ${signal ?? `code ${code}`}: ${lines || "no output"}`));
    });
  });
}

/** Reads duration, size and whether there is an audio track. */
export async function probe(file: string, bin: Binaries): Promise<ProbeResult> {
  const json = await run(bin.ffprobePath, [
    "-v", "error",
    "-print_format", "json",
    "-show_format",
    "-show_streams",
    file,
  ]);
  const data = JSON.parse(json) as {
    format?: { duration?: string };
    streams?: { codec_type?: string; width?: number; height?: number; duration?: string }[];
  };
  const video = data.streams?.find((s) => s.codec_type === "video");
  if (!video?.width || !video.height) throw new Error("The file has no video stream");
  const durationSeconds = Number(data.format?.duration ?? video.duration);
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) throw new Error("The video duration could not be read");
  return {
    durationSeconds,
    width: video.width,
    height: video.height,
    hasAudio: data.streams?.some((s) => s.codec_type === "audio") ?? false,
  };
}

export function renditionsFor(source: ProbeResult): Rendition[] {
  const fitting = LADDER.filter((r) => r.height <= source.height);
  return fitting.length > 0 ? fitting : [LADDER[0]!];
}

/**
 * FFmpeg writes the variant URIs into master.m3u8 from the output pattern, so it gets "/"
 * separators even on Windows (it accepts them there); backslashes would end up in the playlist.
 */
const forwardSlashes = (p: string) => p.split(path.sep).join("/");

/** The FFmpeg arguments for one pass that writes every rendition and the master playlist. */
export function hlsArguments(input: string, outDir: string, source: ProbeResult, renditions: Rendition[]): string[] {
  const out = forwardSlashes(outDir);
  const n = renditions.length;
  const scales = renditions.map((r, i) => `[s${i}]scale=-2:${r.height}[v${i}]`).join(";");
  const filter = n === 1 ? `[0:v]scale=-2:${renditions[0]!.height}[v0]` : `[0:v]split=${n}${renditions.map((_, i) => `[s${i}]`).join("")};${scales}`;

  const args = ["-hide_banner", "-nostdin", "-y", "-i", input, "-filter_complex", filter];
  renditions.forEach((_, i) => {
    args.push("-map", `[v${i}]`);
    if (source.hasAudio) args.push("-map", "0:a:0");
  });
  args.push(
    "-c:v", "libx264",
    "-preset", "veryfast",
    "-profile:v", "main",
    "-pix_fmt", "yuv420p",
    // A keyframe exactly every 6 s, and none in between from scene cuts, so every
    // rendition has the same segment boundaries and players can switch cleanly.
    "-sc_threshold", "0",
    "-force_key_frames", `expr:gte(t,n_forced*${SEGMENT_SECONDS})`,
  );
  renditions.forEach((r, i) => {
    args.push(`-b:v:${i}`, r.videoBitrate, `-maxrate:v:${i}`, r.maxRate, `-bufsize:v:${i}`, r.bufSize);
  });
  if (source.hasAudio) {
    args.push("-c:a", "aac", "-ac", "2", "-ar", "48000");
    renditions.forEach((r, i) => args.push(`-b:a:${i}`, r.audioBitrate));
  }
  const streamMap = renditions
    .map((r, i) => (source.hasAudio ? `v:${i},a:${i},name:${r.name}` : `v:${i},name:${r.name}`))
    .join(" ");
  args.push(
    "-f", "hls",
    "-hls_time", String(SEGMENT_SECONDS),
    "-hls_playlist_type", "vod",
    "-hls_flags", "independent_segments",
    "-hls_segment_type", "mpegts",
    "-hls_segment_filename", `${out}/%v/seg_%03d.ts`,
    "-master_pl_name", MASTER_PLAYLIST,
    "-var_stream_map", streamMap,
    `${out}/%v/index.m3u8`,
  );
  return args;
}

/** Every file below `dir`, as paths relative to it with "/" separators, sorted. */
export async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join("/"))
    .sort();
}

/** Transcodes `input` to HLS in `outDir` (master.m3u8 plus one folder per rendition). */
export async function transcodeToHls(input: string, outDir: string, source: ProbeResult, bin: Binaries) {
  const renditions = renditionsFor(source);
  await run(bin.ffmpegPath, hlsArguments(input, outDir, source, renditions));
  return { renditions, files: await listFiles(outDir) };
}
