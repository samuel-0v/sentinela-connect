import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

// The main camera stream is fixed at 15 fps, one video packet per frame.
export const fps = 15;
export const frameClock = 'setts=pts=N/(15*TB):dts=N/(15*TB)';

// These camera feeds have no B-frames. Retain real gaps instead of assuming
// a fixed frame rate. Leave room for millisecond rounding in Matroska.
const rtspClock = 'if(eq(N,0),max(0,PTS),max(PREV_OUTPTS+ceil(0.002/TB),PTS))';
export const monotonicVideo = "setts=pts='" + rtspClock + "':dts='" + rtspClock + "'";

export function wrongClock(frames: number, seconds: number) {
  const expected = frames / fps;
  // Allow small gaps caused by packet loss and normal start-time offsets.
  return !Number.isFinite(seconds) || seconds <= 0 ||
    expected - seconds > Math.max(0.3, expected * 0.05) || seconds > Math.max(90, expected * 3);
}

export async function timing(file: string) {
  const { stdout } = await promisify(execFile)('ffprobe', [
    '-v', 'quiet', '-select_streams', 'v:0', '-count_packets',
    '-show_entries', 'stream=nb_read_packets:format=duration', '-of', 'json', file
  ], { timeout: 30000 });
  const info = JSON.parse(stdout);
  const frames = Number(info.streams?.[0]?.nb_read_packets);
  if (!Number.isInteger(frames) || frames < 1) throw new Error('Vídeo sem quadros');
  const seconds = Number(info.format?.duration);
  return { frames, seconds, broken: wrongClock(frames, seconds) };
}
