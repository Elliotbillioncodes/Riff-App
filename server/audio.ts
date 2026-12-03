import { execFile } from 'child_process';
import fs from 'fs';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export const TRANSCODED_AUDIO_FORMAT = 'audio/wav (16kHz mono pcm_s16le)';
export const TRANSCODED_AUDIO_MIME = 'audio/wav';

export async function transcodeToWav16kMono(
  inputPath: string,
  outputPath: string
): Promise<{
  outputPath: string;
  sizeBytes: number;
  latencyMs: number;
  format: string;
}> {
  const startMs = Date.now();
  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-i',
      inputPath,
      '-vn',
      '-ar',
      '16000',
      '-ac',
      '1',
      '-c:a',
      'pcm_s16le',
      '-f',
      'wav',
      outputPath,
    ],
    { timeout: 90_000, maxBuffer: 8 * 1024 * 1024 }
  );

  const stat = fs.statSync(outputPath);
  if (!stat.isFile() || stat.size <= 44) {
    throw new Error('Transcoded WAV audio is empty.');
  }

  return {
    outputPath,
    sizeBytes: stat.size,
    latencyMs: Date.now() - startMs,
    format: TRANSCODED_AUDIO_FORMAT,
  };
}
