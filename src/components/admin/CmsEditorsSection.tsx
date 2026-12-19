import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { SITE_CONFIG } from '../../data/siteConfig';
import { saveSiteContentRecord } from '../../lib/adminApi';
import type { ClientAdminActor } from '../../lib/firestoreClient';
import type {
  CmsAboutContent,
  CmsAboutPillar,
  CmsHomepageContent,
  CmsPromoGraphic,
  CmsSiteSettings,
  CmsState,
  MediaItem,
} from '../../types/media';
import { CmsImageField } from './CmsImageField';

export type WebsiteCmsTab = 'homepage' | 'about' | 'promos' | 'settings';

interface CmsEditorsSectionProps {
  getToken: () => Promise<string | null>;
  actor: ClientAdminActor;
  cms: CmsState;
  mediaItems: MediaItem[];
  onDraftSaved: (nextCms: CmsState) => void;
  onSiteContentSaved?: (
    nextCms: CmsState,
    meta: { publishStatus: 'draft' | 'published'; message: string }
  ) => Promise<void> | void;
  onLibraryChanged: (nextItems: MediaItem[], refreshAll?: boolean) => void;
}

const DEFAULT_ABOUT_PILLARS: CmsAboutPillar[] = [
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

export function CmsEditorsSection({
  getToken,
  actor,
  cms,
  mediaItems,
  onDraftSaved,
  onSiteContentSaved,
  onLibraryChanged,
}: CmsEditorsSectionProps) {
  const canManageLifecycle = actor.role === 'super_admin' || actor.role === 'admin';
  const [subTab, setSubTab] = useState<WebsiteCmsTab>('homepage');
  const [savingDraft, setSavingDraft] = useState(false);
  const [sectionError, setSectionError] = useState<string | null>(null);
  const [sectionNotice, setSectionNotice] = useState<string | null>(null);

  // Local form states synced when draftCms reloads
  const [heroAlt, setHeroAlt] = useState(cms.homepageHero.alt ?? '');
  const [homepageContent, setHomepageContent] = useState<CmsHomepageContent>(() => ({
    kicker: cms.homepageContent?.kicker ?? '',
    headline: cms.homepageContent?.headline ?? '',
    subtitle: cms.homepageContent?.subtitle ?? '',
    primaryCtaLabel: cms.homepageContent?.primaryCtaLabel ?? '',
    secondaryCtaLabel: cms.homepageContent?.secondaryCtaLabel ?? '',
    aboutHeading: cms.homepageContent?.aboutHeading ?? '',
    aboutLead: cms.homepageContent?.aboutLead ?? '',
    aboutBody: cms.homepageContent?.aboutBody ?? '',
    demoHeading: cms.homepageContent?.demoHeading ?? '',
    demoBody: cms.homepageContent?.demoBody ?? '',
  }));

  const [aboutAlt, setAboutAlt] = useState(cms.aboutVisual.alt ?? '');
  const [aboutCaption, setAboutCaption] = useState(cms.aboutVisual.caption ?? '');
  const [aboutContent, setAboutContent] = useState<CmsAboutContent>(() => ({
    headline: cms.aboutContent?.headline ?? '',
    description: cms.aboutContent?.description ?? '',
    leadParagraph: cms.aboutContent?.leadParagraph ?? '',
    bodyParagraph: cms.aboutContent?.bodyParagraph ?? '',
    pillars:
      cms.aboutContent?.pillars && cms.aboutContent.pillars.length > 0
        ? cms.aboutContent.pillars.map((p) => ({ ...p }))
        : DEFAULT_ABOUT_PILLARS.map((p) => ({ ...p })),
  }));

  const [siteSettings, setSiteSettings] = useState<CmsSiteSettings>(() => ({
    brandName: cms.siteSettings?.brandName ?? '',
    tagline: cms.siteSettings?.tagline ?? '',
    location: cms.siteSettings?.location ?? '',
    contactEmail: cms.siteSettings?.contactEmail ?? '',
    instagramUrl: cms.siteSettings?.instagramUrl ?? '',
    youtubeUrl: cms.siteSettings?.youtubeUrl ?? '',
    spotifyUrl: cms.siteSettings?.spotifyUrl ?? '',
  }));

  const [newPromoTitle, setNewPromoTitle] = useState('');
  const [newPromoSubtitle, setNewPromoSubtitle] = useState('');
  const [newPromoLink, setNewPromoLink] = useState('/events');

  useEffect(() => {
    setHeroAlt(cms.homepageHero.alt ?? '');
    setHomepageContent({
      kicker: cms.homepageContent?.kicker ?? '',
      headline: cms.homepageContent?.headline ?? '',
      subtitle: cms.homepageContent?.subtitle ?? '',
      primaryCtaLabel: cms.homepageContent?.primaryCtaLabel ?? '',
      secondaryCtaLabel: cms.homepageContent?.secondaryCtaLabel ?? '',
      aboutHeading: cms.homepageContent?.aboutHeading ?? '',
      aboutLead: cms.homepageContent?.aboutLead ?? '',
      aboutBody: cms.homepageContent?.aboutBody ?? '',
      demoHeading: cms.homepageContent?.demoHeading ?? '',
      demoBody: cms.homepageContent?.demoBody ?? '',
    });
    setAboutAlt(cms.aboutVisual.alt ?? '');
    setAboutCaption(cms.aboutVisual.caption ?? '');
    setAboutContent({
      headline: cms.aboutContent?.headline ?? '',
      description: cms.aboutContent?.description ?? '',
      leadParagraph: cms.aboutContent?.leadParagraph ?? '',
      bodyParagraph: cms.aboutContent?.bodyParagraph ?? '',
      pillars:
        cms.aboutContent?.pillars && cms.aboutContent.pillars.length > 0
          ? cms.aboutContent.pillars.map((p) => ({ ...p }))
          : DEFAULT_ABOUT_PILLARS.map((p) => ({ ...p })),
    });
    setSiteSettings({
      brandName: cms.siteSettings?.brandName ?? '',
      tagline: cms.siteSettings?.tagline ?? '',
      location: cms.siteSettings?.location ?? '',
      contactEmail: cms.siteSettings?.contactEmail ?? '',
      instagramUrl: cms.siteSettings?.instagramUrl ?? '',
      youtubeUrl: cms.siteSettings?.youtubeUrl ?? '',
      spotifyUrl: cms.siteSettings?.spotifyUrl ?? '',
    });
  }, [cms]);

  const persistSiteContent = async (
    patch: Partial<
      Pick<
        CmsState,
        | 'homepageHero'
        | 'aboutVisual'
        | 'promotionalGraphics'
        | 'homepageContent'
        | 'aboutContent'
        | 'siteSettings'
      >
    >,
    message?: string
  ) => {
    setSavingDraft(true);
    setSectionError(null);
    setSectionNotice(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const targetMode: 'draft' | 'publish' = canManageLifecycle ? 'publish' : 'draft';
      const result = await saveSiteContentRecord(token, actor, {
        patch,
        mode: targetMode,
      });
      const stamped: CmsState = {
        ...cms,
        ...patch,
        updatedBy: actor.email,
        updatedAt: new Date().toISOString(),
      };
      if (onSiteContentSaved) {
        await onSiteContentSaved(stamped, {
          publishStatus: result.publishStatus,
          message:
            message ??
            (result.publishStatus === 'published'
              ? 'Saved website content changes live.'
              : 'Saved website content updates for review.'),
        });
      } else {
        onDraftSaved(stamped);
      }
      if (message) setSectionNotice(message);
    } catch (error) {
      setSectionError(error instanceof Error ? error.message : 'Failed to save changes.');
      throw error;
    } finally {
      setSavingDraft(false);
    }
  };

  const handleSaveHomepageForm = async (e: React.FormEvent) => {
    e.preventDefault();
    await persistSiteContent(
      {
        homepageHero: {
          ...cms.homepageHero,
          alt: heroAlt.trim(),
        },
        homepageContent: {
          kicker: homepageContent.kicker?.trim() || '',
          headline: homepageContent.headline?.trim() || '',
          subtitle: homepageContent.subtitle?.trim() || '',
          primaryCtaLabel: homepageContent.primaryCtaLabel?.trim() || '',
          secondaryCtaLabel: homepageContent.secondaryCtaLabel?.trim() || '',
          aboutHeading: homepageContent.aboutHeading?.trim() || '',
          aboutLead: homepageContent.aboutLead?.trim() || '',
          aboutBody: homepageContent.aboutBody?.trim() || '',
          demoHeading: homepageContent.demoHeading?.trim() || '',
          demoBody: homepageContent.demoBody?.trim() || '',
        },
      },
      canManageLifecycle
        ? 'Saved Homepage changes live.'
        : 'Saved Homepage updates for review.'
    );
  };

  const handleSaveAboutForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedPillars = (aboutContent.pillars ?? [])
      .map((p, idx) => ({
        index: p.index.trim() || String(idx + 1).padStart(2, '0'),
        title: p.title.trim(),
        body: p.body.trim(),
      }))
      .filter((p) => p.title && p.body);

    await persistSiteContent(
      {
        aboutVisual: {
          ...cms.aboutVisual,
          alt: aboutAlt.trim(),
          caption: aboutCaption.trim(),
        },
        aboutContent: {
          headline: aboutContent.headline?.trim() || '',
          description: aboutContent.description?.trim() || '',
          leadParagraph: aboutContent.leadParagraph?.trim() || '',
          bodyParagraph: aboutContent.bodyParagraph?.trim() || '',
          pillars: cleanedPillars,
        },
      },
      canManageLifecycle
        ? 'Saved About page changes live.'
        : 'Saved About page updates for review.'
    );
  };

  const handleSaveSiteSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    await persistSiteContent(
      {
        siteSettings: {
          brandName: siteSettings.brandName?.trim() || '',
          tagline: siteSettings.tagline?.trim() || '',
          location: siteSettings.location?.trim() || '',
          contactEmail: siteSettings.contactEmail?.trim() || '',
          instagramUrl: siteSettings.instagramUrl?.trim() || '',
          youtubeUrl: siteSettings.youtubeUrl?.trim() || '',
          spotifyUrl: siteSettings.spotifyUrl?.trim() || '',
        },
      },
      canManageLifecycle
        ? 'Saved Site Settings live.'
        : 'Saved Site Settings updates for review.'
    );
  };

  const handleAddPromoSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPromoTitle.trim()) {
      setSectionError('Enter a promotional banner title before creating the slot.');
      return;
    }
    const newPromo: CmsPromoGraphic = {
      id: `promo-${Date.now().toString(36)}`,
      title: newPromoTitle.trim(),
      subtitle: newPromoSubtitle.trim(),
      mediaId: '',
      imageUrl: '',
      linkPath: newPromoLink.trim() || '/events',
    };
    await persistSiteContent(
      {
        promotionalGraphics: [...cms.promotionalGraphics, newPromo],
      },
      `Added promotional graphic slot "${newPromo.title}".`
    );
    setNewPromoTitle('');
    setNewPromoSubtitle('');
    setNewPromoLink('/events');
  };

  const handleRemovePromoSlot = async (promoId: string) => {
    await persistSiteContent(
      {
        promotionalGraphics: cms.promotionalGraphics.filter((p) => p.id !== promoId),
      },
      'Removed promotional graphic slot.'
    );
  };

  return (
    <div className="space-y-8">
      <div className="border-b border-[#1E1E1E] pb-6">
        <h1 className="font-display text-3xl font-medium tracking-tight text-[#F5F5F5]">
          Website Content
        </h1>
        <p className="mt-1.5 text-sm text-[#888888]">
          Update homepage copy, imagery, About page messaging, and site contact settings. Changes
          save directly without modifying catalog visibility.
        </p>
      </div>

      {/* Sub-navigation */}
      <div role="tablist" aria-label="Website CMS sections" className="flex flex-wrap gap-1.5">
        {(
          [
            { id: 'homepage', label: 'Homepage' },
            { id: 'about', label: 'About Page' },
            { id: 'promos', label: `Promotional Graphics (${cms.promotionalGraphics.length})` },
            { id: 'settings', label: 'Site Settings' },
          ] as const
        ).map((item) => {
          const active = subTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setSubTab(item.id);
                setSectionNotice(null);
                setSectionError(null);
              }}
              className={`min-h-[38px] px-4 py-2 font-mono text-[11px] tracking-[0.12em] uppercase transition-colors ${
                active
                  ? 'bg-[#F5F5F5] text-[#0A0A0A] font-semibold'
                  : 'border border-[#242424] bg-[#0D0D0D] text-[#999999] hover:text-[#F5F5F5]'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {sectionNotice ? (
        <p role="status" className="border border-[#2D2D2D] bg-[#111111] px-4 py-3 text-xs text-[#E5E5E5]">
          {sectionNotice}
        </p>
      ) : null}
      {sectionError ? (
        <p role="alert" className="border border-[#3A3A3A] bg-[#141414] px-4 py-3 text-xs text-[#F5F5F5]">
          {sectionError}
        </p>
      ) : null}

      {/* 1. HOMEPAGE TAB */}
      {subTab === 'homepage' ? (
        <div className="space-y-8">
          <CmsImageField
            label="Homepage Hero Background Photograph"
            description="Displayed full-bleed behind the main hero headline on /. Recommended 16:10 or landscape high-res."
            mediaId={cms.homepageHero.mediaId}
            imageUrl={cms.homepageHero.imageUrl}
            aspectClass="aspect-[16/10]"
            category="Homepage banners"
            associatedEntityType="homepage"
            associatedEntityId="homepage-hero"
            mediaItems={mediaItems}
            getToken={getToken}
            actor={actor}
            onLibraryChanged={onLibraryChanged}
            onAssign={async (media) => {
              await persistSiteContent(
                {
                  homepageHero: {
                    ...cms.homepageHero,
                    mediaId: media.id,
                    imageUrl: media.url,
                  },
                },
                'Updated Homepage Hero image.'
              );
            }}
            onRemove={async () => {
              await persistSiteContent(
                {
                  homepageHero: {
                    ...cms.homepageHero,
                    mediaId: '',
                    imageUrl: '',
                  },
                },
                'Removed Homepage Hero image.'
              );
            }}
          />

          <form
            onSubmit={handleSaveHomepageForm}
            className="border border-[#222222] bg-[#0D0D0D] p-6 space-y-6"
          >
            <div>
              <h2 className="font-display text-xl font-medium text-[#F5F5F5]">
                Homepage Copy &amp; Section Messaging
              </h2>
              <p className="mt-1 text-xs text-[#888888]">
                Leave any text field blank to use the standard CHENAB default copy.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="home-hero-alt"
                  className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                >
                  Hero Image Alt Text
                </label>
                <input
                  id="home-hero-alt"
                  type="text"
                  maxLength={240}
                  value={heroAlt}
                  onChange={(e) => setHeroAlt(e.target.value)}
                  placeholder="CHENAB Media"
                  className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="home-kicker"
                  className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                >
                  Hero Location Kicker
                </label>
                <input
                  id="home-kicker"
                  type="text"
                  maxLength={120}
                  value={homepageContent.kicker ?? ''}
                  onChange={(e) =>
                    setHomepageContent((prev) => ({ ...prev, kicker: e.target.value }))
                  }
                  placeholder="Chenab Valley · Jammu & Kashmir"
                  className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="home-headline"
                  className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                >
                  Hero Headline
                </label>
                <input
                  id="home-headline"
                  type="text"
                  maxLength={180}
                  value={homepageContent.headline ?? ''}
                  onChange={(e) =>
                    setHomepageContent((prev) => ({ ...prev, headline: e.target.value }))
                  }
                  placeholder="CHENAB MEDIA"
                  className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="home-subtitle"
                  className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                >
                  Hero Subtitle
                </label>
                <textarea
                  id="home-subtitle"
                  rows={2}
                  maxLength={400}
                  value={homepageContent.subtitle ?? ''}
                  onChange={(e) =>
                    setHomepageContent((prev) => ({ ...prev, subtitle: e.target.value }))
                  }
                  placeholder="Independent record label and music company working across recorded music and live events."
                  className="mt-1.5 w-full border border-[#2A2A2A] bg-[#0A0A0A] p-3 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="home-cta-primary"
                  className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                >
                  Primary CTA Label
                </label>
                <input
                  id="home-cta-primary"
                  type="text"
                  maxLength={60}
                  value={homepageContent.primaryCtaLabel ?? ''}
                  onChange={(e) =>
                    setHomepageContent((prev) => ({ ...prev, primaryCtaLabel: e.target.value }))
                  }
                  placeholder="Music Catalogue"
                  className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="home-cta-secondary"
                  className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                >
                  Secondary CTA Label
                </label>
                <input
                  id="home-cta-secondary"
                  type="text"
                  maxLength={60}
                  value={homepageContent.secondaryCtaLabel ?? ''}
                  onChange={(e) =>
                    setHomepageContent((prev) => ({ ...prev, secondaryCtaLabel: e.target.value }))
                  }
                  placeholder="Submit Demo"
                  className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                />
              </div>
            </div>

            <div className="border-t border-[#1D1D1D] pt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label
                  htmlFor="home-about-heading"
                  className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                >
                  Homepage Label Blurb Heading
                </label>
                <input
                  id="home-about-heading"
                  type="text"
                  maxLength={120}
                  value={homepageContent.aboutHeading ?? ''}
                  onChange={(e) =>
                    setHomepageContent((prev) => ({ ...prev, aboutHeading: e.target.value }))
                  }
                  placeholder="Jammu & Kashmir"
                  className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="home-about-lead"
                  className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                >
                  Homepage Label Lead Paragraph
                </label>
                <textarea
                  id="home-about-lead"
                  rows={3}
                  maxLength={600}
                  value={homepageContent.aboutLead ?? ''}
                  onChange={(e) =>
                    setHomepageContent((prev) => ({ ...prev, aboutLead: e.target.value }))
                  }
                  placeholder="CHENAB Media is an independent music company releasing music and producing live events from the Chenab Valley."
                  className="mt-1.5 w-full border border-[#2A2A2A] bg-[#0A0A0A] p-3 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="home-about-body"
                  className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                >
                  Homepage Label Secondary Paragraph
                </label>
                <textarea
                  id="home-about-body"
                  rows={3}
                  maxLength={600}
                  value={homepageContent.aboutBody ?? ''}
                  onChange={(e) =>
                    setHomepageContent((prev) => ({ ...prev, aboutBody: e.target.value }))
                  }
                  placeholder="We work directly with artists from early demos through mastering, distribution, visuals, and live performance."
                  className="mt-1.5 w-full border border-[#2A2A2A] bg-[#0A0A0A] p-3 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="home-demo-heading"
                  className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                >
                  Homepage Demo CTA Heading
                </label>
                <input
                  id="home-demo-heading"
                  type="text"
                  maxLength={120}
                  value={homepageContent.demoHeading ?? ''}
                  onChange={(e) =>
                    setHomepageContent((prev) => ({ ...prev, demoHeading: e.target.value }))
                  }
                  placeholder="Send a Demo"
                  className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="home-demo-body"
                  className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                >
                  Homepage Demo CTA Subtitle
                </label>
                <input
                  id="home-demo-body"
                  type="text"
                  maxLength={400}
                  value={homepageContent.demoBody ?? ''}
                  onChange={(e) =>
                    setHomepageContent((prev) => ({ ...prev, demoBody: e.target.value }))
                  }
                  placeholder="Share unreleased tracks via private streaming links for A&R review."
                  className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex justify-end border-t border-[#1D1D1D] pt-4">
              <button
                type="submit"
                disabled={savingDraft}
                className="min-h-[42px] rounded-lg bg-[#F5F5F5] px-6 py-2.5 text-xs font-semibold tracking-[0.12em] text-[#0A0A0A] uppercase hover:opacity-90 disabled:opacity-50"
              >
                {savingDraft ? 'Saving Changes...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* 2. ABOUT PAGE TAB */}
      {subTab === 'about' ? (
        <div className="space-y-8">
          <CmsImageField
            label="About CHENAB Editorial Photograph"
            description="Displayed alongside the About section copy on /about."
            mediaId={cms.aboutVisual.mediaId}
            imageUrl={cms.aboutVisual.imageUrl}
            aspectClass="aspect-[16/10]"
            category="Homepage banners"
            associatedEntityType="about"
            associatedEntityId="about-visual"
            mediaItems={mediaItems}
            getToken={getToken}
            actor={actor}
            onLibraryChanged={onLibraryChanged}
            onAssign={async (media) => {
              await persistSiteContent(
                {
                  aboutVisual: {
                    ...cms.aboutVisual,
                    mediaId: media.id,
                    imageUrl: media.url,
                  },
                },
                'Updated About page photograph.'
              );
            }}
            onRemove={async () => {
              await persistSiteContent(
                {
                  aboutVisual: {
                    ...cms.aboutVisual,
                    mediaId: '',
                    imageUrl: '',
                  },
                },
                'Removed About page photograph.'
              );
            }}
          />

          <form
            onSubmit={handleSaveAboutForm}
            className="border border-[#222222] bg-[#0D0D0D] p-6 space-y-6"
          >
            <h2 className="font-display text-xl font-medium text-[#F5F5F5]">
              About Page Copy &amp; Core Focus Pillars
            </h2>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="about-alt"
                  className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                >
                  Photograph Alt Text
                </label>
                <input
                  id="about-alt"
                  type="text"
                  maxLength={240}
                  value={aboutAlt}
                  onChange={(e) => setAboutAlt(e.target.value)}
                  placeholder="CHENAB Valley visual"
                  className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="about-caption"
                  className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                >
                  Photograph Caption
                </label>
                <input
                  id="about-caption"
                  type="text"
                  maxLength={240}
                  value={aboutCaption}
                  onChange={(e) => setAboutCaption(e.target.value)}
                  placeholder="Optional editorial caption"
                  className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="about-headline"
                  className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                >
                  Page Title
                </label>
                <input
                  id="about-headline"
                  type="text"
                  maxLength={140}
                  value={aboutContent.headline ?? ''}
                  onChange={(e) =>
                    setAboutContent((prev) => ({ ...prev, headline: e.target.value }))
                  }
                  placeholder="CHENAB Media"
                  className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="about-description"
                  className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                >
                  Header Description
                </label>
                <input
                  id="about-description"
                  type="text"
                  maxLength={400}
                  value={aboutContent.description ?? ''}
                  onChange={(e) =>
                    setAboutContent((prev) => ({ ...prev, description: e.target.value }))
                  }
                  placeholder="Independent record label and music company based in the Chenab Valley, Jammu & Kashmir, India."
                  className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="about-lead"
                  className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                >
                  Lead Paragraph
                </label>
                <textarea
                  id="about-lead"
                  rows={3}
                  maxLength={1200}
                  value={aboutContent.leadParagraph ?? ''}
                  onChange={(e) =>
                    setAboutContent((prev) => ({ ...prev, leadParagraph: e.target.value }))
                  }
                  placeholder="CHENAB Media is an independent music company..."
                  className="mt-1.5 w-full border border-[#2A2A2A] bg-[#0A0A0A] p-3 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="about-body"
                  className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                >
                  Secondary Paragraph
                </label>
                <textarea
                  id="about-body"
                  rows={3}
                  maxLength={1200}
                  value={aboutContent.bodyParagraph ?? ''}
                  onChange={(e) =>
                    setAboutContent((prev) => ({ ...prev, bodyParagraph: e.target.value }))
                  }
                  placeholder="We focus on clear release management..."
                  className="mt-1.5 w-full border border-[#2A2A2A] bg-[#0A0A0A] p-3 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                />
              </div>
            </div>

            {/* Core Focus Pillars */}
            <div className="border-t border-[#1D1D1D] pt-5 space-y-4">
              <div className="flex items-center justify-between">
                <p className="font-mono text-[11px] tracking-[0.14em] text-[#CCCCCC] uppercase">
                  Core Focus Pillars (Max 8)
                </p>
                {(aboutContent.pillars?.length ?? 0) < 8 ? (
                  <button
                    type="button"
                    onClick={() =>
                      setAboutContent((prev) => ({
                        ...prev,
                        pillars: [
                          ...(prev.pillars ?? []),
                          {
                            index: String((prev.pillars?.length ?? 0) + 1).padStart(2, '0'),
                            title: '',
                            body: '',
                          },
                        ],
                      }))
                    }
                    className="inline-flex items-center gap-1.5 border border-[#2E2E2E] px-3 py-1.5 font-mono text-[10px] uppercase text-[#F5F5F5] hover:border-[#F5F5F5]"
                  >
                    <Plus className="h-3 w-3" aria-hidden="true" />
                    <span>Add Pillar</span>
                  </button>
                ) : null}
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {(aboutContent.pillars ?? []).map((pillar, idx) => (
                  <div
                    key={`${pillar.index}-${idx}`}
                    className="border border-[#242424] bg-[#0A0A0A] p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-1">
                        <input
                          type="text"
                          value={pillar.index}
                          aria-label={`Pillar ${idx + 1} number`}
                          onChange={(e) =>
                            setAboutContent((prev) => ({
                              ...prev,
                              pillars: (prev.pillars ?? []).map((item, i) =>
                                i === idx ? { ...item, index: e.target.value } : item
                              ),
                            }))
                          }
                          className="h-8 w-14 border border-[#2A2A2A] bg-[#0F0F0F] px-2 font-mono text-xs text-[#F5F5F5]"
                        />
                        <input
                          type="text"
                          value={pillar.title}
                          placeholder="Pillar title"
                          aria-label={`Pillar ${idx + 1} title`}
                          onChange={(e) =>
                            setAboutContent((prev) => ({
                              ...prev,
                              pillars: (prev.pillars ?? []).map((item, i) =>
                                i === idx ? { ...item, title: e.target.value } : item
                              ),
                            }))
                          }
                          className="h-8 flex-1 border border-[#2A2A2A] bg-[#0F0F0F] px-2.5 text-xs text-[#F5F5F5]"
                        />
                      </div>
                      <button
                        type="button"
                        aria-label={`Remove pillar ${idx + 1}`}
                        onClick={() =>
                          setAboutContent((prev) => ({
                            ...prev,
                            pillars: (prev.pillars ?? []).filter((_, i) => i !== idx),
                          }))
                        }
                        className="inline-flex h-8 w-8 items-center justify-center border border-[#2A2A2A] text-[#888888] hover:text-[#F5F5F5]"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                    <textarea
                      rows={2}
                      value={pillar.body}
                      placeholder="Concise pillar description..."
                      aria-label={`Pillar ${idx + 1} description`}
                      onChange={(e) =>
                        setAboutContent((prev) => ({
                          ...prev,
                          pillars: (prev.pillars ?? []).map((item, i) =>
                            i === idx ? { ...item, body: e.target.value } : item
                          ),
                        }))
                      }
                      className="w-full border border-[#2A2A2A] bg-[#0F0F0F] p-2.5 text-xs text-[#F5F5F5]"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end border-t border-[#1D1D1D] pt-4">
              <button
                type="submit"
                disabled={savingDraft}
                className="min-h-[42px] rounded-lg bg-[#F5F5F5] px-6 py-2.5 text-xs font-semibold tracking-[0.12em] text-[#0A0A0A] uppercase hover:opacity-90 disabled:opacity-50"
              >
                {savingDraft ? 'Saving Changes...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* 3. PROMOTIONAL GRAPHICS TAB */}
      {subTab === 'promos' ? (
        <div className="space-y-6">
          <form
            onSubmit={handleAddPromoSlot}
            className="border border-[#242424] bg-[#0D0D0D] p-6 space-y-4"
          >
            <h2 className="font-display text-lg font-medium text-[#F5F5F5]">
              Add Promotional Graphic Slot
            </h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label
                  htmlFor="promo-new-title"
                  className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                >
                  Title *
                </label>
                <input
                  id="promo-new-title"
                  type="text"
                  required
                  value={newPromoTitle}
                  onChange={(e) => setNewPromoTitle(e.target.value)}
                  placeholder="Showcase Poster"
                  className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5]"
                />
              </div>
              <div>
                <label
                  htmlFor="promo-new-subtitle"
                  className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                >
                  Subtitle
                </label>
                <input
                  id="promo-new-subtitle"
                  type="text"
                  value={newPromoSubtitle}
                  onChange={(e) => setNewPromoSubtitle(e.target.value)}
                  placeholder="Winter Showcase · Jammu"
                  className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5]"
                />
              </div>
              <div>
                <label
                  htmlFor="promo-new-link"
                  className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
                >
                  Destination Path or URL
                </label>
                <input
                  id="promo-new-link"
                  type="text"
                  value={newPromoLink}
                  onChange={(e) => setNewPromoLink(e.target.value)}
                  placeholder="/events"
                  className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 font-mono text-xs text-[#F5F5F5]"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={savingDraft}
              className="inline-flex min-h-[40px] items-center gap-2 bg-[#F5F5F5] px-5 py-2 text-xs font-semibold tracking-[0.12em] text-[#0A0A0A] uppercase hover:opacity-90 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Create Promotional Slot</span>
            </button>
          </form>

          {cms.promotionalGraphics.length === 0 ? (
            <div className="border border-[#222222] bg-[#0D0D0D] p-10 text-center text-xs text-[#888888]">
              No promotional graphic slots configured yet.
            </div>
          ) : (
            <div className="space-y-4">
              {cms.promotionalGraphics.map((promo) => (
                <div key={promo.id} className="border border-[#222222]">
                  <div className="flex items-center justify-between border-b border-[#1D1D1D] bg-[#0B0B0B] px-5 py-3">
                    <p className="font-mono text-[11px] uppercase text-[#CCCCCC]">
                      {promo.title} · Links to {promo.linkPath}
                    </p>
                    <button
                      type="button"
                      disabled={savingDraft}
                      onClick={() => void handleRemovePromoSlot(promo.id)}
                      className="inline-flex items-center gap-1 font-mono text-[10px] uppercase text-[#888888] hover:text-[#F5F5F5]"
                    >
                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                      <span>Remove Slot</span>
                    </button>
                  </div>
                  <CmsImageField
                    label={promo.title}
                    description={promo.subtitle || 'Promotional graphic asset'}
                    mediaId={promo.mediaId}
                    imageUrl={promo.imageUrl}
                    aspectClass="aspect-[3/4]"
                    category="Promotional graphics"
                    associatedEntityType="promo"
                    associatedEntityId={promo.id}
                    mediaItems={mediaItems}
                    getToken={getToken}
                    actor={actor}
                    onLibraryChanged={onLibraryChanged}
                    onAssign={async (media) => {
                      await persistSiteContent(
                        {
                          promotionalGraphics: cms.promotionalGraphics.map((entry) =>
                            entry.id === promo.id
                              ? { ...entry, mediaId: media.id, imageUrl: media.url }
                              : entry
                          ),
                        },
                        `Updated image for "${promo.title}".`
                      );
                    }}
                    onRemove={async () => {
                      await persistSiteContent(
                        {
                          promotionalGraphics: cms.promotionalGraphics.map((entry) =>
                            entry.id === promo.id ? { ...entry, mediaId: '', imageUrl: '' } : entry
                          ),
                        },
                        `Cleared image for "${promo.title}".`
                      );
                    }}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {/* 4. SITE SETTINGS TAB */}
      {subTab === 'settings' ? (
        <form
          onSubmit={handleSaveSiteSettings}
          className="border border-[#222222] bg-[#0D0D0D] p-6 space-y-6"
        >
          <div>
            <h2 className="font-display text-xl font-medium text-[#F5F5F5]">
              General Site Settings &amp; Contact Channels
            </h2>
            <p className="mt-1 text-xs text-[#888888]">
              Controls footer brand details, location metadata, official support email, and verified
              HTTPS social channel links shown on the public website. Leave blank to keep defaults.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="settings-brand-name"
                className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
              >
                Brand Name
              </label>
              <input
                id="settings-brand-name"
                type="text"
                maxLength={80}
                value={siteSettings.brandName ?? ''}
                onChange={(e) =>
                  setSiteSettings((prev) => ({ ...prev, brandName: e.target.value }))
                }
                placeholder={SITE_CONFIG.brandName}
                className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="settings-contact-email"
                className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
              >
                Official Contact Email
              </label>
              <input
                id="settings-contact-email"
                type="text"
                maxLength={120}
                value={siteSettings.contactEmail ?? ''}
                onChange={(e) =>
                  setSiteSettings((prev) => ({ ...prev, contactEmail: e.target.value }))
                }
                placeholder={SITE_CONFIG.contactEmail}
                className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="settings-tagline"
                className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
              >
                Footer Tagline
              </label>
              <input
                id="settings-tagline"
                type="text"
                maxLength={240}
                value={siteSettings.tagline ?? ''}
                onChange={(e) =>
                  setSiteSettings((prev) => ({ ...prev, tagline: e.target.value }))
                }
                placeholder={SITE_CONFIG.tagline}
                className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="settings-location"
                className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
              >
                Label Location Line
              </label>
              <input
                id="settings-location"
                type="text"
                maxLength={160}
                value={siteSettings.location ?? ''}
                onChange={(e) =>
                  setSiteSettings((prev) => ({ ...prev, location: e.target.value }))
                }
                placeholder={SITE_CONFIG.location}
                className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="settings-instagram"
                className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
              >
                Instagram HTTPS URL
              </label>
              <input
                id="settings-instagram"
                type="url"
                value={siteSettings.instagramUrl ?? ''}
                onChange={(e) =>
                  setSiteSettings((prev) => ({ ...prev, instagramUrl: e.target.value }))
                }
                placeholder="https://instagram.com/..."
                className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 font-mono text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="settings-youtube"
                className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
              >
                YouTube HTTPS URL
              </label>
              <input
                id="settings-youtube"
                type="url"
                value={siteSettings.youtubeUrl ?? ''}
                onChange={(e) =>
                  setSiteSettings((prev) => ({ ...prev, youtubeUrl: e.target.value }))
                }
                placeholder="https://youtube.com/..."
                className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 font-mono text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="settings-spotify"
                className="block font-mono text-[10px] tracking-[0.14em] text-[#AAAAAA] uppercase"
              >
                Spotify HTTPS URL
              </label>
              <input
                id="settings-spotify"
                type="url"
                value={siteSettings.spotifyUrl ?? ''}
                onChange={(e) =>
                  setSiteSettings((prev) => ({ ...prev, spotifyUrl: e.target.value }))
                }
                placeholder="https://open.spotify.com/..."
                className="mt-1.5 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 font-mono text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
              />
            </div>
          </div>

          <div className="flex justify-end border-t border-[#1D1D1D] pt-4">
            <button
              type="submit"
              disabled={savingDraft}
              className="min-h-[42px] rounded-lg bg-[#F5F5F5] px-6 py-2.5 text-xs font-semibold tracking-[0.12em] text-[#0A0A0A] uppercase hover:opacity-90 disabled:opacity-50"
            >
              {savingDraft ? 'Saving Changes...' : 'Save Changes'}
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
