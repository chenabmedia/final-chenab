import { ArrowLeft } from 'lucide-react';
import { Link } from '../lib/router';

export function NotFoundPage() {
  return (
    <section className="mx-auto flex min-h-[70vh] max-w-[1360px] flex-col justify-center px-6 py-24 lg:px-10">
      <p className="font-mono text-xs tracking-[0.2em] text-[#888888] uppercase">404 · Not Found</p>
      <h1 className="mt-4 font-display text-4xl font-semibold tracking-[-0.03em] text-[#F5F5F5] sm:text-5xl">
        This page does not exist.
      </h1>
      <p className="mt-4 max-w-md text-sm leading-relaxed text-[#999999]">
        The route you requested is unavailable on chenabmedia.in. Return to the homepage or browse
        the music catalogue.
      </p>
      <div className="mt-8 flex flex-wrap items-center gap-4">
        <Link
          href="/"
          className="inline-flex min-h-[44px] items-center gap-2 bg-[#F5F5F5] px-6 py-2.5 text-xs font-semibold tracking-[0.15em] text-[#0A0A0A] uppercase whitespace-nowrap shrink-0 transition-opacity hover:opacity-90"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back Home</span>
        </Link>
        <Link
          href="/music"
          className="inline-flex min-h-[44px] items-center border border-[#2E2E2E] px-6 py-2.5 text-xs font-medium tracking-[0.15em] text-[#F5F5F5] uppercase whitespace-nowrap shrink-0 transition-colors hover:border-[#F5F5F5]"
        >
          Explore Music
        </Link>
      </div>
    </section>
  );
}
