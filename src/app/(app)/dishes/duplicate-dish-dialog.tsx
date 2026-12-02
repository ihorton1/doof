"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Image as ImageIcon } from "lucide-react";
import type { DuplicateDish } from "@/lib/dish-duplicates";

export function DuplicateDishDialog({ dishes, onDecision }: {
  dishes: DuplicateDish[];
  onDecision: (proceed: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onDecision(false); }}
      onKeyDown={(event) => {
        if (event.key === "Escape") { event.preventDefault(); onDecision(false); }
      }}
      className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-md space-y-4 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-xl backdrop:bg-black/50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
    >
      <h2 id={titleId} className="text-xl font-bold">Possible duplicate recipe</h2>
      <p className="text-sm text-slate-600 dark:text-slate-400">
        These dishes already have the same title or source link. Open a dish in a new tab to check it, or continue anyway.
      </p>
      <ul className="space-y-2">
        {dishes.map(dish => (
          <li key={dish.id}>
            <a
              href={`/dishes/${encodeURIComponent(dish.id)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex min-h-16 items-center gap-3 rounded-lg p-2 text-emerald-700 hover:bg-slate-100 dark:text-emerald-400 dark:hover:bg-slate-800"
            >
              <DuplicateThumbnail dish={dish} />
              <span className="min-w-0 break-words font-medium">{dish.name}</span>
            </a>
          </li>
        ))}
      </ul>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => onDecision(true)} className="min-h-11 px-4 rounded-lg bg-emerald-600 text-sm font-medium text-white hover:bg-emerald-700">
          Continue anyway
        </button>
      </div>
    </dialog>
  );
}

function DuplicateThumbnail({ dish }: { dish: DuplicateDish }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-slate-100 text-slate-400 dark:bg-slate-800">
      {dish.imageUrl && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={dish.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="size-full object-cover" />
      ) : (
        <ImageIcon className="size-6" aria-hidden />
      )}
    </span>
  );
}
