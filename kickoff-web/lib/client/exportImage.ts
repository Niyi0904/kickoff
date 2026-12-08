"use client";

import { domToBlob, domToPng } from "modern-screenshot";

const DEFAULT_BACKGROUND = "#0A0A0F";
const IMAGE_LOAD_TIMEOUT_MS = 5000;

export interface ExportNodeOptions {
  backgroundColor?: string;
  scale?: number;
}

const KICKOFF_WATERMARK_TEXT = "KICKOFF";

async function addKickoffWatermark(blob: Blob): Promise<Blob> {
  const objectUrl = URL.createObjectURL(blob);

  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("Couldn't load exported image."));
      element.src = objectUrl;
    });

    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    if (!context) return blob;

    context.drawImage(image, 0, 0);

    const fontSize = Math.max(18, Math.round(canvas.width * 0.018));
    const paddingX = Math.max(14, Math.round(canvas.width * 0.012));
    const paddingY = Math.max(8, Math.round(fontSize * 0.36));
    context.font = `900 ${fontSize}px Arial, sans-serif`;
    context.textBaseline = "middle";
    const textWidth = context.measureText(KICKOFF_WATERMARK_TEXT).width;
    const pillWidth = textWidth + paddingX * 2;
    const pillHeight = fontSize + paddingY * 2;
    const margin = Math.max(12, Math.round(canvas.width * 0.012));
    const pillX = canvas.width - pillWidth - margin;
    const pillY = canvas.height - pillHeight - margin;

    context.fillStyle = "rgba(6, 12, 10, 0.78)";
    context.beginPath();
    context.roundRect(pillX, pillY, pillWidth, pillHeight, pillHeight / 2);
    context.fill();

    context.fillStyle = "#38b86a";
    context.fillText(
      KICKOFF_WATERMARK_TEXT,
      pillX + paddingX,
      pillY + pillHeight / 2,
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
    );
  } catch {
    try {
      return await addKickoffWatermark(
        await capture(node, 1, backgroundColor),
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
