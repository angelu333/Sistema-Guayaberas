import Link from "next/link";
import { ArrowLeft, ShieldCheck } from "lucide-react";

interface LegalPageShellProps {
  badge: string;
  title: string;
  subtitle: string;
  lastUpdated: string;
  backHref: string;
  backLabel: string;
  footerNote: string;
  children: React.ReactNode;
}

export function LegalPageShell({
  badge,
  title,
  subtitle,
  lastUpdated,
  backHref,
  backLabel,
  footerNote,
  children,
}: LegalPageShellProps) {
  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#26302B] flex flex-col">
      <header className="bg-white border-b border-[#EDE7DA]">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-4">
          <Link
            href={backHref}
            className="inline-flex items-center gap-2 text-xs font-semibold text-[#556B5D] hover:text-[#26302B] transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{backLabel}</span>
          </Link>

          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#EBF0EC] text-[#556B5D] text-[11px] font-semibold">
            <ShieldCheck className="w-3.5 h-3.5" />
            {badge}
          </span>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-10">
        <article className="bg-white rounded-2xl border border-[#EDE7DA] shadow-xs p-6 sm:p-10 space-y-8">
          <div className="border-b border-[#EDE7DA] pb-6 space-y-2">
            <h1 className="text-2xl sm:text-3xl font-bold font-[Outfit] text-[#26302B]">
              {title}
            </h1>
            <p className="text-sm text-[#6B7A71] leading-relaxed">{subtitle}</p>
            <p className="text-xs text-[#8B7D6B] pt-1">
              Última actualización: <span className="font-semibold text-[#26302B]">{lastUpdated}</span>
            </p>
          </div>

          <div className="space-y-6 text-sm text-[#39453E] leading-relaxed">
            {children}
          </div>
        </article>
      </main>

      <footer className="border-t border-[#EDE7DA] bg-white py-4 px-4 text-center text-xs text-[#6B7A71]">
        {footerNote}
      </footer>
    </div>
  );
}
