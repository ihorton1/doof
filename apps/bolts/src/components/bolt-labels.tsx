import React from "react";
import Link from "next/link";

export function BoltLabels({ labels }: { labels: string[] }) {
  if (labels.length === 0) return null;
  return (
    <div className="bolt-label-list" aria-label="Bolt labels">
      {labels.map((label) => (
        <Link key={label} href={`/search?${new URLSearchParams({ label })}`} className="button button-secondary label-chip">
          {label}
        </Link>
      ))}
    </div>
  );
}
