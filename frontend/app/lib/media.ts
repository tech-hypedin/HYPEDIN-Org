// Phone photos are often 4-12 MB. Big JPEG/PNG/WebP photos are scaled down to a 2560px long side
// as JPEG before upload: plenty for proof review, and far kinder to mobile data at the venue.
// Other files (HEIC, videos, PDFs) are sent as they are.
const SHRINK_TYPES = ["image/jpeg", "image/png", "image/webp"];
const SHRINK_ABOVE_BYTES = 2.5 * 1024 * 1024;
const MAX_SIDE = 2560;

export const shrinkImage = async (file: File): Promise<File> => {
  if (!SHRINK_TYPES.includes(file.type) || file.size <= SHRINK_ABOVE_BYTES) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const ratio = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const width = Math.round(bitmap.width * ratio);
    const height = Math.round(bitmap.height * ratio);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob || blob.size >= file.size) return file;
    const name = file.name.replace(/\.[^.]+$/, "") + ".jpg";
    return new File([blob], name, { type: "image/jpeg", lastModified: file.lastModified });
  } catch {
    return file; // the browser couldn't decode it: send the original
  }
};

export const formatBytes = (bytes: number): string =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
