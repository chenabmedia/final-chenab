interface PageHeaderProps {
  kicker: string;
  title: string;
  description: string;
  meta?: string;
}

export function PageHeader({ kicker, title, description, meta }: PageHeaderProps) {
  return (
    <section className="border-b border-[#222222] bg-[#0A0A0A]">
      <div className="mx-auto max-w-[1360px] px-6 py-16 sm:py-20 lg:px-10 lg:py-24">
        <p className="font-mono text-xs tracking-[0.18em] text-[#999999] uppercase">{kicker}</p>
        <h1 className="mt-4 max-w-4xl font-display text-4xl font-semibold tracking-[-0.03em] text-[#F5F5F5] sm:text-5xl lg:text-[56px] lg:leading-[1.05]">
          {title}
        </h1>
        <p className="mt-6 max-w-2xl text-base leading-relaxed text-[#999999] sm:text-lg">
          {description}
        </p>
        {meta ? (
          <p className="mt-6 font-mono text-xs text-[#777777]">{meta}</p>
        ) : null}
      </div>
    </section>
  );
}
