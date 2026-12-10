import { notFound } from "next/navigation";
import { ImportPreview } from "./import-preview";
import AppLayout from "../(app)/layout";

export default function ImportUiCheckPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <AppLayout><ImportPreview /></AppLayout>;
}
