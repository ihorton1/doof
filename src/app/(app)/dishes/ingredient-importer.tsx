"use client";

import { useEffect, useState, type ReactNode } from "react";
import { z } from "zod";
import type { ImportedRecipe, RecipeImportResult } from "@/lib/recipe-import";
import type { CheckDishDuplicates } from "@/lib/dish-duplicates";
import {
  convertedIngredients,
  createIngredientDraft,
  ingredientDraftError,
  type IngredientDraft,
  type IngredientFields,
} from "@/lib/ingredient-conversion";
import { IngredientSentence } from "./ingredient-sentence";
import { AiRecipeInput } from "./ai-recipe-input";

const resultSchema = z.object({
  recipes: z.array(z.object({
    name: z.string().trim().max(200),
    ingredients: z.array(z.string().min(1)).min(1).max(200),
    imageUrl: z.url().optional(),
  })).min(1).max(20),
  warnings: z.array(z.string()),
});

export function IngredientImporter({
  sourceUrl,
  autoPreview,
  currentImageUrl,
  aiOpen,
  onAiOpenChange,
  renderImagePicker,
  initialRecipe,
  onReplace,
  onUseImage,
  onCheckDuplicates,
}: {
  sourceUrl: string;
  autoPreview: boolean;
  currentImageUrl: string | null;
  aiOpen: boolean;
  onAiOpenChange: (open: boolean) => void;
  renderImagePicker?: (recipeName?: string) => ReactNode;
  initialRecipe?: ImportedRecipe;
  onReplace: (ingredients: IngredientFields[], details?: { name: string; notes?: string }) => void;
  onUseImage: (imageUrl: string | null) => void;
  onCheckDuplicates: CheckDishDuplicates;
}) {
  const [busy, setBusy] = useState(autoPreview);
  const [result, setResult] = useState<RecipeImportResult | null>(() =>
    initialRecipe ? { recipes: [initialRecipe], warnings: [] } : null,
  );
  const [selected, setSelected] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<IngredientDraft[][]>(() =>
    initialRecipe ? [initialRecipe.ingredients.map(createIngredientDraft)] : [],
  );
  const [previewSource, setPreviewSource] = useState<"url" | "ai">("url");
  const [previewVersion, setPreviewVersion] = useState(0);

  function clearPreview() {
    setResult(null);
    setError(null);
    setMessage(null);
  }

  useEffect(() => {
    if (!autoPreview) return;
    const controller = new AbortController();
    async function preview() {
      try {
        const response = await fetch("/api/recipes/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: sourceUrl }),
          signal: controller.signal,
        });
        if (response.redirected || response.status === 401) {
          throw new Error("Your session has expired. Sign in again before importing.");
        }
        const data: unknown = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok) {
          const failure = z.object({ error: z.string() }).safeParse(data);
          throw new Error(failure.success ? failure.data.error : "Could not import ingredients.");
        }
        const parsed = resultSchema.safeParse(data);
        if (!parsed.success) throw new Error("The import returned an invalid response. Please try again.");
        if (!await onCheckDuplicates({ name: parsed.data.recipes[0].name, sourceUrl }, controller.signal)) return;
        if (controller.signal.aborted) return;
        setResult(parsed.data);
        setDrafts(parsed.data.recipes.map((recipe) => recipe.ingredients.map(createIngredientDraft)));
        setSelected(0);
        const imageUrl = parsed.data.recipes[0].imageUrl;
        if (imageUrl) onUseImage(imageUrl);
      } catch (error) {
        if (!controller.signal.aborted) {
          setError(error instanceof Error ? error.message : "Could not import ingredients.");
        }
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    }
    void preview();
    return () => controller.abort();
  }, [autoPreview, sourceUrl, onUseImage, onCheckDuplicates]);

  const recipe = result?.recipes[selected];
  const recipeName = recipe?.name || "Untitled recipe";
  const recipeDetails = recipe?.name.trim()
    ? { name: recipe.name, ...(previewSource === "ai" ? { notes: recipe.notes } : {}) }
    : undefined;
  const currentDrafts = drafts[selected] ?? [];
  const included = currentDrafts.filter((draft) => !draft.dismissed && draft.name.trim());
  const ready = included.length > 0 && included.every((draft) => !ingredientDraftError(draft));

  function updateDraft(index: number, draft: IngredientDraft) {
    setDrafts(recipes => recipes.map((rows, recipeIndex) =>
      recipeIndex === selected ? rows.map((row, rowIndex) => rowIndex === index ? draft : row) : rows,
    ));
  }
  return (
    <div className={aiOpen || busy || error || message || result
      ? "space-y-3 rounded-lg border border-slate-200 dark:border-slate-700 p-3"
      : undefined}>
      <button
        type="button"
        disabled={busy}
        aria-expanded={aiOpen}
        aria-controls="ai-recipe-input"
        onClick={() => {
          onAiOpenChange(!aiOpen);
          clearPreview();
        }}
        className="absolute -top-12 right-0 min-h-10 px-3 rounded-lg border border-emerald-600 text-sm text-emerald-700 dark:text-emerald-400 disabled:opacity-60 disabled:cursor-not-allowed"
      >
        Import from AI
      </button>
      {aiOpen && (
        <AiRecipeInput
          onChange={clearPreview}
          onPreview={(recipe) => {
            setResult({ recipes: [recipe], warnings: [] });
            setDrafts([recipe.ingredients.map(createIngredientDraft)]);
            setSelected(0);
            setPreviewSource("ai");
            setPreviewVersion((version) => version + 1);
          }}
        />
      )}
      {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
      <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
        {busy ? "Fetching recipe ingredients..." : message}
      </p>
      {!recipe && renderImagePicker?.()}
      {result && recipe && (
        <div className="space-y-3">
          {result.warnings.map((warning) => (
            <p key={warning} className="text-sm text-amber-700 dark:text-amber-400">{warning}</p>
          ))}
          {aiOpen && renderImagePicker?.(recipe.name)}
          {result.recipes.length > 1 ? (
            <label className="block text-sm font-medium">
              Recipe to import
              <select
                value={selected}
                onChange={(event) => {
                  const index = Number(event.target.value);
                  setSelected(index);
                  const imageUrl = result.recipes[index].imageUrl;
                  if (imageUrl) onUseImage(imageUrl);
                  else if (recipe.imageUrl && currentImageUrl === recipe.imageUrl) onUseImage(null);
                }}
                className="block w-full mt-1 h-12 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                {result.recipes.map((recipe, index) => (
                  <option key={index} value={index}>{recipe.name || "Untitled recipe"} ({recipe.ingredients.length} ingredients)</option>
                ))}
              </select>
            </label>
          ) : (
            <h3 className="font-medium">{recipeName}</h3>
          )}
          {!aiOpen && (
            <>
              {!recipe.imageUrl && previewSource === "url" && (
                <p className="text-sm text-slate-500">No image was found for this recipe.</p>
              )}
              {renderImagePicker?.()}
            </>
          )}
          {recipeDetails?.notes !== undefined && (
            <div className="space-y-2">
              <h4 className="text-sm font-medium">Cooking instructions (Notes)</h4>
              <p className="text-sm whitespace-pre-wrap break-words">{recipeDetails.notes}</p>
            </div>
          )}
          <div className="space-y-3">
            {currentDrafts.map((draft, index) => draft.dismissed ? (
              <div key={`${previewVersion}-${selected}-${index}`} className="flex items-center justify-between gap-2 rounded-lg border border-dashed border-slate-300 p-3 text-sm dark:border-slate-700">
                <p role="status" className="min-w-0 break-words">Removed: {draft.original}</p>
                <button
                  type="button"
                  aria-label={`Undo removal of ${draft.original}`}
                  onClick={() => updateDraft(index, { ...draft, dismissed: false })}
                  className="min-h-10 shrink-0 px-2 font-medium text-emerald-700 dark:text-emerald-400"
                >
                  Undo
                </button>
              </div>
            ) : (
              <IngredientSentence
                key={`${previewVersion}-${selected}-${index}`}
                draft={draft}
                onChange={(updated) => updateDraft(index, updated)}
                onRemove={() => updateDraft(index, { ...draft, dismissed: true })}
              />
            ))}
          </div>
          {!ready && (
            <p className="text-sm text-amber-700 dark:text-amber-400">
              Enter at least one ingredient name and correct any field errors before applying.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!ready}
              className="min-h-10 px-3 rounded-lg bg-emerald-600 text-sm text-white hover:bg-emerald-700 disabled:opacity-60 disabled:cursor-not-allowed"
              onClick={() => {
                const ingredients = convertedIngredients(currentDrafts);
                onReplace(ingredients, recipeDetails);
                setMessage(recipeDetails?.notes !== undefined
                  ? `Applied recipe name, cooking instructions and ${ingredients.length} prepared ingredients. Save the dish when ready.`
                  : recipeDetails
                    ? `Applied recipe name and ${ingredients.length} prepared ingredients. Save the dish when ready.`
                    : `Replaced ingredient rows with ${ingredients.length} prepared ingredients. Review them and save the dish when ready.`);
                setResult(null);
              }}
            >
              {recipeDetails ? "Use recipe" : "Replace ingredients"} ({included.length})
            </button>
            <button
              type="button"
              onClick={() => setResult(null)}
              className="min-h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-sm"
            >
              Discard preview
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
