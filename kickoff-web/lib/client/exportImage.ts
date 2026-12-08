"use client";

import { domToBlob, domToPng } from "modern-screenshot";

const DEFAULT_BACKGROUND = "#0A0A0F";
const IMAGE_LOAD_TIMEOUT_MS = 5000;

export interface ExportNodeOptions {
  backgroundColor?: string;
  scale?: number;
}

async function addKickoffWatermark(
  blob: Blob,
  backgroundColor: string,
): Promise<Blob> {
  const objectUrl = URL.createObjectURL(blob);
  const logoUrl = "/kickoff-logo-wordmark.png";

  try {
    const [image, logo] = await Promise.all([
      new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("Couldn't load exported image."));
      element.src = objectUrl;
      }),
      new Promise<HTMLImageElement>((resolve, reject) => {
        const element = new Image();
        element.onload = () => resolve(element);
        element.onerror = () => reject(new Error("Couldn't load the Kickoff wordmark."));
        element.src = logoUrl;
      }),
    ]);

    const logoCanvas = document.createElement("canvas");
    logoCanvas.width = logo.naturalWidth;
    logoCanvas.height = logo.naturalHeight;
    const logoContext = logoCanvas.getContext("2d", { willReadFrequently: true });
    if (!logoContext) return blob;
    logoContext.drawImage(logo, 0, 0);

    const { data, width, height } = logoContext.getImageData(
      0,
      0,
      logoCanvas.width,
      logoCanvas.height,
    );
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (data[(y * width + x) * 4 + 3] <= 8) continue;
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    }
    if (maxX < minX || maxY < minY) return blob;

    const logoSourceWidth = maxX - minX + 1;
    const logoSourceHeight = maxY - minY + 1;
    const margin = Math.max(12, Math.round(image.naturalWidth * 0.012));
    const logoWidth = Math.min(
      Math.round(image.naturalWidth * 0.14),
      logoSourceWidth,
    );
    const logoHeight = Math.round(
      logoWidth * (logoSourceHeight / logoSourceWidth),
    );
    const headerHeight = logoHeight + margin * 2;

    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight + headerHeight;
    const context = canvas.getContext("2d");
    if (!context) return blob;

    context.fillStyle = backgroundColor;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, headerHeight);
    const logoX = (canvas.width - logoWidth) / 2;
    const logoY = margin;

    context.drawImage(
      logo,
      minX,
      minY,
      logoSourceWidth,
      logoSourceHeight,
      logoX,
      logoY,
      logoWidth,
      logoHeight,
    );

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (watermarked) =>
          watermarked
            ? resolve(watermarked)
            : reject(new Error("Couldn't add the Kickoff watermark.")),
        "image/png",
        1,
      );
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function waitForImages(root: HTMLElement): Promise<void> {
  const images = Array.from(root.querySelectorAll("img"));
  return Promise.all(
    images.map(
      (image) =>
        new Promise<void>((resolve) => {
          if (image.complete) {
            resolve();
            return;
          }

          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timer);
            image.removeEventListener("load", finish);
            image.removeEventListener("error", finish);
            resolve();
          };
          const timer = window.setTimeout(finish, IMAGE_LOAD_TIMEOUT_MS);

          image.addEventListener("load", finish, { once: true });
          image.addEventListener("error", finish, { once: true });
        }),
    ),
  ).then(() => undefined);
}

async function capture(node: HTMLElement, scale: number, backgroundColor: string): Promise<Blob> {
  const options = {
    scale,
    backgroundColor,
    timeout: IMAGE_LOAD_TIMEOUT_MS,
  };

  if (typeof domToBlob === "function") {
    return domToBlob(node, options);
  }

  const dataUrl = await domToPng(node, options);
  const response = await fetch(dataUrl);
  return response.blob();
}

/**
 * Render a DOM node to a PNG blob after fonts and images settle.
 * Retries once at scale 1 before surfacing a user-facing error.
 */
export async function exportNodeToBlob(
  node: HTMLElement,
  options?: ExportNodeOptions,
): Promise<Blob> {
  const backgroundColor = options?.backgroundColor ?? DEFAULT_BACKGROUND;
  const scale = options?.scale ?? 2;

  if (typeof document !== "undefined" && "fonts" in document) {
    await document.fonts.ready;
  }
  await waitForImages(node);

  try {
    return await addKickoffWatermark(
      await capture(node, scale, backgroundColor),
      backgroundColor,
    );
  } catch {
    try {
      return await addKickoffWatermark(
        await capture(node, 1, backgroundColor),
        backgroundColor,
      );
    } catch {
      throw new Error("Couldn't create the image. Please try again.");
    }
  }
}

export async function exportNodeToPngDataUrl(
  node: HTMLElement,
  options?: ExportNodeOptions,
): Promise<string> {
  const blob = await exportNodeToBlob(node, options);
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error("Couldn't encode the exported image."));
    reader.onerror = () => reject(new Error("Couldn't encode the exported image."));
    reader.readAsDataURL(blob);
  });
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function canShareFiles(file: File): boolean {
  if (
    typeof navigator === "undefined" ||
    typeof navigator.share !== "function" ||
    typeof navigator.canShare !== "function"
  ) {
    return false;
  }

  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

export async function shareFile(file: File, title: string): Promise<void> {
  if (typeof navigator === "undefined" || typeof navigator.share !== "function") {
    throw new Error("Sharing is not supported on this device.");
  }

  try {
    await navigator.share({ files: [file], title });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") return;
    throw error;
  }
}
