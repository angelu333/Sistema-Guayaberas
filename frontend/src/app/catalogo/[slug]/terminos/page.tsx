import { use } from "react";
import { StoreLegalView } from "@/components/legal/StoreLegalView";

export default function StoreTermsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  return <StoreLegalView slug={slug} docType="terms" />;
}
