
import type { SceneFrame } from '../types';

const DOWNSCALE_WIDTH = 32;
const DOWNSCALE_HEIGHT = 18;
// Threshold for scene change detection. A higher value means the algorithm is less sensitive to changes.
// This value was determined empirically and represents the sum of absolute differences between histograms.
const HISTOGRAM_DIFFERENCE_THRESHOLD = DOWNSCALE_WIDTH * DOWNSCALE_HEIGHT * 0.4;

/**
 * Calculates a simplified color histogram for a downscaled canvas context.
 * This is used for efficient frame comparison.
 */
const getHistogram = (context: CanvasRenderingContext2D): number[] => {
  const imageData = context.getImageData(0, 0, DOWNSCALE_WIDTH, DOWNSCALE_HEIGHT).data;
  const bins = 16;
  const histogram = new Array(bins * 3).fill(0);
  
  for (let i = 0; i < imageData.length; i += 4) {
    const r = Math.floor(imageData[i] / (256 / bins));
    const g = Math.floor(imageData[i + 1] / (256 / bins));
    const b = Math.floor(imageData[i + 2] / (256 / bins));
    histogram[r]++;
    histogram[g + bins]++;
    histogram[b + bins * 2]++;
  }
  return histogram;
};

/**
 * Compares two histograms and returns a numerical difference score.
 */
const compareHistograms = (h1: number[], h2: number[]): number => {
  let diff = 0;
  for (let i = 0; i < h1.length; i++) {
    diff += Math.abs(h1[i] - h2[i]);
  }
  return diff;
};

/**
 * Analyzes a video file to detect scene changes.
 * @param videoFile The video file to process.
 * @param onProgress A callback function to report analysis progress (0 to 1).
 * @returns A promise that resolves to an array of SceneFrame objects.
 */
export const detectSceneChanges = (
  videoFile: File,
  onProgress?: (progress: number) => void
): Promise<SceneFrame[]> => {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    const sceneFrames: SceneFrame[] = [];
    const url = URL.createObjectURL(videoFile);
    
    if (!context) {
      return reject(new Error("Could not create canvas context."));
    }

    // Use a small canvas for performance-critical histogram calculations
    canvas.width = DOWNSCALE_WIDTH;
    canvas.height = DOWNSCALE_HEIGHT;
    video.src = url;
    video.muted = true;

    let lastHistogram: number[] | null = null;
    let frameIdCounter = 0;

    // This function recursively seeks to the next frame to process
    const processFrame = (currentTime: number) => {
      // Base case: end of video
      if (currentTime > video.duration) {
        URL.revokeObjectURL(url);
        video.remove();
        canvas.remove();
        onProgress?.(1);
        resolve(sceneFrames);
        return;
      }
      
      onProgress?.(currentTime / video.duration);
      video.currentTime = currentTime;
    };

    video.addEventListener('loadedmetadata', () => {
        // Start processing from the beginning of the video
        processFrame(0);
    });

    video.addEventListener('seeked', async () => {
        context.drawImage(video, 0, 0, DOWNSCALE_WIDTH, DOWNSCALE_HEIGHT);
        const currentHistogram = getHistogram(context);

        let isSceneChange = false;
        // The first frame is always a new scene
        if (video.currentTime === 0) {
            isSceneChange = true;
        } else if (lastHistogram) {
            const diff = compareHistograms(lastHistogram, currentHistogram);
            if (diff > HISTOGRAM_DIFFERENCE_THRESHOLD) {
                isSceneChange = true;
            }
        }

        if (isSceneChange) {
            // A scene change was detected, so we capture a full-resolution frame
            const fullCanvas = document.createElement('canvas');
            const fullContext = fullCanvas.getContext('2d');
            if (fullContext) {
                fullCanvas.width = video.videoWidth;
                fullCanvas.height = video.videoHeight;
                fullContext.drawImage(video, 0, 0, video.videoWidth, video.videoHeight);
                const imageUrl = fullCanvas.toDataURL('image/jpeg', 0.85);
                sceneFrames.push({
                    id: frameIdCounter++,
                    timestamp: video.currentTime,
                    imageUrl: imageUrl,
                });
                fullCanvas.remove();
            }
        }
        
        lastHistogram = currentHistogram;

        // Process the next second of the video
        processFrame(video.currentTime + 1);
    });

    video.addEventListener('error', (e) => {
      URL.revokeObjectURL(url);
      reject(new Error(`Video error: ${video.error?.message}`));
    });

    video.load();
  });
};
