"use client";

import React, { useRef, useState } from "react";
import { TagAutocomplete } from "../../../../packages/web/tag-autocomplete";
import { getLabelOptions } from "../lib/ideas";

export function LabelPicker({ labels, onChange, suggestions, disabled = false, autoFocus = false, errorId }: {
  labels: string[];
  onChange: (labels: string[]) => void;
  suggestions: string[];
  disabled?: boolean;
  autoFocus?: boolean;
  errorId?: string;
}) {
  const [input, setInput] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const cancelBlur = useRef(false);

  function add(raw: string) {
    const value = raw.trim();
    if (!value) return;
    if (!labels.includes(value)) onChange([...labels, value]);
    setInput("");
  }

  return (
    <fieldset className="label-picker" disabled={disabled} data-swipe-home-blocked={Boolean(input)}>
      <legend className="visually-hidden">Labels (optional)</legend>
      {labels.map((label) => <input key={label} type="hidden" name="labels" value={label} />)}
      <TagAutocomplete
        inputRef={inputRef}
        name="labels"
        aria-label="Add labels"
        aria-invalid={Boolean(errorId)}
        aria-describedby={errorId}
        suggestionsLabel="Label suggestions"
        value={input}
        onChange={setInput}
        onSelect={(value) => { add(value); inputRef.current?.focus(); }}
        options={getLabelOptions(input, suggestions, labels)}
        disabled={disabled}
        autoFocus={autoFocus}
        maxLength={80}
        placeholder={labels.length === 0 ? "Add labels (text or emoji)..." : "Add a label..."}
        containerClassName="label-autocomplete"
        controlClassName="label-input-box"
        listClassName="label-suggestions"
        optionClassName="label-suggestion"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            cancelBlur.current = true;
            setInput("");
            inputRef.current?.blur();
          } else if (event.key === "Enter" || event.key === "," || event.key === "Tab") {
            if (input.trim()) {
              event.preventDefault();
              add(input);
            }
          } else if (event.key === "Backspace" && !input && labels.length > 0) {
            event.preventDefault();
            onChange(labels.slice(0, -1));
          }
        }}
        onBlur={() => {
          if (cancelBlur.current) cancelBlur.current = false;
          else if (input.trim()) add(input);
        }}
      >
        {labels.map((label) => (
          <span key={label} className="label-token">
            {label}
            <button type="button" disabled={disabled} aria-label={`Remove ${label}`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onChange(labels.filter((value) => value !== label));
                inputRef.current?.focus();
              }}>&times;</button>
          </span>
        ))}
      </TagAutocomplete>
    </fieldset>
  );
}
