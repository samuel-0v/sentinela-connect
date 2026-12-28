import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

// Use one clock for both tracks, even when the camera resets its RTP timestamps.
// Prefer UDP while allowing TCP fallback in the same FFmpeg invocation.
export const rtspInput = ['-rtsp_transport', 'udp+tcp', '-use_wallclock_as_timestamps', '1'];
export const encodeAudio = ['-c:a', 'aac', '-ac', '1', '-ar', '48000', '-b:a', '48k'];
// A resampler reset must not insert silence all the way back to stream zero.
// Count encoded samples separately so the audio clock cannot jump backwards.
export const rtspAudio = ['-map', '0:a:0?', '-af', 'aresample=48000:async=1000', ...encodeAudio,
  '-bsf:a', 'setts=pts=N*1024:dts=N*1024'];
export const cameraAudio = ['-map', '0:a:0?', '-af', 'aresample=48000:async=1000:first_pts=0', ...encodeAudio];
export const copyAudio = ['-map', '0:a:0?', '-c:a', 'copy'];

export async function hasAudio(file: string) {
  const { stdout } = await promisify(execFile)('ffprobe', ['-v', 'error', '-select_streams', 'a:0',
    '-show_entries', 'stream=index', '-of', 'csv=p=0', file], { timeout: 15000 });
  return Boolean(stdout.trim());
}

// Matroska may report start_time=0 even when the first AAC packet is much later.
export async function firstAudioPacket(file: string) {
  const { stdout } = await promisify(execFile)('ffprobe', ['-v','error','-select_streams','a:0',
    '-read_intervals','%+#1','-show_entries','packet=pts_time','-of','csv=p=0',file], { timeout: 15000 });
  return Number(stdout.trim() || 0);
}
export const resetAudio = ['-bsf:a', 'setts=pts=PTS-STARTPTS:dts=DTS-STARTDTS'];
