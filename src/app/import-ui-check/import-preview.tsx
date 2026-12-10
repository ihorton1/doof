"use client";

import { useState } from "react";
import { DishForm } from "../(app)/dishes/dish-form";

export function ImportPreview() {
  const [saved, setSaved] = useState("");
  return (
    <main className="w-full min-w-0 max-w-xl mx-auto p-4 space-y-4">
      <h1 className="text-2xl font-bold">Ingredient import preview</h1>
      <p className="text-sm text-slate-500">
        Preview only: Save dish shows the prepared data below without writing to the database.
      </p>
      <DishForm
        initial={{
          name: "Banana Bread Pancakes",
          sourceUrl: "https://cooking.nytimes.com/recipes/792681050-banana-bread-pancakes",
        }}
        action={(data) => setSaved(JSON.stringify({
          name: data.get("name"),
          notes: data.get("notes"),
          sourceUrl: data.get("sourceUrl"),
          imageUrl: data.get("imageUrl"),
          ingredients: data.getAll("ingredient_name"),
          quantities: data.getAll("ingredient_quantity"),
          units: data.getAll("ingredient_unit"),
        }, null, 2))}
      />
      {saved && (
        <pre aria-label="Prepared dish data" className="text-sm whitespace-pre-wrap break-words rounded-lg border border-slate-300 dark:border-slate-700 p-3">
          {saved}
        </pre>
      )}
    </main>
  );
}
