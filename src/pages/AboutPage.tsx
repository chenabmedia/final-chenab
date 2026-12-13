import { ArrowRight } from 'lucide-react';
import { MediaFrame } from '../components/MediaFrame';
import { PageHeader } from '../components/PageHeader';
import { MEDIA_ASSETS } from '../data/sampleCatalog';
import { Link } from '../lib/router';

const LABEL_PILLARS = [
  {
    index: '01',
    title: 'Artist Development',
    body: 'Working directly with independent artists from early demos through final masters, sonic direction, and long-term creative identity.',
  },
  {
    index: '02',
    title: 'Global Distribution',
    body: 'Releasing music from the Chenab Valley to listeners worldwide without diluting regional perspective or independent ownership.',
  },
  {
    index: '03',
    title: 'Visual & Editorial Craft',
    body: 'Treating artwork, film, photography, and presentation with the same discipline as the music itself.',
  },
  {
    index: '04',
    title: 'Underground Live Culture',
    body: 'Curating intimate hip-hop showcases, listening sessions, and artist-led live gatherings rooted in real community.',
  },
];

export function AboutPage() {
  return (
    <>
      <PageHeader
        kicker="About CHENAB"
        title="BUILT INDEPENDENTLY. DISTRIBUTED GLOBALLY."
        description="CHENAB Media is an independent music company and record label based in the Chenab Valley, Jammu & Kashmir, India."
        meta="Independent Music Company · Chenab Valley, Jammu & Kashmir · chenabmedia.in"
      />

      <section className="mx-auto max-w-[1360px] px-6 py-16 lg:px-10 lg:py-24">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-12 lg:items-start">
          <div className="lg:col-span-6">
            <MediaFrame
              src={MEDIA_ASSETS.heroEditorial}
              alt="Monochrome editorial view of the Chenab Valley mountains and river"
              aspectClass="aspect-[16/10]"
            />
            <p className="mt-3 font-mono text-[11px] text-[#777777]">
              Chenab Valley · Geographic origin of CHENAB Media
            </p>
          </div>

          <div className="lg:col-span-6 lg:pl-8">
            <h2 className="font-display text-2xl font-medium text-[#F5F5F5] sm:text-3xl">
              Less noise. Strong identity. Music first.
            </h2>
            <div className="mt-6 space-y-5 text-base leading-relaxed text-[#CCCCCC]">
              <p>
                CHENAB is an independent music company focused on developing artists, releasing
                music and building creative opportunities beyond geographical boundaries.
              </p>
              <p className="text-[#999999]">
                Geography should never determine the ceiling of an artist&apos;s work. Operating
                from the Chenab Valley in Jammu &amp; Kashmir, we are building an enduring home for
                underground hip-hop, contemporary independent sound, and disciplined visual
                storytelling.
              </p>
              <p className="text-[#999999]">
                Rather than chasing algorithms or short-lived trends, CHENAB focuses on catalogue
                longevity—pairing clean release operations, transparent artist infrastructure, and
                curated live events.
              </p>
            </div>
          </div>
        </div>

        {/* Four Pillars */}
        <div className="mt-24 border-t border-[#222222] pt-16">
          <p className="font-mono text-xs tracking-[0.18em] text-[#999999] uppercase">
            Core Focus
          </p>
          <div className="mt-10 grid grid-cols-1 gap-10 md:grid-cols-2 lg:grid-cols-4">
            {LABEL_PILLARS.map((pillar) => (
              <div key={pillar.index} className="border-t border-[#262626] pt-6">
                <p className="font-mono text-xs tabular-nums text-[#777777]">{pillar.index}</p>
                <h3 className="mt-3 font-display text-lg font-medium text-[#F5F5F5]">
                  {pillar.title}
                </h3>
                <p className="mt-3 text-sm leading-relaxed text-[#999999]">{pillar.body}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Next Actions */}
        <div className="mt-24 border-t border-[#222222] pt-14 flex flex-wrap items-center justify-between gap-6">
          <div>
            <h2 className="font-display text-2xl font-medium text-[#F5F5F5]">
              Connect with CHENAB Media
            </h2>
            <p className="mt-2 text-sm text-[#999999]">
              Explore the sample catalogue, send an unreleased demo, or reach out directly.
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
