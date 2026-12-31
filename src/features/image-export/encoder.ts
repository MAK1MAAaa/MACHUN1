const WEBP_QUALITY = 0.92;
const ENCODE_TIMEOUT_MS = 30_000;

interface EncodingErrors {
  failed: string;
  timeout: string;
  exception?: string;
}

export async function encodeImage(canvas: HTMLCanvasElement, basename: string, errors: EncodingErrors) {
  let timeout: number | undefined;
  try {
    const blob = await new Promise<Blob | null>((resolve, reject) => {
      timeout = window.setTimeout(() => reject(new Error(errors.timeout)), ENCODE_TIMEOUT_MS);
      try {
        canvas.toBlob(resolve, "image/webp", WEBP_QUALITY);
      } catch (cause) {
        reject(errors.exception ? new Error(errors.exception, { cause }) : cause);
      }
    });
    // Browsers without a WebP encoder return PNG from the same toBlob call.
    if (!blob?.size || (blob.type !== "image/webp" && blob.type !== "image/png")) {
      throw new Error(errors.failed);
    }
    const extension = blob.type === "image/webp" ? "webp" : "png";
    return { blob, filename: `${basename}.${extension}` };
  } finally {
    window.clearTimeout(timeout);
  }
}
