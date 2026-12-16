import { ArrowRight } from 'lucide-react';
import { MediaFrame } from '../components/MediaFrame';
import { PageHeader } from '../components/PageHeader';
import { useCms } from '../lib/cmsContext';
import { Link } from '../lib/router';

const LABEL_PILLARS = [
  {
    index: '01',
    title: 'Artist Development',
    body: 'Working directly with artists from early demos through final masters and release planning.',
  },
  {
    index: '02',
    title: 'Distribution',
    body: 'Releasing singles, EPs, and albums across major global streaming platforms.',
  },
  {
    index: '03',
    title: 'Visual Direction',
    body: 'Coordinating artwork, photography, and cover design alongside each release.',
  },
  {
    index: '04',
    title: 'Live Events',
    body: 'Producing concerts, listening sessions, and independent live showcases.',
  },
];

export function AboutPage() {
  const { cms } = useCms();
  const ac = cms.aboutContent;
  const pillars = ac?.pillars && ac.pillars.length > 0 ? ac.pillars : LABEL_PILLARS;

  return (
    <>
      <PageHeader
        kicker="About"
        title={ac?.headline?.trim() || 'CHENAB Media'}
        description={
          ac?.description?.trim() ||
          'Independent record label and music company based in the Chenab Valley, Jammu & Kashmir, India.'
        }
        meta="Chenab Valley · Jammu & Kashmir · chenabmedia.in"
      />

      <section className="mx-auto max-w-[1360px] px-6 py-14 lg:px-10 lg:py-20">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-12 lg:items-start">
          <div className="lg:col-span-6">
            <MediaFrame
              src={cms.aboutVisual.imageUrl}
              alt={cms.aboutVisual.alt || 'CHENAB Valley visual'}
              aspectClass="aspect-[16/10]"
              plateLabel="Chenab Valley"
              plateSublabel="Jammu & Kashmir"
            />
            {cms.aboutVisual.caption ? (
              <p className="mt-3 font-mono text-[11px] text-[#777777]">
                {cms.aboutVisual.caption}
              </p>
            ) : null}
          </div>

          <div className="lg:col-span-6 lg:pl-8">
            <div className="space-y-5 text-base leading-relaxed text-[#CCCCCC]">
              <p>
                {ac?.leadParagraph?.trim() ||
                  'CHENAB Media is an independent music company developing artists, releasing music, and producing live events in Jammu & Kashmir.'}
              </p>
              <p className="text-[#999999]">
                {ac?.bodyParagraph?.trim() ||
                  'We focus on clear release management, artist-owned creative direction, and direct collaboration across sound and live performance.'}
              </p>
            </div>
          </div>
        </div>

        {/* Core Focus */}
        <div className="mt-20 border-t border-[#222222] pt-14">
          <p className="font-mono text-xs tracking-[0.18em] text-[#888888] uppercase">Core Focus</p>
          <div className="mt-8 grid grid-cols-1 gap-10 md:grid-cols-2 lg:grid-cols-4">
            {pillars.map((pillar) => (
              <div key={pillar.index} className="border-t border-[#262626] pt-6">
                <p className="font-mono text-xs tabular-nums text-[#777777]">{pillar.index}</p>
                <h2 className="mt-3 font-display text-lg font-medium text-[#F5F5F5]">
                  {pillar.title}
                </h2>
                <p className="mt-3 text-sm leading-relaxed text-[#999999]">{pillar.body}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Next Actions */}
        <div className="mt-20 border-t border-[#222222] pt-12 flex flex-wrap items-center justify-between gap-6">
          <div>
            <h2 className="font-display text-2xl font-medium text-[#F5F5F5]">
              Work with CHENAB Media
            </h2>
            <p className="mt-2 text-sm text-[#999999]">
              Send an unreleased demo or reach out for bookings and general enquiries.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <Link
              href="/submit-demo"
              className="inline-flex min-h-[46px] items-center gap-2 bg-[#F5F5F5] px-6 py-3 text-xs font-semibold tracking-[0.15em] text-[#0A0A0A] uppercase whitespace-nowrap shrink-0 transition-opacity hover:opacity-90"
            >
              <span>Submit Demo</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
            <Link
              href="/contact"
              className="inline-flex min-h-[46px] items-center border border-[#2E2E2E] px-6 py-3 text-xs font-medium tracking-[0.15em] text-[#F5F5F5] uppercase whitespace-nowrap shrink-0 transition-colors hover:border-[#F5F5F5]"
            >
              Contact
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
