import { fetchHtmlPage, PageFetchError } from "../../packages/web/fetch-page";
import { RecipeImportError } from "./recipe-import";

export { assertPublicAddress, publicLookup, validatePageUrl as validateRecipeUrl } from "../../packages/web/fetch-page";

export async function fetchRecipePage(input: string): Promise<{ html: string; url: string }> {
  try {
    return await fetchHtmlPage(input, "Doof/0.1 (recipe ingredient importer)");
  } catch (error) {
    if (error instanceof PageFetchError) throw new RecipeImportError(error.message);
    throw error;
  }
}
