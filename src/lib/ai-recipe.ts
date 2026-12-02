import { z } from "zod";
import type { ImportedRecipe } from "./recipe-import";

export const MAX_AI_RECIPE_LENGTH = 100_000;

export const AI_RECIPE_PROMPT = `Format the recipe we have just discussed so I can import it into Doof.

Return exactly one Schema.org Recipe JSON object, with no Markdown fences, commentary or HTML:
{
  "@context": "https://schema.org",
  "@type": "Recipe",
  "name": "Recipe title",
  "recipeIngredient": [
    "2 tablespoons olive oil",
    "2 onions",
    "2 tins tomatoes",
    "salt"
  ],
  "recipeInstructions": [
    "Finely chop the onions. Use 400 g tins of tomatoes.",
    "Heat the olive oil and cook the onions, then add the tomatoes. Season with salt to taste."
  ]
}

Use the actual recipe, not the placeholder text above.
Preserve the recipe's quantities, units, temperatures, timings and cooking instructions. Do not invent missing details or convert measurements. You may reorganize ingredient wording as described below, but must not lose any recipe details.

Doof imports ingredient strings by splitting a leading numeric quantity, then a recognized unit if present, then treating ALL remaining text as the ingredient name. It does not automatically extract ingredient notes.
Make each ingredient as easy as possible to split into Quantity, Unit and Ingredient:
- Use one plain-text string per ingredient, ordered as "quantity unit ingredient", with spaces between them. Do not use objects, field labels, bullets, headings or multiple ingredients in one string.
- Put the numeric quantity first whenever supplied. Keep fractions and ranges, for example "1 1/2 cups flour" or "2-3 cloves garlic". Do not write quantities as words.
- Use only the unit actually supplied. Common supported units include g, kg, ml, l, oz, lb, tsp, tbsp, teaspoons, tablespoons, cups, cloves, tins, cans, packs, bunches, pinches and sprigs. Preserve the original unit spelling; do not invent a unit for counted ingredients: use "2 onions", not "2 pieces onions".
- Keep the ingredient name concise, retaining identifying details such as "plain flour", "smoked paprika" or "chopped tomatoes". Keep size or state details needed to choose the ingredient, such as "large eggs" or "frozen peas".
- Put preparation, serving, optionality and usage notes in the relevant cooking step, explicitly naming the ingredient. For example, "2 onions, finely chopped" becomes "2 onions" with "Finely chop the onions" in recipeInstructions. "salt, to taste" becomes "salt" with "Season with salt to taste" in recipeInstructions. Do not discard these details.
- Avoid package sizes, parentheses or alternative measurements between the quantity, unit and ingredient. For example, "2 x 400 g tins tomatoes" becomes "2 tins tomatoes", with "Use 400 g tins of tomatoes" in recipeInstructions. For "1 cup (200 g) rice", use "1 cup rice" and preserve the supplied 200 g equivalent in the relevant cooking step. Never calculate an equivalent yourself.
- If no quantity or unit was given, omit that part rather than guessing or inserting a placeholder. For alternatives, retain the recipe's choice without picking one for me; preserve any explanatory details in the cooking instructions.

Put each cooking step in its own plain-text string, in order. Do not add step numbers; Doof will number them.
Include only the five fields shown. Do not include image URLs, links or servings.
The name must be 1-200 characters. Include 1-200 ingredients, each at most 2,000 characters.
Keep each ingredient name at most 200 characters and each quantity and unit at most 50 characters.
Include 1-200 cooking steps. Keep the numbered instructions under 20,000 characters and the complete response under 100,000 characters.
Before replying, check that every ingredient follows these rules, has no preparation notes left in its name where they can be moved safely, and that all moved details are still present in the cooking instructions.
If the recipe is missing a name, ingredients or cooking instructions, ask me for the missing information rather than making it up.`;

const aiRecipeSchema = z.object({
  "@context": z.enum(["https://schema.org", "http://schema.org"]).optional(),
  "@type": z.literal("Recipe"),
  name: z.string().trim().min(1).max(200),
  recipeIngredient: z.array(z.string().trim().min(1).max(2000)).min(1).max(200),
  recipeInstructions: z.array(z.string().trim().min(1).max(20000)).min(1).max(200),
});

export class AiRecipeError extends Error {}

export function parseAiRecipe(input: string): ImportedRecipe & { notes: string } {
  if (input.length > MAX_AI_RECIPE_LENGTH) {
    throw new AiRecipeError("The response is too long. Paste at most 100,000 characters.");
  }
  const text = input.trim();
  if (!text) throw new AiRecipeError("Paste the chatbot's formatted recipe first.");
  const fenced = text.match(/^```(?:json|jsonld|application\/ld\+json)?\s*\r?\n([\s\S]*?)\r?\n```$/i);
  let data: unknown;
  try {
    data = JSON.parse(fenced ? fenced[1] : text);
  } catch {
    throw new AiRecipeError("This is not valid recipe JSON. Ask the chatbot to use the copied prompt, then paste its complete response.");
  }
  const parsed = aiRecipeSchema.safeParse(data);
  if (!parsed.success) {
    const field = parsed.error.issues[0].path[0];
    const messages: Record<string, string> = {
      "@context": "Use http://schema.org or https://schema.org for @context.",
      "@type": 'The response must have "@type": "Recipe".',
      name: "Include a recipe name between 1 and 200 characters.",
      recipeIngredient: "Include 1-200 ingredient strings, each between 1 and 2,000 characters.",
      recipeInstructions: "Include 1-200 cooking-step strings in recipeInstructions, with no empty steps.",
    };
    throw new AiRecipeError(
      messages[String(field)] ?? "Paste one Recipe JSON object using the format in the prompt.",
    );
  }
  const recipe = parsed.data;
  const notes = recipe.recipeInstructions.map((step, index) => `${index + 1}. ${step}`).join("\n\n");
  if (notes.length > 20000) {
    throw new AiRecipeError("The numbered cooking instructions exceed the 20,000-character Notes limit. Shorten them before importing.");
  }
  return { name: recipe.name, ingredients: recipe.recipeIngredient, notes };
}
