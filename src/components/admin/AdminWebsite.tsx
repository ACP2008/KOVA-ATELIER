import React, { useEffect, useState } from 'react';
import { CheckCircle2, Info, Save, Truck, Upload } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { saveSiteSettingsToFirestore } from '../../lib/firestoreService';
import { uploadImageToStorage } from '../../lib/firebase';
import { STUDIO_MEDIA_LIBRARY } from '../../data/seedCatalog';
import { INDIA_SHIPPING_PROVIDERS } from '../../lib/indiaLocale';
import { PinServiceabilityMode, SiteSettings } from '../../types';
import { ResilientImage } from '../ui/ResilientImage';

interface IntegrationReadiness {
  shippingProviderConfigured: boolean;
  shippingProviderName: string | null;
}

export function AdminWebsite() {
  const { siteSettings, addToast } = useStore();
  const [form, setForm] = useState<SiteSettings>(siteSettings);
  const [saving, setSaving] = useState(false);
  const [uploadingField, setUploadingField] = useState<'heroImage' | 'editorialImage' | null>(null);
  const [readiness, setReadiness] = useState<IntegrationReadiness | null>(null);

  useEffect(() => {
    setForm(siteSettings);
  }, [siteSettings]);

  useEffect(() => {
    let active = true;
    fetch('/api/shipping/config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setReadiness({
          shippingProviderConfigured: Boolean(data.shippingProviderConfigured),
          shippingProviderName: data.shippingProviderName || null,
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleUploadBanner = async (
    e: React.ChangeEvent<HTMLInputElement>,
    field: 'heroImage' | 'editorialImage'
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingField(field);
    try {
      const url = await uploadImageToStorage(file, 'banners');
      setForm((prev) => ({ ...prev, [field]: url }));
      addToast('success', 'Banner Uploaded', 'Image permanently saved to Firebase Cloud Storage.');
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Unable to upload banner to Firebase Cloud Storage.';
      addToast('error', 'Cloud Storage Upload Failed', msg);
    } finally {
      setUploadingField(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await saveSiteSettingsToFirestore({
        ...form,
        country: 'India',
        currency: 'INR',
      });
      addToast(
        'success',
        'Storefront Updated',
        'Homepage banners, Indian contact details, and India shipping settings are live.'
      );
    } catch {
      addToast('error', 'Save Failed', 'Ensure all fields meet validation constraints.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-8 max-w-4xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-zinc-950 dark:text-white tracking-tight">
            Website &amp; India Store Management
          </h1>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            Configure brand identity, homepage banners, Indian contact channels, and India shipping &amp; PIN code rules in real time.
          </p>
        </div>
        <button
          type="submit"
          disabled={saving}
          className="self-start sm:self-auto inline-flex items-center gap-2 px-5 py-2.5 bg-zinc-950 dark:bg-white text-white dark:text-zinc-950 text-xs font-medium rounded-lg hover:opacity-90 disabled:opacity-50 cursor-pointer whitespace-nowrap"
        >
          <Save className="w-4 h-4" />
          <span>{saving ? 'Publishing...' : 'Save Changes'}</span>
        </button>
      </div>

      {/* Brand Identity & Announcement */}
      <section className="glass-panel border border-zinc-200/80 dark:border-zinc-800/80 rounded-2xl p-4 sm:p-6 space-y-5 text-xs">
        <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">
          Brand Identity &amp; Promo Bar
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
              Store Name
            </label>
            <input
              type="text"
              required
              maxLength={80}
              value={form.storeName}
              onChange={(e) => setForm({ ...form, storeName: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-transparent text-sm"
            />
          </div>
          <div>
            <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
              Logo Wordmark
            </label>
            <input
              type="text"
              required
              maxLength={40}
              value={form.logoText}
              onChange={(e) => setForm({ ...form, logoText: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-transparent text-sm"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
              Brand Tagline
            </label>
            <input
              type="text"
              maxLength={160}
              value={form.tagline}
              onChange={(e) => setForm({ ...form, tagline: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-transparent text-sm"
            />
          </div>
          <div className="sm:col-span-2">
            <div className="flex items-center justify-between mb-1.5">
              <label className="font-medium text-zinc-700 dark:text-zinc-300">
                Top Announcement Banner
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.promoBannerActive}
                  onChange={(e) => setForm({ ...form, promoBannerActive: e.target.checked })}
                />
                <span>Visible</span>
              </label>
            </div>
            <input
              type="text"
              maxLength={180}
              value={form.promoBannerText}
              onChange={(e) => setForm({ ...form, promoBannerText: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-transparent text-sm"
            />
          </div>
        </div>
      </section>

      {/* Homepage Hero Banner */}
      <section className="glass-panel border border-zinc-200/80 dark:border-zinc-800/80 rounded-2xl p-4 sm:p-6 space-y-5 text-xs">
        <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">
          Homepage Hero Campaign
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
              Hero Headline
            </label>
            <input
              type="text"
              required
              maxLength={120}
              value={form.heroTitle}
              onChange={(e) => setForm({ ...form, heroTitle: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-transparent text-sm"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
              Hero Subtitle
            </label>
            <textarea
              rows={2}
              maxLength={300}
              value={form.heroSubtitle}
              onChange={(e) => setForm({ ...form, heroSubtitle: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-transparent text-sm"
            />
          </div>
          <div>
            <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
              Primary CTA Label
            </label>
            <input
              type="text"
              required
              maxLength={40}
              value={form.heroCtaText}
              onChange={(e) => setForm({ ...form, heroCtaText: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-transparent text-sm"
            />
          </div>
          <div>
            <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
              Hero Banner URL
            </label>
            <input
              type="text"
              required
              maxLength={1500}
              value={form.heroImage}
              onChange={(e) => setForm({ ...form, heroImage: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-transparent text-sm"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <div className="w-40 aspect-video rounded-lg overflow-hidden border border-zinc-200 dark:border-zinc-700">
            <ResilientImage
              src={form.heroImage}
              alt="Hero preview"
              className="w-full h-full object-cover"
            />
          </div>
          <div className="space-y-2">
            <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>{uploadingField === 'heroImage' ? 'Uploading...' : 'Upload Hero Banner'}</span>
              <input
                type="file"
                accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                onChange={(e) => handleUploadBanner(e, 'heroImage')}
                className="hidden"
              />
            </label>
            <div className="flex flex-wrap gap-3">
              {STUDIO_MEDIA_LIBRARY.slice(0, 2).map((m) => (
                <button
                  type="button"
                  key={m.url}
                  onClick={() => setForm({ ...form, heroImage: m.url })}
                  className="text-[11px] underline text-zinc-500 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
                >
                  Use {m.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Indian Contact Information & Social Links */}
      <section className="glass-panel border border-zinc-200/80 dark:border-zinc-800/80 rounded-2xl p-4 sm:p-6 space-y-5 text-xs">
        <div>
          <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">
            Indian Contact Information &amp; Social Links
          </h2>
          <p className="text-[11px] text-zinc-500 mt-0.5">
            Leave phone, WhatsApp, or address blank if you prefer not to publish them publicly yet.
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
              Business Email *
            </label>
            <input
              type="email"
              required
              maxLength={120}
              value={form.contactEmail}
              onChange={(e) => setForm({ ...form, contactEmail: e.target.value })}
              placeholder="concierge@kova-atelier.in"
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-transparent text-sm"
            />
          </div>
          <div>
            <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
              Indian Support Mobile (+91)
            </label>
            <input
              type="text"
              maxLength={30}
              value={form.contactPhone}
              onChange={(e) => setForm({ ...form, contactPhone: e.target.value })}
              placeholder="+91 98765 43210"
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-transparent font-mono text-sm placeholder:font-sans"
            />
          </div>
          <div>
            <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
              Indian WhatsApp Concierge (+91)
            </label>
            <input
              type="text"
              maxLength={30}
              value={form.whatsappNumber}
              onChange={(e) => setForm({ ...form, whatsappNumber: e.target.value })}
              placeholder="919876543210"
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-transparent font-mono text-sm placeholder:font-sans"
            />
          </div>
          <div>
            <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
              Instagram URL
            </label>
            <input
              type="url"
              maxLength={200}
              value={form.instagramUrl}
              onChange={(e) => setForm({ ...form, instagramUrl: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-transparent text-sm"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
              Indian Business Address (Optional)
            </label>
            <textarea
              rows={2}
              maxLength={240}
              value={form.businessAddress || ''}
              onChange={(e) => setForm({ ...form, businessAddress: e.target.value })}
              placeholder="Studio / Warehouse address, City, State, PIN Code, India"
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-transparent text-sm"
            />
          </div>
          <div>
            <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
              Pinterest URL
            </label>
            <input
              type="url"
              maxLength={200}
              value={form.pinterestUrl}
              onChange={(e) => setForm({ ...form, pinterestUrl: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-transparent text-sm"
            />
          </div>
          <div>
            <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
              X / Twitter URL
            </label>
            <input
              type="url"
              maxLength={200}
              value={form.twitterUrl}
              onChange={(e) => setForm({ ...form, twitterUrl: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-transparent text-sm"
            />
          </div>
        </div>
      </section>

      {/* India Shipping, Delivery & Inventory Rules */}
      <section className="glass-panel border border-zinc-200/80 dark:border-zinc-800/80 rounded-2xl p-4 sm:p-6 space-y-5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Truck className="w-4 h-4 text-zinc-600 dark:text-zinc-400" />
            <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">
              India Shipping, Delivery &amp; PIN Serviceability
            </h2>
          </div>
          <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-zinc-800 dark:text-zinc-200">
            <input
              type="checkbox"
              checked={form.deliveryAvailable !== false}
              onChange={(e) => setForm({ ...form, deliveryAvailable: e.target.checked })}
            />
            <span>Delivery Available Across India</span>
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
              Free Shipping Threshold (INR ₹)
            </label>
            <input
              type="number"
              min={0}
              max={100000}
              value={form.freeShippingThreshold}
              onChange={(e) => setForm({ ...form, freeShippingThreshold: Number(e.target.value) })}
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-transparent font-mono text-sm"
            />
          </div>
          <div>
            <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
              Standard Shipping Charge (INR ₹)
            </label>
            <input
              type="number"
              min={0}
              max={10000}
              value={form.standardShippingCost}
              onChange={(e) => setForm({ ...form, standardShippingCost: Number(e.target.value) })}
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-transparent font-mono text-sm"
            />
          </div>
          <div>
            <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
              Estimated Delivery Timeframe
            </label>
            <input
              type="text"
              maxLength={60}
              value={form.estimatedDeliveryDays || ''}
              onChange={(e) => setForm({ ...form, estimatedDeliveryDays: e.target.value })}
              placeholder="3–5 business days"
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-transparent text-sm"
            />
          </div>
          <div>
            <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
              Primary Indian Shipping Provider
            </label>
            <select
              value={form.shippingProvider || 'Shiprocket'}
              onChange={(e) => setForm({ ...form, shippingProvider: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-sm"
            >
              {INDIA_SHIPPING_PROVIDERS.map((provider) => (
                <option key={provider} value={provider}>
                  {provider}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
              Warehouse Pickup PIN Code (6 Digits)
            </label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={form.pickupPinCode || ''}
              onChange={(e) =>
                setForm({ ...form, pickupPinCode: e.target.value.replace(/\D/g, '').slice(0, 6) })
              }
              placeholder="400001"
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-transparent font-mono text-sm placeholder:font-sans"
            />
          </div>
          <div>
            <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
              PIN Code Serviceability Policy
            </label>
            <select
              value={form.serviceabilityMode || 'all_india'}
              onChange={(e) =>
                setForm({ ...form, serviceabilityMode: e.target.value as PinServiceabilityMode })
              }
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-sm"
            >
              <option value="all_india">All Valid Indian PIN Codes (Pan-India)</option>
              <option value="pin_list">Specific Approved PIN Codes / Prefixes</option>
              <option value="provider_api">Require Live Shiprocket API Verification</option>
            </select>
          </div>

          {form.serviceabilityMode === 'pin_list' && (
            <div className="sm:col-span-2">
              <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                Serviceable Indian PIN Codes or 3-Digit Prefixes (comma-separated)
              </label>
              <textarea
                rows={3}
                maxLength={2000}
                value={form.serviceablePinCodes || ''}
                onChange={(e) => setForm({ ...form, serviceablePinCodes: e.target.value })}
                placeholder="400001, 400050, 110, 560, 500, 600"
                className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-transparent font-mono text-xs"
              />
              <p className="text-[11px] text-zinc-500 mt-1">
                Enter exact 6-digit PINs (e.g. 400001) or 3-digit regional prefixes (e.g. 400 for Mumbai, 110 for Delhi).
              </p>
            </div>
          )}

          <div>
            <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
              Low-Stock Badge Threshold (units)
            </label>
            <input
              type="number"
              min={1}
              max={100}
              value={form.lowStockThreshold ?? 5}
              onChange={(e) =>
                setForm({
                  ...form,
                  lowStockThreshold: Math.max(
                    1,
                    Math.min(100, Math.round(Number(e.target.value) || 1))
                  ),
                })
              }
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-transparent font-mono text-sm"
            />
            <p className="text-[11px] text-zinc-500 mt-1">
              Automatically shows the LOW STOCK badge on products at or below this quantity.
            </p>
          </div>
        </div>

        {/* Payment Mode & Shipping Provider Status */}
        {readiness && (
          <div className="pt-4 border-t border-zinc-200/70 dark:border-zinc-800 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-800/40 border border-zinc-200/70 dark:border-zinc-800 flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-medium text-zinc-900 dark:text-white">
                  Cash on Delivery (COD) Only
                </p>
                <p className="text-[11px] text-zinc-500 mt-0.5">
                  All storefront orders are placed as COD with payment status Pending until marked Paid upon delivery.
                </p>
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-800/40 border border-zinc-200/70 dark:border-zinc-800 flex items-start gap-2.5">
              {readiness.shippingProviderConfigured ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <Info className="w-4 h-4 text-zinc-500 shrink-0 mt-0.5" />
              )}
              <div>
                <p className="font-medium text-zinc-900 dark:text-white">
                  Shiprocket Live PIN Lookup
                </p>
                <p className="text-[11px] text-zinc-500 mt-0.5">
                  {readiness.shippingProviderConfigured
                    ? 'Connected — live courier COD serviceability & ETA active.'
                    : 'Using store PIN code policy — optionally set SHIPROCKET_* server env vars for live courier API.'}
                </p>
              </div>
            </div>
          </div>
        )}
      </section>
    </form>
  );
}
