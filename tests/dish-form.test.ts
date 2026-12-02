import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DishForm } from "../src/app/(app)/dishes/dish-form";
import { IngredientImporter } from "../src/app/(app)/dishes/ingredient-importer";
import { ImagePicker } from "../src/app/(app)/dishes/image-picker";

test("dish notes are a multiline field below ingredients with shopping-list guidance", () => {
  const html = renderToStaticMarkup(createElement(DishForm, { action() {} }));
  const textarea = html.match(/<textarea\b[^>]*name="notes"[^>]*>/)?.[0];
  assert.ok(textarea);
  assert.match(textarea, /rows="6"/);
  assert.match(textarea, /maxLength="20000"/i);
  assert.match(textarea, /aria-describedby="dish-notes-help"/);
  assert.match(textarea, /!h-auto min-h-40 resize-y/);
  assert.match(html, /id="dish-notes-help"/);
  assert.match(html, /Saved with the dish, never added to your shopping list/);
  assert.ok(html.indexOf('name="ingredient_name"') < html.indexOf('name="notes"'));
});

test("editing preserves existing multiline notes in the submitted field", () => {
  const notes = "Make ahead.\nUse a potato ricer.";
  const html = renderToStaticMarkup(createElement(DishForm, {
    action() {},
    initial: { notes },
  }));
  assert.ok(html.includes(`>${notes}</textarea>`));
});

test("each ingredient has a separate optional note field with existing values preserved", () => {
  const html = renderToStaticMarkup(createElement(DishForm, {
    action() {},
    initial: {
      ingredients: [
        { name: "butter", quantity: "227", unit: "g", notes: "room temperature" },
        { name: "garlic", quantity: "1", unit: "head", notes: null },
      ],
    },
  }));
  const fields = html.match(/<input\b[^>]*name="ingredient_notes"[^>]*>/g) ?? [];
  assert.equal(fields.length, 2);
  assert.doesNotMatch(html, /ingredient-notes-help/);
  assert.match(fields[0], /value="room temperature"/);
  assert.match(fields[1], /value=""/);
  for (const [index, field] of fields.entries()) {
    assert.match(field, /maxLength="200"/i);
    assert.ok(field.includes(`aria-label="Notes for ingredient ${index + 1}"`));
    assert.match(field, /col-start-2 row-start-2 sm:col-start-4 sm:row-start-1/);
  }
  assert.doesNotMatch(html, /Ingredient notes \(e\.g\./);
});

test("manual dish image controls preserve the selected image without offering search", () => {
  const html = renderToStaticMarkup(createElement(DishForm, {
    action() {},
    initial: { name: "Rice & peas / lime", imageUrl: "https://images.example.com/rice.jpg" },
  }));
  assert.doesNotMatch(html, /google\.com\/search|search Google Images/);
  assert.match(html, /<button\b[^>]*aria-haspopup="dialog"[^>]*>Use image link<\/button>/);
  const dialogHtml = html.match(/<dialog\b[\s\S]*?<\/dialog>/)?.[0];
  assert.ok(dialogHtml);
  assert.match(dialogHtml, /Image link<input/);
  assert.match(dialogHtml, />Okay<\/button>/);
  assert.doesNotMatch(html.replace(dialogHtml, ""), /placeholder="Paste an image link"/);
  assert.match(html, /name="imageUrl" value="https:\/\/images\.example\.com\/rice\.jpg"/);
  assert.match(html, /aria-label="Remove image"/);
});

test("unnamed dishes offer upload and a link dialog without an empty image search", () => {
  const html = renderToStaticMarkup(createElement(DishForm, { action() {} }));
  assert.doesNotMatch(html, /google\.com\/search/);
  assert.doesNotMatch(html, /search Google Images/);
  assert.match(html, /type="file" accept="image\/\*"/);
  assert.match(html, /aria-haspopup="dialog"/);
});

test("AI previews offer image selection using the preview name before ingredient preparation", () => {
  const html = renderToStaticMarkup(createElement(IngredientImporter, {
    sourceUrl: "",
    autoPreview: false,
    currentImageUrl: null,
    aiOpen: true,
    onAiOpenChange() {},
    onReplace() {},
    onUseImage() {},
    onCheckDuplicates: async () => true,
    initialRecipe: { name: "Tomato & chickpea stew", ingredients: ["2 tins tomatoes"] },
    renderImagePicker: (dishName) => createElement(ImagePicker, {
      value: null,
      onChange() {},
      dishName,
    }),
  }));
  assert.ok(html.includes(`q=${encodeURIComponent("Tomato & chickpea stew")}`));
  const search = html.match(/<a\b[^>]*href="https:\/\/www\.google\.com\/search[^"]*"[^>]*>/)?.[0];
  assert.ok(search);
  assert.match(search, /target="_blank"/);
  assert.match(search, /rel="noopener noreferrer"/);
  const dialogIndex = html.indexOf("<dialog");
  assert.ok(html.indexOf("google.com/search") > dialogIndex);
  const buttonIndex = html.indexOf('aria-haspopup="dialog"');
  assert.match(html, /<button\b[^>]*aria-haspopup="dialog"[^>]*>Find image<\/button>/);
  assert.ok(buttonIndex > html.indexOf('type="file"'));
  const titleIndex = html.indexOf('<h3 class="font-medium">Tomato &amp; chickpea stew</h3>');
  assert.ok(titleIndex > buttonIndex);
  assert.ok(titleIndex < html.indexOf('aria-label="Ingredient: 2 tins tomatoes"'));
  assert.equal((html.match(/name="imageUrl"/g) ?? []).length, 1);
});

test("URL previews show the selected image with a remove control instead of an opt-in button", () => {
  const html = renderToStaticMarkup(createElement(DishForm, {
    action() {},
    initial: {
      sourceUrl: "https://example.com/stew",
      imageUrl: "https://images.example.com/stew.jpg",
    },
    initialRecipe: {
      name: "Stew",
      ingredients: ["2 tins tomatoes"],
      imageUrl: "https://images.example.com/stew.jpg",
    },
  }));
  assert.match(html, /alt="Dish preview"/);
  assert.match(html, /aria-label="Remove image"/);
  assert.doesNotMatch(html, />Use image<\/button>|Image selected|Restore recipe image/);
  assert.doesNotMatch(html, /google\.com\/search|search Google Images/);
  assert.ok(html.indexOf('alt="Dish preview"') < html.indexOf('aria-label="Ingredient: 2 tins tomatoes"'));
  assert.equal((html.match(/name="imageUrl"/g) ?? []).length, 1);
});

test("URL previews with a removed image offer upload in place before ingredient preparation", () => {
  const html = renderToStaticMarkup(createElement(DishForm, {
    action() {},
    initial: { sourceUrl: "https://example.com/stew", imageUrl: null },
    initialRecipe: {
      name: "Stew",
      ingredients: ["2 tins tomatoes"],
      imageUrl: "https://images.example.com/stew.jpg",
    },
  }));
  assert.doesNotMatch(html, /<img|Restore recipe image|google\.com\/search/);
  assert.match(html, /type="file" accept="image\/\*"/);
  assert.ok(html.indexOf('type="file"') < html.indexOf('aria-label="Ingredient: 2 tins tomatoes"'));
  assert.equal((html.match(/name="imageUrl"/g) ?? []).length, 1);
});
