"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ImagePlus, X } from "lucide-react";
import { normalizeImageUrl } from "@/lib/image-url";

const MAX_DIM = 1200;
const QUALITY = 0.85;

async function fileToResizedDataUrl(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error("Failed to decode image"));
    i.src = dataUrl;
  });

  let { width, height } = img;
  if (width > MAX_DIM || height > MAX_DIM) {
    const scale = Math.min(MAX_DIM / width, MAX_DIM / height);
    width = Math.round(width * scale);
    height = Math.round(height * scale);
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas not supported");
  ctx.drawImage(img, 0, 0, width, height);
  return canvas.toDataURL("image/jpeg", QUALITY);
}

export function ImagePicker({
  value: imageUrl,
  onChange,
  name = "imageUrl",
  dishName,
}: {
  value: string | null;
  onChange: (value: string | null) => void;
  name?: string;
  dishName?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [imageLink, setImageLink] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const linkInput = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const searchUrl = dishName?.trim()
    ? `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(dishName.trim())}`
    : undefined;

  function openImageLink() {
    setLinkError(null);
    dialog.current?.showModal();
    linkInput.current?.focus();
    if (searchUrl) window.open(searchUrl, "_blank", "noopener,noreferrer");
  }

  function applyImageLink() {
    const url = normalizeImageUrl(imageLink);
    if (!url) {
      setLinkError("Paste a public HTTP or HTTPS image link, not a search-results or recipe-page link.");
      return;
    }
    onChange(url);
    setImageLink("");
    setLinkError(null);
    setError(null);
    dialog.current?.close();
  }

  const handleFile = useCallback(async (file: File) => {
    setError(null);
    if (!file.type.startsWith("image/")) {
      setError("Not an image file");
      return;
    }
    setBusy(true);
    try {
      const url = await fileToResizedDataUrl(file);
      onChange(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to process image");
    } finally {
      setBusy(false);
    }
  }, [onChange]);

  // Global paste handler — paste anywhere on the page
  useEffect(() => {
    function onPaste(e: ClipboardEvent) {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          if (dialog.current?.open) {
            e.preventDefault();
            setLinkError("Paste an image address here, or cancel to paste the image itself.");
            return;
          }
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            handleFile(file);
            return;
          }
        }
      }
    }
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [handleFile]);

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleFile(file);
  }

  return (
    <div className="space-y-3">
      <input type="hidden" name={name} value={imageUrl ?? ""} />
      {imageUrl ? (
        <div className="relative">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageUrl}
            alt="Dish preview"
            referrerPolicy="no-referrer"
            onError={() => setError("The dish image could not be loaded. Try another image.")}
            onLoad={() => setError(null)}
            className="w-full max-h-64 object-cover rounded-lg border border-slate-300 dark:border-slate-700"
          />
          <button
            type="button"
            onClick={() => {
              onChange(null);
              setError(null);
            }}
            className="absolute top-2 right-2 h-8 w-8 flex items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80"
            aria-label="Remove image"
          >
            <X className="size-4" />
          </button>
        </div>
      ) : (
        <label
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
          className={`relative flex flex-col items-center justify-center gap-2 h-32 rounded-lg border-2 border-dashed cursor-pointer transition-colors ${
            dragOver
              ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-950/30"
              : "border-slate-300 dark:border-slate-700 hover:border-emerald-400"
          }`}
        >
          <ImagePlus className="size-6 text-slate-400" />
          <div className="text-sm text-slate-500 text-center px-3">
            {busy ? "Processing…" : "Paste, drop, or tap to add an image"}
          </div>
          {/*
            Native file input directly under user's tap — required for iOS
            WebKit. Programmatically clicking a hidden input via ref drops the
            change event when the OS hands off to the camera/photo picker.
          */}
          <input
            type="file"
            accept="image/*"
            className="absolute inset-0 opacity-0 cursor-pointer"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleFile(file);
              e.target.value = "";
            }}
          />
        </label>
      )}
      <button
        type="button"
        onClick={openImageLink}
        disabled={busy}
        aria-haspopup="dialog"
        className="min-h-12 px-3 rounded-lg border border-emerald-600 text-sm text-emerald-700 dark:text-emerald-400 disabled:opacity-60 disabled:cursor-not-allowed"
      >
        {dishName !== undefined ? "Find image" : "Use image link"}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            dialog.current?.close();
          }
        }}
        className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-md space-y-4 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-xl backdrop:bg-black/50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
      >
        <h2 id={titleId} className="text-xl font-bold">Use image link</h2>
        {searchUrl && (
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Copy an image address, then return here.{" "}
            <a href={searchUrl} target="_blank" rel="noopener noreferrer" className="text-emerald-700 dark:text-emerald-400 underline">
              If the search tab did not open, open Google Images.
            </a>
          </p>
        )}
        <label className="block text-sm font-medium">
          Image link
          <input
            ref={linkInput}
            type="text"
            inputMode="url"
            placeholder="Paste an image link"
            value={imageLink}
            maxLength={4000}
            onChange={(event) => {
              setImageLink(event.target.value);
              setLinkError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                if (!busy && imageLink.trim()) applyImageLink();
              }
            }}
            className="mt-1 w-full min-w-0 h-12 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </label>
        {linkError && <p role="alert" className="text-sm text-rose-600">{linkError}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => dialog.current?.close()} className="min-h-11 px-4 rounded-lg text-sm hover:bg-slate-100 dark:hover:bg-slate-800">
            Cancel
          </button>
          <button
            type="button"
            onClick={applyImageLink}
            disabled={busy || !imageLink.trim()}
            className="min-h-11 px-4 rounded-lg bg-emerald-600 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Okay
          </button>
        </div>
      </dialog>
      {error && <p role="alert" className="text-xs text-rose-600 mt-1">{error}</p>}
    </div>
  );
}
