/**
 * Pictures are shrunk and re-encoded in the browser before upload: a 12 MB
 * phone photo becomes ~150 KB, its EXIF (location, camera) is gone, and its
 * orientation is applied to the pixels. createImageBitmap applies EXIF
 * orientation by default in current browsers. Safari cannot write WebP from
 * a canvas, so it gets JPEG on a white background instead.
 */

/** Longest side kept. Cards show pictures at most ~420 CSS px wide, so this stays sharp on 3x screens. */
export const MAX_PICTURE_SIDE = 1280;
const MAX_BYTES = 2_000_000;

const toBlob = (canvas: HTMLCanvasElement, type: string, quality: number) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

export async function preparePicture(file: File): Promise<Blob> {
  if (file.type === 'image/gif') {
    // Re-encoding would drop the animation; the server removes a GIF's comments instead.
    if (file.size > MAX_BYTES) throw new Error('This GIF is over 2 MB. Choose a smaller one.');
    return file;
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('This picture could not be opened. Use a PNG, JPEG, WebP or GIF file.');
  }
  try {
    const scale = Math.min(1, MAX_PICTURE_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This browser cannot prepare pictures. Try another browser.');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    let blob = await toBlob(canvas, 'image/webp', 0.85);
    if (blob?.type !== 'image/webp') {
      ctx.globalCompositeOperation = 'destination-over'; // white behind transparent parts
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      blob = await toBlob(canvas, 'image/jpeg', 0.85);
    }
    if (!blob) throw new Error('This picture could not be prepared. Try another file.');
    if (blob.size > MAX_BYTES) throw new Error('This picture is still over 2 MB after shrinking. Choose a simpler one.');
    return blob;
  } finally {
    bitmap.close();
  }
}
