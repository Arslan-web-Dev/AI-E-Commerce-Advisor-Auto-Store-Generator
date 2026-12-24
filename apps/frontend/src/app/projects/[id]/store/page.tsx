'use client';
import { apiFetch } from '@/lib/api/client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import PageHero from '@/components/ui/PageHero';
import { APP_IMAGES } from '@/lib/visual-assets';
import { useParams, useRouter } from 'next/navigation';
import { Product, Order, OrderStatus, Customer, InventoryLog, StorePaymentSettings, StoreOverviewKPIs } from '@/types/store-management';
import { getOrderStatusMeta, ALLOWED_STATUS_TRANSITIONS } from '@/lib/store-management/orders';
import { getStorePaymentProviders } from '@/lib/store-management/payments';
import AnalyticsPanel from '@/components/store-management/AnalyticsPanel';
import ThemeSelector from '@/components/ui-theme/ThemeSelector';

type ActiveTab = 'overview' | 'analytics' | 'products' | 'inventory' | 'orders' | 'customers' | 'payments';

interface StoreRecord {
  id: string;
  name: string;
  slug: string;
  status: string;
  is_published?: boolean;
  currency?: string;
}

export default function StoreManagementPage() {
  const params = useParams();
  const router = useRouter();
  const projectId = params?.id as string;

  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Store & Data States
  const [store, setStore] = useState<StoreRecord | null>(null);
  const [kpis, setKpis] = useState<StoreOverviewKPIs | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [inventoryLogs, setInventoryLogs] = useState<InventoryLog[]>([]);
  const [paymentSettings, setPaymentSettings] = useState<StorePaymentSettings | null>(null);

  // Filters & Search
  const [productSearch, setProductSearch] = useState('');
  const [orderStatusFilter, setOrderStatusFilter] = useState<string>('all');
  const [orderSearch, setOrderSearch] = useState('');
  const [inventoryLowOnly, setInventoryLowOnly] = useState(false);
  const [customerSearch, setCustomerSearch] = useState('');

  // Modals & Drawers
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [stockModalOpen, setStockModalOpen] = useState(false);
  const [adjustingProduct, setAdjustingProduct] = useState<Product | null>(null);
  const [orderDetailModalOpen, setOrderDetailModalOpen] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [invoiceModalOpen, setInvoiceModalOpen] = useState(false);
  const [invoiceHtml, setInvoiceHtml] = useState<string>('');

  // Form States
  const [productForm, setProductForm] = useState({
    name: '',
    slug: '',
    sku: '',
    description: '',
    price_pkr: 0,
    compare_at_price_pkr: '',
    stock: 10,
    low_stock_threshold: 5,
    category: 'Fashion',
    images: '',
    is_active: true,
  });
  const [adjustStockForm, setAdjustStockForm] = useState({
    new_stock: 0,
    reason: 'manual_adjustment',
  });
  const [transitionNotes, setTransitionNotes] = useState('');
  const [aiTone, setAiTone] = useState('professional');
  const [aiLanguage, setAiLanguage] = useState('en');
  const [aiKeywords, setAiKeywords] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiChecks, setAiChecks] = useState<string[]>([]);
  const [actionLoading, setActionLoading] = useState(false);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // 1. Resolve store for this project
  const loadStoreData = useCallback(async () => {
    if (!projectId) return;
    try {
      setLoading(true);
      setError(null);

      // Step A: Resolve or provision store for project
      const storeRes = await apiFetch(`/api/projects/${projectId}/store`);
      if (storeRes.status === 401) {
        router.push(`/login?redirectTo=/projects/${projectId}/store`);
        return;
      }
      if (!storeRes.ok) {
        const errData = await storeRes.json();
        throw new Error(errData.error || 'Failed to load store for this project.');
      }
      const { store: resolvedStore } = await storeRes.json();
      setStore(resolvedStore);

      const storeId = resolvedStore.id;

      // Step B: Load overview KPIs
      const kpisRes = await apiFetch(`/api/stores/${storeId}/overview`);
      if (kpisRes.ok) {
        const kpisData = await kpisRes.json();
        setKpis(kpisData.kpis);
      }

      // Step C: Load products
      const prodRes = await apiFetch(`/api/stores/${storeId}/products`);
      if (prodRes.ok) {
        const prodData = await prodRes.json();
        setProducts(prodData.products || []);
      }

      // Step D: Load orders
      const ordersRes = await apiFetch(`/api/stores/${storeId}/orders`);
      if (ordersRes.ok) {
        const ordersData = await ordersRes.json();
        setOrders(ordersData.orders || []);
      }

      // Step E: Load customers
      const custRes = await apiFetch(`/api/stores/${storeId}/customers`);
      if (custRes.ok) {
        const custData = await custRes.json();
        setCustomers(custData.customers || []);
      }

      // Step F: Load inventory & logs
      const invRes = await apiFetch(`/api/stores/${storeId}/inventory`);
      if (invRes.ok) {
        const invData = await invRes.json();
        setInventoryLogs(invData.recent_logs || []);
      }

      // Step G: Load payments
      const payRes = await apiFetch(`/api/stores/${storeId}/payments`);
      if (payRes.ok) {
        const payData = await payRes.json();
        setPaymentSettings(payData.settings);
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'An unexpected error occurred loading the store dashboard.');
    } finally {
      setLoading(false);
    }
  }, [projectId, router]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (cancelled) return;
      await loadStoreData();
    })();
    return () => {
      cancelled = true;
    };
  }, [loadStoreData]);

  // Flash action notification
  const notifySuccess = (msg: string) => {
    setActionSuccess(msg);
    setTimeout(() => setActionSuccess(null), 4000);
  };

  // ─── Product Handlers ────────────────────────────────────────────────────────
  const openCreateProduct = () => {
    setEditingProduct(null);
    setProductForm({
      name: '',
      slug: '',
      sku: '',
      description: '',
      price_pkr: 2500,
      compare_at_price_pkr: '',
      stock: 15,
      low_stock_threshold: 5,
      category: store?.name ? 'Retail' : 'Apparel',
      images: 'https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=600&auto=format&fit=crop&q=80',
      is_active: true,
    });
    setProductModalOpen(true);
  };

  const openEditProduct = (p: Product) => {
    setEditingProduct(p);
    setProductForm({
      name: p.name,
      slug: p.slug,
      sku: p.sku || '',
      description: p.description || '',
      price_pkr: p.price_pkr,
      compare_at_price_pkr: p.compare_at_price_pkr ? String(p.compare_at_price_pkr) : '',
      stock: p.stock,
      low_stock_threshold: p.low_stock_threshold,
      category: p.category || 'General',
      images: p.images.join(', '),
      is_active: p.is_active,
    });
    setProductModalOpen(true);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!store?.id) return;
    try {
      setActionLoading(true);
      const payload = {
        name: productForm.name,
        slug: productForm.slug || undefined,
        sku: productForm.sku || undefined,
        description: productForm.description || undefined,
        price_pkr: Number(productForm.price_pkr),
        compare_at_price_pkr: productForm.compare_at_price_pkr ? Number(productForm.compare_at_price_pkr) : undefined,
        stock: Number(productForm.stock),
        low_stock_threshold: Number(productForm.low_stock_threshold),
        category: productForm.category,
        images: productForm.images ? productForm.images.split(',').map((s) => s.trim()).filter(Boolean) : [],
        is_active: productForm.is_active,
      };

      if (editingProduct) {
        const res = await apiFetch(`/api/stores/${store.id}/products/${editingProduct.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          const d = await res.json();
          throw new Error(d.error);
        }
        notifySuccess(`Product "${productForm.name}" updated successfully.`);
      } else {
        const res = await apiFetch(`/api/stores/${store.id}/products`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          const d = await res.json();
          throw new Error(d.error);
        }
        notifySuccess(`New product "${productForm.name}" created.`);
      }

      setProductModalOpen(false);
      loadStoreData();
    } catch (err: unknown) {
      alert(`Save Failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setActionLoading(false);
    }
  };

  const handleUploadProductImage = async (file: File | undefined) => {
    if (!file || !store?.id) return;
    try {
      setActionLoading(true);
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiFetch(`/api/stores/${store.id}/products/images`, { method: 'POST', body: formData });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      const current = productForm.images ? productForm.images.split(',').map((s) => s.trim()).filter(Boolean) : [];
      setProductForm({ ...productForm, images: [...current, data.url].join(', ') });
      notifySuccess('Image uploaded to Supabase Storage.');
    } catch (err: unknown) {
      alert(`Image upload failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setActionLoading(false);
    }
  };

  const handleGenerateDescription = async () => {
    if (!store?.id || !editingProduct?.id) {
      alert('Save the product first, then generate an AI description.');
      return;
    }
    try {
      setAiBusy(true);
      setAiChecks([]);
      const res = await apiFetch(`/api/stores/${store.id}/products/${editingProduct.id}/description`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tone: aiTone,
          language: aiLanguage,
          keywords: aiKeywords.split(',').map((k) => k.trim()).filter(Boolean),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      // Suggestion only: the owner reviews/edits the textarea before saving.
      setProductForm((form) => ({ ...form, description: data.description }));
      const issues = [
        ...(data.checks?.length?.issues || []),
        ...(data.checks?.keywords?.missing?.length
          ? [`Missing keywords: ${data.checks.keywords.missing.join(', ')}`]
          : []),
      ];
      setAiChecks(issues);
    } catch (err: unknown) {
      alert(`AI description failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setAiBusy(false);
    }
  };

  const handleArchiveProduct = async (productId: string, name: string) => {
    if (!confirm(`Are you sure you want to archive product "${name}"? It will be removed from your catalog.`)) return;
    if (!store?.id) return;
    try {
      const res = await apiFetch(`/api/stores/${store.id}/products/${productId}`, { method: 'DELETE' });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error);
      }
      notifySuccess(`Product "${name}" archived.`);
      loadStoreData();
    } catch (e: unknown) {
      alert(`Error archiving product: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  // ─── Inventory Handlers ──────────────────────────────────────────────────────
  const openAdjustStock = (p: Product) => {
    setAdjustingProduct(p);
    setAdjustStockForm({
      new_stock: p.stock,
      reason: 'manual_adjustment',
    });
    setStockModalOpen(true);
  };

  const handleSaveStockAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!store?.id || !adjustingProduct) return;
    try {
      setActionLoading(true);
      const res = await apiFetch(`/api/stores/${store.id}/inventory`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          product_id: adjustingProduct.id,
          new_stock: Number(adjustStockForm.new_stock),
          reason: adjustStockForm.reason,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      notifySuccess(data.message || 'Stock updated.');
      setStockModalOpen(false);
      loadStoreData();
    } catch (err: unknown) {
      alert(`Stock Adjustment Failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setActionLoading(false);
    }
  };

  // ─── Order Handlers ──────────────────────────────────────────────────────────
  const handleTransitionStatus = async (orderId: string, targetStatus: OrderStatus) => {
    if (!store?.id) return;
    try {
      setActionLoading(true);
      const res = await apiFetch(`/api/stores/${store.id}/orders/${orderId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: targetStatus,
          notes: transitionNotes || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      notifySuccess(data.message || `Order updated to ${targetStatus}`);
      setSelectedOrder(data.order);
      setTransitionNotes('');
      loadStoreData();
    } catch (err: unknown) {
      alert(`Transition Failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setActionLoading(false);
    }
  };

  const handleViewInvoice = async (orderId: string) => {
    if (!store?.id) return;
    try {
      const res = await apiFetch(`/api/stores/${store.id}/orders/${orderId}/invoice`);
      if (!res.ok) throw new Error('Failed to render invoice');
      const html = await res.text();
      setInvoiceHtml(html);
      setInvoiceModalOpen(true);
    } catch (e: unknown) {
      alert(`Invoice error: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  // Seed Sandbox Sample Order
  const handleCreateSampleOrder = async () => {
    if (!store?.id || products.length === 0) {
      alert('Please add at least one product before generating a sample order.');
      return;
    }
    const sampleProduct = products[0];
    try {
      setActionLoading(true);
      const res = await apiFetch(`/api/stores/${store.id}/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_name: 'Muhammad Usman',
          customer_phone: '+92 300 1234567',
          customer_email: 'usman.buyer@example.pk',
          shipping_address: 'House #42, Street 7, Sector F-8/2',
          city: 'Islamabad',
          payment_method: 'cod',
          shipping_fee_pkr: 250,
          items: [
            {
              product_id: sampleProduct.id,
              name: sampleProduct.name,
              sku: sampleProduct.sku || 'SKU-001',
              unit_price_pkr: sampleProduct.price_pkr,
              quantity: 1,
            },
          ],
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      notifySuccess(`Sample sandbox order #${data.order_number} created.`);
      loadStoreData();
    } catch (e: unknown) {
      alert(`Sample Order Error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setActionLoading(false);
    }
  };

  const handleTogglePublish = async () => {
    if (!store?.id) return;
    try {
      setActionLoading(true);
      const action = store.status === 'published' ? 'unpublish' : 'publish';
      const res = await apiFetch(`/api/stores/${store.id}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      notifySuccess(data.is_published ? `Store published! Public URL: ${data.public_url || `/${store.slug}`}` : 'Store unpublished (draft mode).');
      loadStoreData();
    } catch (e: unknown) {
      alert(`Publish error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setActionLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center text-foreground">
      <div className="max-w-[1600px] mx-auto px-4 lg:px-8 pt-8 mb-6"><PageHero eyebrow="Store management" title="Store Dashboard" description="Manage products, orders, inventory, and storefront settings for your e-commerce business." imageSrc={APP_IMAGES.store.src} imageAlt={APP_IMAGES.store.alt} /></div>
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 border-2 border-primary border-t-transparent rounded-full animate-spin"></div>
          <span className="text-[13px] font-mono text-muted-foreground">Loading Store Control Panel...</span>
        </div>
      </div>
    );
  }

  if (error || !store) {
    return (
      <div className="min-h-screen bg-background text-foreground flex flex-col justify-between p-8">
        <div className="max-w-md mx-auto p-8 text-center flex flex-col items-center gap-4 bg-surface-low rounded-2xl border border-border">
          <span className="material-symbols-outlined text-[48px] text-destructive">store_mall_directory</span>
          <h1 className="text-[20px] font-bold">Store Not Initialized</h1>
          <p className="text-[13px] text-muted-foreground">{error || 'Store record could not be loaded.'}</p>
          <Link
            href={`/projects/${projectId}`}
            className="bg-primary text-primary-foreground px-4 py-2 rounded-xl text-[13px] font-bold"
          >
            Return to Project
          </Link>
        </div>
      </div>
    );
  }

  const isSandbox = store.status === 'draft';
  const paymentProviders = getStorePaymentProviders(paymentSettings || undefined);

  return (
    <div className="min-h-screen bg-background text-foreground font-sans flex flex-col selection:bg-primary/30 selection:text-primary">
      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-40 bg-background/90 backdrop-blur-xl border-b border-border/60 shadow-[var(--shadow-sm)]">
        <div className="max-w-[1440px] mx-auto px-4 md:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <Link
              href={`/projects/${projectId}`}
              aria-label="Back to project"
              className="text-muted-foreground hover:text-foreground flex shrink-0 items-center gap-1 text-[13px] font-medium"
            >
              <span className="material-symbols-outlined text-[18px]">arrow_back</span>
              <span className="hidden sm:inline">Project</span>
            </Link>
            <span className="hidden text-muted-foreground sm:inline">/</span>
            <div className="flex min-w-0 items-center gap-2">
              {/* Wrapper span keeps Tailwind's `hidden` working: the icon font stylesheet sets display on the icon class itself. */}
              <span className="hidden sm:inline-flex" aria-hidden="true">
                <span className="material-symbols-outlined shrink-0 text-primary text-[20px]">storefront</span>
              </span>
              <h1 title={store.name} className="truncate text-[16px] font-bold text-foreground max-w-[96px] sm:max-w-[180px] lg:max-w-[260px] xl:max-w-[280px]">{store.name}</h1>
            </div>
            {isSandbox && (
              <span className="hidden lg:inline-flex shrink-0 items-center whitespace-nowrap bg-warning/15 text-warning border border-warning/30 text-[11px] font-semibold px-2.5 py-0.5 rounded-full uppercase tracking-wider">
                Sandbox Mode (Draft)
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <ThemeSelector />
            {store.is_published ? (
              <a
                href={`/${store.slug}`}
                target="_blank"
                rel="noreferrer"
                className="hidden xl:inline-flex items-center gap-1.5 text-[12px] font-mono text-primary hover:underline bg-surface-low px-3 py-1.5 rounded-lg border border-primary/40 whitespace-nowrap"
              >
                <span className="w-2 h-2 rounded-full bg-primary animate-pulse"></span>
                <span>Live: /{store.slug} ↗</span>
              </a>
            ) : (
              <span className="hidden xl:inline-flex items-center gap-1.5 text-[12px] font-mono text-muted-foreground bg-surface-low px-3 py-1.5 rounded-lg border border-border whitespace-nowrap">
                <span className="w-2 h-2 rounded-full bg-warning"></span>
                <span>Draft /{store.slug}</span>
              </span>
            )}
            <button
              onClick={handleTogglePublish}
              disabled={actionLoading}
              className={`px-3 py-1.5 rounded-xl text-[12px] font-bold border transition-colors flex items-center gap-1 whitespace-nowrap ${
                store.is_published
                  ? 'bg-destructive/15 text-destructive border-destructive/40 hover:bg-destructive/25'
                  : 'bg-primary text-primary-foreground border-primary hover:bg-primary/90'
              }`}
            >
              <span className="material-symbols-outlined text-[16px]">
                {store.is_published ? 'visibility_off' : 'rocket_launch'}
              </span>
              <span className="sm:hidden">{store.is_published ? 'Unpublish' : 'Publish'}</span>
              <span className="hidden sm:inline">{store.is_published ? 'Unpublish' : 'Publish Store'}</span>
            </button>
            <Link
              href={`/projects/${projectId}/storefront-wizard`}
              aria-label="Theme Configurator"
              className="bg-muted hover:bg-muted text-foreground px-3 py-1.5 rounded-xl text-[12px] font-semibold flex items-center gap-1 border border-border whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-[16px]">palette</span>
              <span className="hidden xl:inline">Theme Configurator</span>
            </Link>
          </div>
        </div>
      </header>

      {/* Action Notification Banner */}
      {actionSuccess && (
        <div className="bg-primary text-primary-foreground px-6 py-2.5 text-[13px] font-bold text-center flex items-center justify-center gap-2 shadow-md animate-fade-in">
          <span className="material-symbols-outlined text-[18px]">check_circle</span>
          <span>{actionSuccess}</span>
        </div>
      )}

      {/* Main Container */}
      <main className="max-w-[1440px] mx-auto px-4 md:px-8 py-6 w-full flex-1 flex flex-col gap-6">
        {/* Navigation Tabs */}
        <div className="flex items-center gap-2 border-b border-border/60 pb-3 overflow-x-auto">
          {(
            [
              { key: 'overview', label: 'Overview', icon: 'dashboard' },
              { key: 'analytics', label: 'Analytics & Reports', icon: 'monitoring' },
              { key: 'products', label: `Products (${products.length})`, icon: 'inventory_2' },
              { key: 'inventory', label: 'Inventory & Stock', icon: 'warehouse' },
              { key: 'orders', label: `Orders (${orders.length})`, icon: 'receipt_long' },
              { key: 'customers', label: `Customers (${customers.length})`, icon: 'group' },
              { key: 'payments', label: 'Payment Methods', icon: 'payments' },
            ] as const
          ).map((t) => (
            <button
              key={t.key}
              onClick={() => setActiveTab(t.key)}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-[13px] font-semibold transition-all whitespace-nowrap ${
                activeTab === t.key
                  ? 'bg-primary text-primary-foreground shadow-[0_0_15px_color-mix(in_srgb,var(--primary)_25%,transparent)]'
                  : 'bg-surface-low hover:bg-muted text-muted-foreground hover:text-foreground border border-border'
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">{t.icon}</span>
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        {/* ─── TAB 1: OVERVIEW ───────────────────────────────────────────────── */}
        {activeTab === 'overview' && (
          <div className="flex flex-col gap-6">
            {/* Actionable Alerts Banner */}
            {kpis && kpis.low_stock_count > 0 && (
              <div className="bg-destructive/15 border border-destructive/40 rounded-xl p-4 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <span className="material-symbols-outlined text-destructive text-[24px]">warning</span>
                  <div>
                    <h4 className="text-[14px] font-bold text-destructive">
                      Low Stock Alert: {kpis.low_stock_count} item(s) are critically low
                    </h4>
                    <p className="text-[12px] text-muted-foreground">
                      Some products have reached their minimum threshold and risk overselling.
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setActiveTab('inventory')}
                  className="bg-destructive hover:bg-destructive/90 text-destructive-foreground text-[12px] font-bold px-3 py-1.5 rounded-lg whitespace-nowrap"
                >
                  Restock Items
                </button>
              </div>
            )}

            {/* KPI Cards Grid */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div className="bg-surface-low border border-border rounded-xl p-5 flex flex-col gap-2">
                <div className="flex items-center justify-between text-muted-foreground text-[12px]">
                  <span>Total Revenue</span>
                  <span className="material-symbols-outlined text-primary">payments</span>
                </div>
                <div className="text-[24px] font-bold text-primary">
                  Rs. {Number(kpis?.total_revenue_pkr || 0).toLocaleString()}
                </div>
                <span className="text-[11px] text-muted-foreground">Across fulfilled orders</span>
              </div>

              <div className="bg-surface-low border border-border rounded-xl p-5 flex flex-col gap-2">
                <div className="flex items-center justify-between text-muted-foreground text-[12px]">
                  <span>Total Orders</span>
                  <span className="material-symbols-outlined text-secondary">shopping_bag</span>
                </div>
                <div className="text-[24px] font-bold text-foreground">{kpis?.total_orders || 0}</div>
                <span className="text-[11px] text-secondary">{kpis?.unfulfilled_orders_count || 0} pending fulfilment</span>
              </div>

              <div className="bg-surface-low border border-border rounded-xl p-5 flex flex-col gap-2">
                <div className="flex items-center justify-between text-muted-foreground text-[12px]">
                  <span>Active Products</span>
                  <span className="material-symbols-outlined text-accent">inventory_2</span>
                </div>
                <div className="text-[24px] font-bold text-foreground">{kpis?.active_products || 0}</div>
                <span className="text-[11px] text-muted-foreground">Catalog health normal</span>
              </div>

              <div className="bg-surface-low border border-border rounded-xl p-5 flex flex-col gap-2">
                <div className="flex items-center justify-between text-muted-foreground text-[12px]">
                  <span>Stock Alerts</span>
                  <span className="material-symbols-outlined text-warning">notification_important</span>
                </div>
                <div className={`text-[24px] font-bold ${(kpis?.low_stock_count || 0) > 0 ? 'text-destructive' : 'text-primary'}`}>
                  {kpis?.low_stock_count || 0}
                </div>
                <span className="text-[11px] text-muted-foreground">Below restock limit</span>
              </div>
            </div>

            {/* SEO readiness summary (on-page readiness, not a ranking claim) */}
            {kpis?.seo_score && (
              <div className="bg-surface-low border border-border rounded-xl p-5 flex flex-col md:flex-row items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <span className="material-symbols-outlined text-secondary">travel_explore</span>
                  <div>
                    <h4 className="text-[13px] font-bold text-foreground">SEO Score Summary</h4>
                    <p className="text-[11px] text-muted-foreground">
                      {kpis.seo_score.issues[0] || 'On-page checks are complete.'}
                    </p>
                  </div>
                </div>
                <div className="text-[24px] font-bold text-secondary">{kpis.seo_score.score}/100</div>
              </div>
            )}

            {/* Quick Actions & Sandbox Tools */}
            <div className="bg-surface-low border border-border rounded-xl p-6 flex flex-col md:flex-row items-center justify-between gap-4">
              <div>
                <h3 className="text-[16px] font-bold text-foreground">Store Management Quick Actions</h3>
                <p className="text-[13px] text-muted-foreground">
                  Manage products, process mock customer orders, and test fulfillment workflows safely in sandbox.
                </p>
              </div>
              <div className="flex items-center gap-3">
                <button
                  onClick={openCreateProduct}
                  className="bg-primary hover:bg-primary/90 text-primary-foreground px-4 py-2 rounded-xl text-[13px] font-bold flex items-center gap-1 shadow-sm"
                >
                  <span className="material-symbols-outlined text-[18px]">add</span>
                  <span>Add Product</span>
                </button>
                <button
                  onClick={handleCreateSampleOrder}
                  disabled={actionLoading}
                  className="bg-muted hover:bg-muted text-foreground px-4 py-2 rounded-xl text-[13px] font-semibold flex items-center gap-1 border border-border"
                >
                  <span className="material-symbols-outlined text-[18px]">add_shopping_cart</span>
                  <span>Create Sandbox Order</span>
                </button>
              </div>
            </div>

            {/* Recent Orders Overview */}
            <div className="bg-surface-low border border-border rounded-xl p-6 flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <h3 className="text-[16px] font-bold text-foreground">Recent Orders</h3>
                <button onClick={() => setActiveTab('orders')} className="text-primary hover:underline text-[12px] font-semibold">
                  View All Orders →
                </button>
              </div>

              {orders.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground text-[13px]">
                  No customer orders placed yet. Click &quot;Create Sandbox Order&quot; above to simulate checkout.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[13px]">
                    <thead>
                      <tr className="border-b border-border text-muted-foreground text-[11px] uppercase tracking-wider">
                        <th className="py-2.5 px-3">Order #</th>
                        <th className="py-2.5 px-3">Customer</th>
                        <th className="py-2.5 px-3">City</th>
                        <th className="py-2.5 px-3">Amount</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {orders.slice(0, 5).map((o) => {
                        const meta = getOrderStatusMeta(o.status);
                        return (
                          <tr key={o.id} className="hover:bg-card">
                            <td className="py-3 px-3 font-mono font-bold text-foreground">{o.order_number}</td>
                            <td className="py-3 px-3 font-medium text-foreground">{o.customer_name}</td>
                            <td className="py-3 px-3 text-muted-foreground">{o.city}</td>
                            <td className="py-3 px-3 font-bold text-primary">Rs. {Number(o.total_pkr).toLocaleString()}</td>
                            <td className="py-3 px-3">
                              <span
                                className="px-2.5 py-1 rounded-full text-[11px] font-bold"
                                style={{ background: meta.bg, color: meta.text }}
                              >
                                {meta.label}
                              </span>
                            </td>
                            <td className="py-3 px-3 text-right">
                              <button
                                onClick={() => {
                                  setSelectedOrder(o);
                                  setOrderDetailModalOpen(true);
                                }}
                                className="text-secondary hover:underline text-[12px] font-semibold"
                              >
                                View Order
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ─── TAB: ANALYTICS & REPORTS ───────────────────────────────────────── */}
        {activeTab === 'analytics' && (
          <AnalyticsPanel
            storeId={store.id}
            storeName={store.name}
            currency={store.currency || 'PKR'}
            isSandbox={isSandbox}
          />
        )}

        {/* ─── TAB 2: PRODUCTS ───────────────────────────────────────────────── */}
        {activeTab === 'products' && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col md:flex-row items-center justify-between gap-3">
              <div className="relative w-full md:w-80">
                <span className="material-symbols-outlined absolute left-3 top-2.5 text-muted-foreground text-[18px]">search</span>
                <input
                  type="text"
                  placeholder="Search products by title, SKU, category..."
                  value={productSearch}
                  onChange={(e) => setProductSearch(e.target.value)}
                  className="w-full bg-surface-low border border-border rounded-xl pl-9 pr-4 py-2 text-[13px] text-foreground focus:outline-none focus:border-primary"
                />
              </div>
              <button
                onClick={openCreateProduct}
                className="bg-primary hover:bg-primary/90 text-primary-foreground px-4 py-2 rounded-xl text-[13px] font-bold flex items-center gap-1 shadow-sm w-full md:w-auto justify-center"
              >
                <span className="material-symbols-outlined text-[18px]">add</span>
                <span>Add Product</span>
              </button>
            </div>

            {/* Products Table */}
            <div className="bg-surface-low border border-border rounded-xl overflow-hidden shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[13px]">
                  <thead>
                    <tr className="bg-card border-b border-border text-muted-foreground text-[11px] uppercase tracking-wider">
                      <th className="py-3 px-4">Item</th>
                      <th className="py-3 px-4">Category</th>
                      <th className="py-3 px-4">Price (PKR)</th>
                      <th className="py-3 px-4">Stock</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {products
                      .filter(
                        (p) =>
                          p.name.toLowerCase().includes(productSearch.toLowerCase()) ||
                          (p.sku && p.sku.toLowerCase().includes(productSearch.toLowerCase())) ||
                          (p.category && p.category.toLowerCase().includes(productSearch.toLowerCase()))
                      )
                      .map((p) => {
                        const low = p.stock <= p.low_stock_threshold;
                        return (
                          <tr key={p.id} className="hover:bg-card/60">
                            <td className="py-3 px-4 flex items-center gap-3">
                              {p.images[0] ? (
                                <Image
                                  src={p.images[0]}
                                  alt={p.name}
                                  width={40}
                                  height={40}
                                  unoptimized
                                  className="w-10 h-10 object-cover rounded-lg border border-border"
                                />
                              ) : (
                                <div className="w-10 h-10 bg-muted rounded-lg flex items-center justify-center text-muted-foreground">
                                  <span className="material-symbols-outlined text-[20px]">image</span>
                                </div>
                              )}
                              <div>
                                <div className="font-bold text-foreground">{p.name}</div>
                                {p.sku && <div className="text-[11px] text-muted-foreground font-mono">SKU: {p.sku}</div>}
                              </div>
                            </td>
                            <td className="py-3 px-4">
                              <span className="bg-muted text-muted-foreground px-2.5 py-0.5 rounded-full text-[11px]">
                                {p.category || 'General'}
                              </span>
                            </td>
                            <td className="py-3 px-4 font-bold text-primary">
                              Rs. {Number(p.price_pkr).toLocaleString()}
                              {p.compare_at_price_pkr && (
                                <span className="text-[11px] text-muted-foreground line-through ml-1.5">
                                  Rs. {Number(p.compare_at_price_pkr).toLocaleString()}
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-4">
                              <span
                                className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                                  low
                                    ? 'bg-destructive/20 text-destructive border border-destructive/30'
                                    : 'bg-primary/20 text-primary'
                                }`}
                              >
                                {p.stock} units {low && '(Low)'}
                              </span>
                            </td>
                            <td className="py-3 px-4">
                              <span
                                className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                                  p.is_active ? 'text-primary' : 'text-muted-foreground'
                                }`}
                              >
                                {p.is_active ? 'Active' : 'Draft'}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right space-x-2">
                              <button
                                onClick={() => openAdjustStock(p)}
                                className="text-warning hover:underline text-[12px] font-semibold"
                              >
                                Stock
                              </button>
                              <button
                                onClick={() => openEditProduct(p)}
                                className="text-secondary hover:underline text-[12px] font-semibold"
                              >
                                Edit
                              </button>
                              <button
                                onClick={() => handleArchiveProduct(p.id, p.name)}
                                className="text-destructive hover:underline text-[12px] font-semibold"
                              >
                                Archive
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    {products.length === 0 && (
                      <tr>
                        <td colSpan={6} className="text-center py-10 text-muted-foreground">
                          No products found. Click &quot;Add Product&quot; to build your catalog.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ─── TAB 3: INVENTORY ──────────────────────────────────────────────── */}
        {activeTab === 'inventory' && (
          <div className="flex flex-col gap-6">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-[16px] font-bold text-foreground">Inventory &amp; Stock Levels</h3>
                <p className="text-[13px] text-muted-foreground">
                  Atomic stock adjustments with auditable reason logs and automated low-stock warnings.
                </p>
              </div>
              <button
                onClick={() => setInventoryLowOnly(!inventoryLowOnly)}
                className={`px-3 py-1.5 rounded-xl text-[12px] font-semibold border ${
                  inventoryLowOnly
                    ? 'bg-destructive text-destructive-foreground border-destructive'
                    : 'bg-surface-low text-muted-foreground border-border'
                }`}
              >
                {inventoryLowOnly ? 'Showing Low Stock Only' : 'Filter Low Stock Items'}
              </button>
            </div>

            <div className="bg-surface-low border border-border rounded-xl overflow-hidden">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="bg-card border-b border-border text-muted-foreground text-[11px] uppercase tracking-wider">
                    <th className="py-3 px-4">Product Name</th>
                    <th className="py-3 px-4">SKU</th>
                    <th className="py-3 px-4">Available Stock</th>
                    <th className="py-3 px-4">Low Stock Limit</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Adjustment</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {products
                    .filter((p) => (!inventoryLowOnly ? true : p.stock <= p.low_stock_threshold))
                    .map((p) => {
                      const low = p.stock <= p.low_stock_threshold;
                      return (
                        <tr key={p.id} className="hover:bg-card/60">
                          <td className="py-3 px-4 font-bold text-foreground">{p.name}</td>
                          <td className="py-3 px-4 font-mono text-muted-foreground">{p.sku || '—'}</td>
                          <td className="py-3 px-4 font-bold text-foreground">{p.stock} units</td>
                          <td className="py-3 px-4 text-muted-foreground">{p.low_stock_threshold} units</td>
                          <td className="py-3 px-4">
                            {low ? (
                              <span className="bg-destructive/20 text-destructive text-[11px] font-bold px-2.5 py-0.5 rounded-full border border-destructive/40">
                                Critical / Low
                              </span>
                            ) : (
                              <span className="bg-primary/20 text-primary text-[11px] font-bold px-2.5 py-0.5 rounded-full">
                                Healthy
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              onClick={() => openAdjustStock(p)}
                              className="bg-muted hover:bg-muted text-primary px-3 py-1 rounded-lg text-[12px] font-semibold border border-border"
                            >
                              Update Stock
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>

            {/* Audit Logs */}
            <div className="bg-surface-low border border-border rounded-xl p-5 flex flex-col gap-3">
              <h4 className="text-[14px] font-bold text-foreground">Recent Inventory Audit Logs</h4>
              {inventoryLogs.length === 0 ? (
                <p className="text-[12px] text-muted-foreground">No inventory change logs recorded yet.</p>
              ) : (
                <div className="divide-y divide-border/60 text-[12px]">
                  {inventoryLogs.slice(0, 8).map((log) => (
                    <div key={log.id} className="py-2.5 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span
                          className={`font-mono font-bold ${
                            log.delta > 0 ? 'text-primary' : log.delta < 0 ? 'text-destructive' : 'text-muted-foreground'
                          }`}
                        >
                          {log.delta > 0 ? `+${log.delta}` : log.delta}
                        </span>
                        <span className="text-foreground">Stock adjusted ({log.reason.replace('_', ' ')})</span>
                      </div>
                      <div className="text-muted-foreground text-[11px] font-mono">
                        {new Date(log.created_at).toLocaleString()}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ─── TAB 4: ORDERS & FULFILMENT ────────────────────────────────────── */}
        {activeTab === 'orders' && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col md:flex-row items-center justify-between gap-3">
              <div className="flex items-center gap-2 overflow-x-auto w-full md:w-auto">
                {['all', 'pending', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled'].map((st) => (
                  <button
                    key={st}
                    onClick={() => setOrderStatusFilter(st)}
                    className={`px-3 py-1.5 rounded-xl text-[12px] font-semibold capitalize whitespace-nowrap ${
                      orderStatusFilter === st
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-surface-low text-muted-foreground hover:text-foreground border border-border'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>

              <div className="relative w-full md:w-72">
                <span className="material-symbols-outlined absolute left-3 top-2.5 text-muted-foreground text-[18px]">search</span>
                <input
                  type="text"
                  placeholder="Search order #, customer, phone..."
                  value={orderSearch}
                  onChange={(e) => setOrderSearch(e.target.value)}
                  className="w-full bg-surface-low border border-border rounded-xl pl-9 pr-4 py-2 text-[13px] text-foreground focus:outline-none focus:border-primary"
                />
              </div>
            </div>

            <div className="bg-surface-low border border-border rounded-xl overflow-hidden shadow-sm">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="bg-card border-b border-border text-muted-foreground text-[11px] uppercase tracking-wider">
                    <th className="py-3 px-4">Order #</th>
                    <th className="py-3 px-4">Customer &amp; City</th>
                    <th className="py-3 px-4">Payment</th>
                    <th className="py-3 px-4">Amount</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {orders
                    .filter((o) => (orderStatusFilter === 'all' ? true : o.status === orderStatusFilter))
                    .filter(
                      (o) =>
                        o.order_number.toLowerCase().includes(orderSearch.toLowerCase()) ||
                        o.customer_name.toLowerCase().includes(orderSearch.toLowerCase()) ||
                        o.customer_phone.includes(orderSearch)
                    )
                    .map((o) => {
                      const meta = getOrderStatusMeta(o.status);
                      return (
                        <tr key={o.id} className="hover:bg-card/60">
                          <td className="py-3 px-4">
                            <div className="font-mono font-bold text-foreground">{o.order_number}</div>
                            <div className="text-[11px] text-muted-foreground">
                              {new Date(o.created_at).toLocaleDateString()}
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-bold text-foreground">{o.customer_name}</div>
                            <div className="text-[11px] text-muted-foreground">
                              {o.city} • {o.customer_phone}
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <span className="bg-muted text-muted-foreground px-2 py-0.5 rounded text-[11px] font-mono uppercase">
                              {o.payment_method}
                            </span>
                            <div className="text-[11px] text-muted-foreground capitalize mt-0.5">{o.payment_status}</div>
                          </td>
                          <td className="py-3 px-4 font-bold text-primary">
                            Rs. {Number(o.total_pkr).toLocaleString()}
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className="px-2.5 py-1 rounded-full text-[11px] font-bold"
                              style={{ background: meta.bg, color: meta.text }}
                            >
                              {meta.label}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right space-x-2">
                            <button
                              onClick={() => {
                                setSelectedOrder(o);
                                setOrderDetailModalOpen(true);
                              }}
                              className="text-primary hover:underline text-[12px] font-semibold"
                            >
                              Manage
                            </button>
                            <button
                              onClick={() => handleViewInvoice(o.id)}
                              className="text-secondary hover:underline text-[12px] font-semibold"
                            >
                              Invoice
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  {orders.length === 0 && (
                    <tr>
                      <td colSpan={6} className="text-center py-10 text-muted-foreground">
                        No orders recorded matching your filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ─── TAB 5: CUSTOMERS ──────────────────────────────────────────────── */}
        {activeTab === 'customers' && (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-[16px] font-bold text-foreground">Customer Profiles &amp; Lifetime Value</h3>
                <p className="text-[13px] text-muted-foreground">
                  Aggregated directory of customers who placed orders on your store.
                </p>
              </div>
              <div className="relative w-72">
                <span className="material-symbols-outlined absolute left-3 top-2.5 text-muted-foreground text-[18px]">search</span>
                <input
                  type="text"
                  placeholder="Search customer by name or phone..."
                  value={customerSearch}
                  onChange={(e) => setCustomerSearch(e.target.value)}
                  className="w-full bg-surface-low border border-border rounded-xl pl-9 pr-4 py-2 text-[13px] text-foreground focus:outline-none focus:border-primary"
                />
              </div>
            </div>

            <div className="bg-surface-low border border-border rounded-xl overflow-hidden shadow-sm">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="bg-card border-b border-border text-muted-foreground text-[11px] uppercase tracking-wider">
                    <th className="py-3 px-4">Customer Name</th>
                    <th className="py-3 px-4">Contact Info</th>
                    <th className="py-3 px-4">City / Area</th>
                    <th className="py-3 px-4">Total Orders</th>
                    <th className="py-3 px-4 text-right">Lifetime Spend</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {customers
                    .filter(
                      (c) =>
                        c.full_name.toLowerCase().includes(customerSearch.toLowerCase()) ||
                        c.phone.includes(customerSearch) ||
                        (c.city && c.city.toLowerCase().includes(customerSearch.toLowerCase()))
                    )
                    .map((c) => (
                      <tr key={c.id} className="hover:bg-card/60">
                        <td className="py-3 px-4 font-bold text-foreground">{c.full_name}</td>
                        <td className="py-3 px-4">
                          <div className="text-foreground">{c.phone}</div>
                          {c.email && <div className="text-[11px] text-muted-foreground">{c.email}</div>}
                        </td>
                        <td className="py-3 px-4 text-muted-foreground">{c.city || '—'}</td>
                        <td className="py-3 px-4 font-semibold text-foreground">{c.total_orders} orders</td>
                        <td className="py-3 px-4 text-right font-bold text-primary">
                          Rs. {Number(c.total_spend_pkr).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  {customers.length === 0 && (
                    <tr>
                      <td colSpan={5} className="text-center py-10 text-muted-foreground">
                        No customer accounts aggregated yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ─── TAB 6: PAYMENT METHODS ────────────────────────────────────────── */}
        {activeTab === 'payments' && (
          <div className="flex flex-col gap-6">
            <div>
              <h3 className="text-[16px] font-bold text-foreground">Payment Method Configuration</h3>
              <p className="text-[13px] text-muted-foreground">
                Truthful status of local and international payment methods for your storefront.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {paymentProviders.map((prov) => (
                <div
                  key={prov.id}
                  className="bg-surface-low border border-border rounded-2xl p-6 flex flex-col justify-between gap-4 shadow-sm"
                >
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between">
                      <h4 className="text-[16px] font-bold text-foreground">{prov.name}</h4>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider ${
                          prov.status === 'active'
                            ? 'bg-primary/20 text-primary border border-primary/40'
                            : prov.status === 'unsupported'
                            ? 'bg-muted text-muted-foreground'
                            : 'bg-warning/20 text-warning'
                        }`}
                      >
                        {prov.status.replace('_', ' ')}
                      </span>
                    </div>
                    <p className="text-[13px] text-muted-foreground leading-relaxed">{prov.description}</p>
                    {prov.notes && (
                      <div className="bg-card p-3 rounded-xl border border-border text-[12px] text-secondary mt-2">
                        {prov.notes}
                      </div>
                    )}
                  </div>

                  {prov.setupInstructions && (
                    <div className="border-t border-border pt-3">
                      <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider block mb-1">
                        Configuration Guide:
                      </span>
                      <ul className="text-[11px] text-muted-foreground space-y-0.5">
                        {prov.setupInstructions.map((step, idx) => (
                          <li key={idx}>{step}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </main>

      {/* ─── MODAL: ADD / EDIT PRODUCT ─────────────────────────────────────── */}
      {productModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-surface-low border border-border rounded-2xl max-w-lg w-full p-6 shadow-2xl flex flex-col gap-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="text-[16px] font-bold text-foreground">
                {editingProduct ? 'Edit Product' : 'Add New Product'}
              </h3>
              <button onClick={() => setProductModalOpen(false)} className="text-muted-foreground hover:text-foreground">
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            <form onSubmit={handleSaveProduct} className="flex flex-col gap-3 text-[13px]">
              <div>
                <label className="block text-[11px] uppercase font-bold text-muted-foreground mb-1">Product Title *</label>
                <input
                  type="text"
                  required
                  value={productForm.name}
                  onChange={(e) => setProductForm({ ...productForm, name: e.target.value })}
                  placeholder="e.g. Classic Embroidered Kurti"
                  className="w-full bg-card border border-border rounded-xl px-3 py-2 text-foreground focus:border-primary focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] uppercase font-bold text-muted-foreground mb-1">Selling Price (PKR) *</label>
                  <input
                    type="number"
                    required
                    min={0}
                    value={productForm.price_pkr}
                    onChange={(e) => setProductForm({ ...productForm, price_pkr: Number(e.target.value) })}
                    className="w-full bg-card border border-border rounded-xl px-3 py-2 text-foreground focus:border-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] uppercase font-bold text-muted-foreground mb-1">Original Price (PKR)</label>
                  <input
                    type="number"
                    min={0}
                    placeholder="Compare-at price"
                    value={productForm.compare_at_price_pkr}
                    onChange={(e) => setProductForm({ ...productForm, compare_at_price_pkr: e.target.value })}
                    className="w-full bg-card border border-border rounded-xl px-3 py-2 text-foreground focus:border-primary focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] uppercase font-bold text-muted-foreground mb-1">SKU / Code</label>
                  <input
                    type="text"
                    placeholder="PRD-001"
                    value={productForm.sku}
                    onChange={(e) => setProductForm({ ...productForm, sku: e.target.value })}
                    className="w-full bg-card border border-border rounded-xl px-3 py-2 text-foreground focus:border-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] uppercase font-bold text-muted-foreground mb-1">Stock Count</label>
                  <input
                    type="number"
                    min={0}
                    value={productForm.stock}
                    onChange={(e) => setProductForm({ ...productForm, stock: Number(e.target.value) })}
                    className="w-full bg-card border border-border rounded-xl px-3 py-2 text-foreground focus:border-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] uppercase font-bold text-muted-foreground mb-1">Low Alert Limit</label>
                  <input
                    type="number"
                    min={0}
                    value={productForm.low_stock_threshold}
                    onChange={(e) => setProductForm({ ...productForm, low_stock_threshold: Number(e.target.value) })}
                    className="w-full bg-card border border-border rounded-xl px-3 py-2 text-foreground focus:border-primary focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] uppercase font-bold text-muted-foreground mb-1">Category</label>
                <input
                  type="text"
                  placeholder="e.g. Apparel, Footwear, Handicrafts"
                  value={productForm.category}
                  onChange={(e) => setProductForm({ ...productForm, category: e.target.value })}
                  className="w-full bg-card border border-border rounded-xl px-3 py-2 text-foreground focus:border-primary focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] uppercase font-bold text-muted-foreground mb-1">Product Images (URLs or upload)</label>
                <input
                  type="url"
                  placeholder="https://... (comma-separated)"
                  value={productForm.images}
                  onChange={(e) => setProductForm({ ...productForm, images: e.target.value })}
                  className="w-full bg-card border border-border rounded-xl px-3 py-2 text-foreground focus:border-primary focus:outline-none"
                />
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  disabled={actionLoading}
                  onChange={(e) => { void handleUploadProductImage(e.target.files?.[0]); e.target.value = ''; }}
                  className="mt-2 w-full text-[11px] text-muted-foreground file:mr-2 file:px-2 file:py-1 file:rounded-lg file:bg-primary file:text-primary-foreground file:font-bold"
                />
                <p className="text-[10px] text-muted-foreground mt-1">Uploads use the owner-controlled Supabase Storage bucket; max 5 MB per image.</p>
              </div>

              <div>
                <label className="block text-[11px] uppercase font-bold text-muted-foreground mb-1">Marketing Description</label>
                <textarea
                  rows={3}
                  placeholder="Compelling description of the product and sizing details..."
                  value={productForm.description}
                  onChange={(e) => setProductForm({ ...productForm, description: e.target.value })}
                  className="w-full bg-card border border-border rounded-xl px-3 py-2 text-foreground focus:border-primary focus:outline-none"
                />
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <select
                    value={aiTone}
                    onChange={(e) => setAiTone(e.target.value)}
                    className="bg-card border border-border rounded-xl px-3 py-2 text-[12px] text-foreground"
                  >
                    <option value="professional">Tone: Professional</option>
                    <option value="friendly">Tone: Friendly</option>
                    <option value="luxury">Tone: Luxury</option>
                    <option value="casual">Tone: Casual</option>
                  </select>
                  <select
                    value={aiLanguage}
                    onChange={(e) => setAiLanguage(e.target.value)}
                    className="bg-card border border-border rounded-xl px-3 py-2 text-[12px] text-foreground"
                  >
                    <option value="en">English</option>
                    <option value="ur_roman">Roman Urdu</option>
                  </select>
                </div>
                <input
                  type="text"
                  placeholder="SEO keywords (comma-separated)"
                  value={aiKeywords}
                  onChange={(e) => setAiKeywords(e.target.value)}
                  className="mt-2 w-full bg-card border border-border rounded-xl px-3 py-2 text-[12px] text-foreground"
                />
                <button
                  type="button"
                  onClick={() => void handleGenerateDescription()}
                  disabled={aiBusy || !editingProduct}
                  className="mt-2 px-3 py-2 rounded-xl border border-secondary/40 text-[12px] font-bold text-secondary disabled:opacity-40"
                >
                  {aiBusy ? 'Generating...' : 'Generate AI description (review before saving)'}
                </button>
                {aiChecks.length > 0 && (
                  <p className="mt-1 text-[11px] text-warning">{aiChecks.join(' · ')}</p>
                )}
              </div>

              <div className="flex items-center gap-2 pt-2">
                <input
                  type="checkbox"
                  id="is_active"
                  checked={productForm.is_active}
                  onChange={(e) => setProductForm({ ...productForm, is_active: e.target.checked })}
                  className="rounded text-primary focus:ring-primary"
                />
                <label htmlFor="is_active" className="text-[12px] text-foreground">
                  Active for customer purchase on storefront
                </label>
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-border">
                <button
                  type="button"
                  onClick={() => setProductModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-muted-foreground hover:text-foreground"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="bg-primary hover:bg-primary/90 text-primary-foreground px-5 py-2 rounded-xl font-bold shadow-md"
                >
                  {actionLoading ? 'Saving...' : editingProduct ? 'Save Changes' : 'Create Product'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── MODAL: ADJUST STOCK ───────────────────────────────────────────── */}
      {stockModalOpen && adjustingProduct && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-surface-low border border-border rounded-2xl max-w-sm w-full p-6 shadow-2xl flex flex-col gap-4">
            <h3 className="text-[16px] font-bold text-foreground">Update Inventory</h3>
            <p className="text-[12px] text-muted-foreground">
              Product: <span className="text-primary font-bold">{adjustingProduct.name}</span>
              <br />
              Current Available Stock: <span className="font-bold">{adjustingProduct.stock} units</span>
            </p>

            <form onSubmit={handleSaveStockAdjustment} className="flex flex-col gap-3 text-[13px]">
              <div>
                <label className="block text-[11px] uppercase font-bold text-muted-foreground mb-1">New Total Stock *</label>
                <input
                  type="number"
                  min={0}
                  required
                  value={adjustStockForm.new_stock}
                  onChange={(e) => setAdjustStockForm({ ...adjustStockForm, new_stock: Number(e.target.value) })}
                  className="w-full bg-card border border-border rounded-xl px-3 py-2 text-foreground focus:border-primary focus:outline-none font-bold text-[16px]"
                />
              </div>

              <div>
                <label className="block text-[11px] uppercase font-bold text-muted-foreground mb-1">Reason for Audit Log *</label>
                <select
                  value={adjustStockForm.reason}
                  onChange={(e) => setAdjustStockForm({ ...adjustStockForm, reason: e.target.value })}
                  className="w-full bg-card border border-border rounded-xl px-3 py-2 text-foreground focus:border-primary focus:outline-none"
                >
                  <option value="manual_adjustment">Manual Inventory Count</option>
                  <option value="restock">Batch Restock / Delivery</option>
                  <option value="damage">Damaged / Expired Stock</option>
                  <option value="order_cancelled">Return Restock</option>
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setStockModalOpen(false)}
                  className="px-3 py-1.5 text-muted-foreground"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="bg-primary text-primary-foreground px-4 py-1.5 rounded-xl font-bold"
                >
                  {actionLoading ? 'Updating...' : 'Save Stock'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── MODAL: ORDER DETAILS & TRANSITIONS ────────────────────────────── */}
      {orderDetailModalOpen && selectedOrder && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-surface-low border border-border rounded-2xl max-w-xl w-full p-6 shadow-2xl flex flex-col gap-4 max-h-[90vh] overflow-y-auto text-[13px]">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div>
                <h3 className="text-[16px] font-bold text-foreground">Order #{selectedOrder.order_number}</h3>
                <span className="text-[11px] text-muted-foreground">
                  Placed on {new Date(selectedOrder.created_at).toLocaleString()}
                </span>
              </div>
              <button onClick={() => setOrderDetailModalOpen(false)} className="text-muted-foreground hover:text-foreground">
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 bg-card p-4 rounded-xl border border-border">
              <div>
                <span className="text-[11px] text-muted-foreground uppercase font-bold block mb-1">Customer Details</span>
                <div className="font-bold text-foreground">{selectedOrder.customer_name}</div>
                <div className="text-muted-foreground">{selectedOrder.customer_phone}</div>
                {selectedOrder.customer_email && <div className="text-muted-foreground">{selectedOrder.customer_email}</div>}
              </div>
              <div>
                <span className="text-[11px] text-muted-foreground uppercase font-bold block mb-1">Delivery Address</span>
                <div className="text-foreground leading-snug">{selectedOrder.shipping_address}</div>
                <div className="font-semibold text-primary mt-1">{selectedOrder.city}</div>
              </div>
            </div>

            {/* Line items list */}
            <div>
              <span className="text-[11px] text-muted-foreground uppercase font-bold block mb-2">Ordered Items</span>
              <div className="divide-y divide-border/60 border border-border rounded-xl overflow-hidden">
                {(selectedOrder.items || []).map((item, idx) => (
                  <div key={idx} className="p-3 bg-card flex justify-between items-center">
                    <div>
                      <div className="font-bold text-foreground">{item.name}</div>
                      <div className="text-[11px] text-muted-foreground">
                        Qty: {item.quantity} × Rs. {Number(item.unit_price_pkr).toLocaleString()}
                      </div>
                    </div>
                    <div className="font-bold text-primary">
                      Rs. {Number(item.total_price_pkr).toLocaleString()}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Status Transition Control */}
            <div className="bg-card p-4 rounded-xl border border-border flex flex-col gap-2">
              <span className="text-[11px] text-muted-foreground uppercase font-bold">Fulfilment Pipeline Step</span>
              <div className="flex items-center gap-2">
                <span className="text-[12px] text-muted-foreground">Current Status:</span>
                <span className="font-bold capitalize text-primary">{selectedOrder.status}</span>
              </div>

              {ALLOWED_STATUS_TRANSITIONS[selectedOrder.status]?.length > 0 ? (
                <div className="flex flex-wrap items-center gap-2 pt-2">
                  <span className="text-[12px] text-muted-foreground">Advance to:</span>
                  {ALLOWED_STATUS_TRANSITIONS[selectedOrder.status].map((target) => (
                    <button
                      key={target}
                      onClick={() => handleTransitionStatus(selectedOrder.id, target)}
                      disabled={actionLoading}
                      className="bg-primary hover:bg-primary/90 text-primary-foreground px-3 py-1 rounded-lg text-[12px] font-bold capitalize transition-all"
                    >
                      Mark as {target}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-muted-foreground italic">
                  This order has reached its final state ({selectedOrder.status}).
                </p>
              )}
            </div>

            <div className="flex justify-between items-center pt-2">
              <button
                onClick={() => handleViewInvoice(selectedOrder.id)}
                className="bg-muted hover:bg-muted text-secondary px-4 py-2 rounded-xl text-[12px] font-semibold flex items-center gap-1 border border-border"
              >
                <span className="material-symbols-outlined text-[16px]">receipt</span>
                <span>Generate Official Invoice</span>
              </button>
              <button
                onClick={() => setOrderDetailModalOpen(false)}
                className="bg-muted text-foreground px-4 py-2 rounded-xl font-semibold"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── MODAL: INVOICE VIEWER ─────────────────────────────────────────── */}
      {invoiceModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-card rounded-2xl max-w-3xl w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="bg-background px-6 py-3 flex items-center justify-between text-foreground">
              <span className="text-[13px] font-bold">Printable Tax Invoice Preview</span>
              <button onClick={() => setInvoiceModalOpen(false)} className="text-muted-foreground hover:text-foreground">
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              <iframe
                title="Invoice Document"
                srcDoc={invoiceHtml}
                className="w-full h-[650px] border-0"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
