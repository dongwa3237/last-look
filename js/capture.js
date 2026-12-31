// Turns a video file into measurements inside this browser. The file is read into memory,
// decoded frame by frame with WebCodecs, and never sent anywhere.
import { readMp4 } from "./mp4.js";
import { measureSound } from "./loudness.js";
import { measurePicture } from "./picture.js";

const WIDE = 96;
const HIGH = 54;
export const MAX_BYTES = 700 * 1024 * 1024;

function pause() {
  return new Promise((resolve) => { setTimeout(resolve, 0); });
}

async function readFrames(buffer, video, progress) {
  if (typeof VideoDecoder === "undefined") {
    throw new Error("This browser cannot read single frames. Use a current version of Chrome, Edge or Safari on a computer.");
  }
  const config = { codec: video.codec, codedWidth: video.width, codedHeight: video.height, optimizeForLatency: false };
  if (video.description) {
    config.description = video.description;
  }
  const support = await VideoDecoder.isConfigSupported(config).catch(() => ({ supported: false }));
  if (!support.supported) {
    throw new Error(`This browser cannot decode ${video.codec}. Export a review copy as MP4 (H.264) and try that.`);
  }
  const small = new OffscreenCanvas(WIDE, HIGH);
  const smallContext = small.getContext("2d", { willReadFrequently: true, alpha: false });
  const frames = [];
  const thumbs = [];
  const stride = Math.max(0.4, video.seconds / 260);
  let before = null;
  let failure = null;
  let lastThumb = -Infinity;
  const decoder = new VideoDecoder({
    output(frame) {
      const time = frame.timestamp / 1e6;
      smallContext.drawImage(frame, 0, 0, WIDE, HIGH);
      const { data } = smallContext.getImageData(0, 0, WIDE, HIGH);
      const light = new Uint8Array(WIDE * HIGH);
      let sum = 0;
      let change = 0;
      for (let index = 0; index < light.length; index += 1) {
        const value = (data[index * 4] * 54 + data[index * 4 + 1] * 183 + data[index * 4 + 2] * 19) >> 8;
        light[index] = value;
        sum += value;
        change += before ? Math.abs(value - before[index]) : 0;
      }
      before = light;
      const diff = change / light.length;
      if (time - lastThumb >= stride || diff > 9) {
        const thumb = new OffscreenCanvas(192, Math.round((192 * video.height) / video.width));
        thumb.getContext("2d").drawImage(frame, 0, 0, thumb.width, thumb.height);
        thumbs.push({ time, image: thumb });
        lastThumb = time;
      }
      frames.push({ time, mean: sum / light.length, diff });
      frame.close();
    },
    error(error) {
      failure = error;
    },
  });
  decoder.configure(config);
  for (let index = 0; index < video.samples.length && !failure; index += 1) {
    const sample = video.samples[index];
    decoder.decode(new EncodedVideoChunk({
      type: sample.key ? "key" : "delta",
      timestamp: Math.round(sample.time * 1e6),
      duration: Math.round(sample.seconds * 1e6),
      data: new Uint8Array(buffer, sample.offset, sample.size),
    }));
    while (decoder.decodeQueueSize > 24 && !failure) {
      await pause();
    }
    if (index % 24 === 0) {
      progress(index / video.samples.length);
      await pause();
    }
  }
  if (!failure) {
    await decoder.flush().catch((error) => { failure ||= error; });
  }
  if (failure) {
    throw new Error(`The picture could not be decoded: ${failure.message}`);
  }
  return { frames, thumbs };
}

async function readSound(buffer, audio) {
  if (!audio) {
    return null;
  }
  const rate = audio.sampleRate >= 8000 && audio.sampleRate <= 96000 ? audio.sampleRate : 48000;
  const context = new OfflineAudioContext(Math.max(1, audio.channels), rate, rate);
  const decoded = await context.decodeAudioData(buffer.slice(0));
  const channels = [];
  for (let index = 0; index < decoded.numberOfChannels; index += 1) {
    channels.push(decoded.getChannelData(index));
  }
  await pause();
  return measureSound(channels, decoded.sampleRate);
}

/**
 * Measure a film.
 *
 * :param file: A File or Blob with an MP4 or MOV.
 * :param name: The name to show.
 * :param progress: Called with a stage name and a share from 0 to 1.
 * :return: The film's facts and measurements, with thumbnails for the strip.
 */
export async function measureFilm(file, name, progress) {
  if (file.size > MAX_BYTES) {
    throw new Error("This file is over 700 MB. Export a smaller review copy as MP4 (H.264) and try that.");
  }
  progress("Reading the file", 0);
  const buffer = await file.arrayBuffer();
  const { video, audio } = readMp4(buffer);
  progress("Listening to the sound", 0);
  let sound = null;
  try {
    sound = await readSound(buffer, audio);
  } catch (error) {
    throw new Error("The sound track could not be decoded. Export it as AAC and try again.");
  }
  const { frames, thumbs } = await readFrames(buffer, video, (share) => progress("Looking at every frame", share));
  return {
    name,
    seconds: video.seconds,
    fps: video.fps,
    width: video.width,
    height: video.height,
    codec: video.codec,
    transfer: video.color ? video.color.transfer : null,
    frameCount: frames.length,
    sound,
    picture: measurePicture(frames, video.fps),
    thumbs,
  };
}
