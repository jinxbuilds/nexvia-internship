import { execFile } from "node:child_process";
import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import pino from "pino";
import { env } from "../src/config/env.js";

const run = promisify(execFile);

export const binaries = { ffmpegPath: env.FFMPEG_PATH, ffprobePath: env.FFPROBE_PATH };
export const quietLogger = pino({ level: "silent" });

/** A short real MP4 made by FFmpeg's test sources (colour bars, optionally a 440 Hz tone). */
export async function makeClip(options: { width: number; height: number; seconds: number; audio: boolean }) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fs03-clip-"));
  const file = path.join(dir, "clip.mp4");
  const { width, height, seconds, audio } = options;
  await run(binaries.ffmpegPath, [
    "-v", "error", "-nostdin", "-y",
    "-f", "lavfi", "-i", `testsrc2=size=${width}x${height}:rate=30`,
    ...(audio ? ["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000"] : []),
    "-t", String(seconds),
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "ultrafast",
    ...(audio ? ["-c:a", "aac", "-shortest"] : []),
    "-movflags", "+faststart",
    file,
  ]);
  return { file, body: await readFile(file) };
}

/** ffprobe's view of a media file's streams. */
export async function probeStreams(file: string) {
  const { stdout } = await run(binaries.ffprobePath, ["-v", "error", "-print_format", "json", "-show_streams", file]);
  return (JSON.parse(stdout) as { streams: { codec_type: string; codec_name: string; width?: number; height?: number }[] }).streams;
}
