const MAX_EDGE = 1200;
const JPEG_QUALITY = 0.75;

function imageFromFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("This photo could not be opened. Choose a JPG, PNG, or WebP image."));
    };
    image.src = url;
  });
}

export async function compressPhoto(file) {
  if (!file || !file.type?.startsWith("image/")) {
    throw new Error("Choose an image photo to upload.");
  }

  let image;
  let bitmap = null;
  if ("createImageBitmap" in window) {
    try {
      bitmap = await createImageBitmap(file);
      image = bitmap;
    } catch {
      image = await imageFromFile(file);
    }
  } else {
    image = await imageFromFile(file);
  }

  const scale = Math.min(1, MAX_EDGE / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext("2d");
  if (!context) {
    bitmap?.close();
    throw new Error("Photo compression is not available in this browser.");
  }
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  bitmap?.close();

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY));
  if (!blob) throw new Error("This photo could not be compressed. Please choose another photo.");
  const name = file.name.replace(/\.[^.]+$/, "") || "job-photo";
  return new File([blob], `${name}.jpg`, { type: "image/jpeg", lastModified: Date.now() });
}
