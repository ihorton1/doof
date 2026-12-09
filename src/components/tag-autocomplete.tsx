"use client";

import { TagAutocomplete as SharedTagAutocomplete, type TagAutocompleteProps as SharedTagAutocompleteProps } from "../../packages/web/tag-autocomplete";
import { getTagOptions } from "@/lib/dish-tags";
import { cn } from "@/lib/utils";

type TagAutocompleteProps = Omit<SharedTagAutocompleteProps, "options" | "suggestionsLabel" | "containerClassName" | "listClassName" | "optionClassName"> & {
  suggestions: string[];
  selected: string[];
  inlineSuggestions?: boolean;
};

export function TagAutocomplete({
  suggestions, selected, controlClassName, inlineSuggestions = false, ...props
}: TagAutocompleteProps) {
  return (
    <SharedTagAutocomplete
      {...props}
      options={getTagOptions(props.value, suggestions, selected)}
      suggestionsLabel="Tag suggestions"
      containerClassName="relative"
      controlClassName={controlClassName ?? "flex"}
      listClassName={cn(
        "z-30 mt-1 max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg dark:border-slate-700 dark:bg-slate-900",
        !inlineSuggestions && "absolute inset-x-0",
      )}
      optionClassName="block w-full break-words px-3 py-2 text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-800 data-[active=true]:bg-slate-100 dark:data-[active=true]:bg-slate-800 data-[create=true]:text-emerald-700 dark:data-[create=true]:text-emerald-400"
    />
  );
}
