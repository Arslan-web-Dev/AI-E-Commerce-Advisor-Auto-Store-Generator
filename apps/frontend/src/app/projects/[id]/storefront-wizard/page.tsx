import ThemeConfigurator from '@/components/theme-configurator/ThemeConfigurator';
import PageHero from '@/components/ui/PageHero';
import { APP_IMAGES } from '@/lib/visual-assets';
import ThemeSelector from '@/components/ui-theme/ThemeSelector';

export default async function StorefrontWizardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  return (
    <main className="min-h-screen p-5 md:p-10" style={{ background: 'var(--surface)' }}>
      <div className="mx-auto max-w-7xl space-y-6">
        <div className="flex justify-end">
          <ThemeSelector />
        </div>
        <PageHero eyebrow="Storefront setup" title="Storefront Theme Wizard" description="Choose a look and feel that matches your brand, then configure your store for a confident launch." imageSrc={APP_IMAGES.store.src} imageAlt={APP_IMAGES.store.alt} />
        <ThemeConfigurator projectId={id} />
      </div>
    </main>
  );
}
