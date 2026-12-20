import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  Download,
  ImagePlus,
  Layers,
  Pencil,
  Plus,
  Search,
  Upload,
} from 'lucide-react';
import { EmptyState, ErrorAlert, LoadingState, PageHeader } from '../../components/DataState';
import { Modal } from '../../components/Modal';
import { MoneyText } from '../../components/MoneyText';
import { foodTypeTone, StatusPill } from '../../components/StatusBadge';
import { api, ApiError, resolveAssetUrl, triggerBlobDownload } from '../../lib/api';
import {
  parseMenuImportText,
  parseRupeesToPaise,
  serializeCatalogToCsv,
  type ParsedMenuImportResult,
} from '../../lib/format';
import type {
  AddonRecord,
  CategoryRecord,
  FoodType,
  ProductItem,
  SyncMenuPayload,
  TaxCategoryWithRates,
} from '../../lib/types';

interface VariantDraft {
  name: string;
  priceRupees: string;
  skuSuffix: string;
  isDefault: boolean;
}

interface ComboItemDraft {
  componentProductId: string;
  quantity: number;
}

export function ProductsPage() {
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [categories, setCategories] = useState<CategoryRecord[]>([]);
  const [taxCategories, setTaxCategories] = useState<TaxCategoryWithRates[]>([]);
  const [addons, setAddons] = useState<AddonRecord[]>([]);
  const [snapshot, setSnapshot] = useState<SyncMenuPayload | null>(null);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [foodFilter, setFoodFilter] = useState('');
  const [showInactive, setShowInactive] = useState(true);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  // Create/Edit Product Modal
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductItem | null>(null);
  const [formCategoryId, setFormCategoryId] = useState('');
  const [formSku, setFormSku] = useState('');
  const [formName, setFormName] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formPriceRupees, setFormPriceRupees] = useState('');
  const [formTaxCatId, setFormTaxCatId] = useState('');
  const [formHsn, setFormHsn] = useState('');
  const [formFoodType, setFormFoodType] = useState<FoodType>('NON_VEG');
  const [formIsAvailable, setFormIsAvailable] = useState(true);
  const [formIsActive, setFormIsActive] = useState(true);
  const [formIsCombo, setFormIsCombo] = useState(false);
  const [formAddonIds, setFormAddonIds] = useState<string[]>([]);
  const [formVariants, setFormVariants] = useState<VariantDraft[]>([]);
  const [formComboItems, setFormComboItems] = useState<ComboItemDraft[]>([]);
  const [savingProduct, setSavingProduct] = useState(false);
  const [productFormError, setProductFormError] = useState<string | null>(null);

  // Add Variant Modal (on existing product)
  const [variantTarget, setVariantTarget] = useState<ProductItem | null>(null);
  const [newVariantName, setNewVariantName] = useState('');
  const [newVariantPriceRupees, setNewVariantPriceRupees] = useState('');
  const [newVariantSuffix, setNewVariantSuffix] = useState('');
  const [newVariantDefault, setNewVariantDefault] = useState(false);
  const [savingVariant, setSavingVariant] = useState(false);

  // Add-on / Dip Modal
  const [addonModalOpen, setAddonModalOpen] = useState(false);
  const [addonName, setAddonName] = useState('');
  const [addonType, setAddonType] = useState<'DIP' | 'TOPPING' | 'MODIFIER'>('DIP');
  const [addonPriceRupees, setAddonPriceRupees] = useState('');
  const [addonTaxCatId, setAddonTaxCatId] = useState('');
  const [savingAddon, setSavingAddon] = useState(false);
  const [addonError, setAddonError] = useState<string | null>(null);

  // Bulk Import Modal
  const [importOpen, setImportOpen] = useState(false);
  const [importFormat, setImportFormat] = useState<'json' | 'csv'>('json');
  const [importText, setImportText] = useState('');
  const [parsedImport, setParsedImport] = useState<ParsedMenuImportResult | null>(null);
  const [importParseError, setImportParseError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [prodList, catList, taxList, addonList, snap] = await Promise.all([
        api.products.list(),
        api.categories.list(),
        api.gst.taxCategories(),
        api.addons.list(),
        api.products.snapshot(),
      ]);
      setProducts(prodList);
      setCategories(catList);
      setTaxCategories(taxList);
      setAddons(addonList);
      setSnapshot(snap);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load product catalog.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const catNameById = useMemo(
    () => new Map(categories.map((c) => [c.id, c.name])),
    [categories],
  );
  const comboMap = useMemo(() => {
    const map = new Map<string, SyncMenuPayload['combos'][number]>();
    for (const c of snapshot?.combos ?? []) {
      map.set(c.productId, c);
    }
    return map;
  }, [snapshot]);
  const productNameById = useMemo(
    () => new Map(products.map((p) => [p.id, p.name])),
    [products],
  );

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (!showInactive && !p.isActive) return false;
      if (categoryFilter && p.categoryId !== categoryFilter) return false;
      if (foodFilter && p.foodType !== foodFilter) return false;
      if (
        q &&
        !p.name.toLowerCase().includes(q) &&
        !(p.sku ?? '').toLowerCase().includes(q) &&
        !p.hsnSacCode.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [products, search, categoryFilter, foodFilter, showInactive]);

  function openCreateProduct() {
    setEditingProduct(null);
    setFormCategoryId(categories[0]?.id ?? '');
    setFormSku('');
    setFormName('');
    setFormDescription('');
    setFormPriceRupees('');
    const defaultTax = taxCategories[0];
    setFormTaxCatId(defaultTax?.id ?? '');
    setFormHsn(defaultTax?.hsnSacCode ?? '996331');
    setFormFoodType('NON_VEG');
    setFormIsAvailable(true);
    setFormIsActive(true);
    setFormIsCombo(false);
    setFormAddonIds([]);
    setFormVariants([]);
    setFormComboItems([]);
    setProductFormError(null);
    setProductModalOpen(true);
  }

  function openEditProduct(p: ProductItem) {
    setEditingProduct(p);
    setFormCategoryId(p.categoryId);
    setFormSku(p.sku ?? '');
    setFormName(p.name);
    setFormDescription(p.description ?? '');
    setFormPriceRupees((p.basePricePaise / 100).toFixed(2));
    setFormTaxCatId(p.taxCategoryId);
    setFormHsn(p.hsnSacCode);
    setFormFoodType(p.foodType);
    setFormIsAvailable(p.isAvailable);
    setFormIsActive(p.isActive);
    setFormIsCombo(p.isCombo);
    setFormAddonIds(p.addonIds);
    setFormVariants([]);
    setFormComboItems([]);
    setProductFormError(null);
    setProductModalOpen(true);
  }

  async function saveProduct(e: FormEvent) {
    e.preventDefault();
    setProductFormError(null);

    if (!formCategoryId) {
      setProductFormError('Select a category first (create one in Categories if needed).');
      return;
    }
    if (!formTaxCatId) {
      setProductFormError('Select a GST tax category.');
      return;
    }

    setSavingProduct(true);
    try {
      if (editingProduct) {
        await api.products.update(editingProduct.id, {
          categoryId: formCategoryId,
          sku: formSku.trim() || null,
          name: formName.trim(),
          description: formDescription.trim() || null,
          taxCategoryId: formTaxCatId,
          hsnSacCode: formHsn.trim(),
          foodType: formFoodType,
          isAvailable: formIsAvailable,
          isActive: formIsActive,
          addonIds: formAddonIds,
        });
        setSuccessNotice(`Updated "${formName.trim()}" and queued MENU_SYNC.`);
      } else {
        let basePricePaise: number;
        try {
          basePricePaise = parseRupeesToPaise(formPriceRupees);
        } catch {
          setProductFormError('Enter a valid base price in INR (e.g. 180.00).');
          setSavingProduct(false);
          return;
        }
        const variants = formVariants
          .filter((v) => v.name.trim())
          .map((v) => ({
            name: v.name.trim(),
            pricePaise: parseRupeesToPaise(v.priceRupees || formPriceRupees),
            skuSuffix: v.skuSuffix.trim() || undefined,
            isDefault: v.isDefault,
          }));
        const comboItems = formIsCombo
          ? formComboItems
              .filter((ci) => ci.componentProductId && ci.quantity > 0)
              .map((ci) => ({
                componentProductId: ci.componentProductId,
                quantity: ci.quantity,
              }))
          : undefined;

        await api.products.create({
          categoryId: formCategoryId,
          sku: formSku.trim() || undefined,
          name: formName.trim(),
          description: formDescription.trim() || undefined,
          basePricePaise,
          taxCategoryId: formTaxCatId,
          hsnSacCode: formHsn.trim() || undefined,
          foodType: formFoodType,
          isAvailable: formIsAvailable,
          isCombo: formIsCombo,
          variants: variants.length > 0 ? variants : undefined,
          addonIds: formAddonIds,
          comboItems,
        });
        setSuccessNotice(`Created "${formName.trim()}" and published new menu version.`);
      }
      setProductModalOpen(false);
      await load();
    } catch (err) {
      setProductFormError(err instanceof ApiError ? err.message : 'Failed to save product.');
    } finally {
      setSavingProduct(false);
    }
  }

  async function toggleAvailability(p: ProductItem) {
    setError(null);
    try {
      await api.products.update(p.id, { isAvailable: !p.isAvailable });
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to toggle availability.');
    }
  }

  async function toggleActive(p: ProductItem) {
    setError(null);
    try {
      await api.products.update(p.id, { isActive: !p.isActive });
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update product status.');
    }
  }

  async function handleImageUpload(productId: string, e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    try {
      await api.products.uploadImage(productId, file);
      setSuccessNotice('Product image uploaded and synced to menu snapshot.');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to upload product image.');
    }
  }

  async function handleAddVariant(e: FormEvent) {
    e.preventDefault();
    if (!variantTarget) return;
    setSavingVariant(true);
    setError(null);
    try {
      const pricePaise = parseRupeesToPaise(newVariantPriceRupees);
      await api.products.addVariant(variantTarget.id, {
        name: newVariantName.trim(),
        pricePaise,
        skuSuffix: newVariantSuffix.trim() || undefined,
        isDefault: newVariantDefault,
      });
      setVariantTarget(null);
      setNewVariantName('');
      setNewVariantPriceRupees('');
      setNewVariantSuffix('');
      setNewVariantDefault(false);
      setSuccessNotice('Added portion/variant and published menu update.');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to add variant.');
    } finally {
      setSavingVariant(false);
    }
  }

  async function handleCreateAddon(e: FormEvent) {
    e.preventDefault();
    setAddonError(null);
    setSavingAddon(true);
    try {
      const pricePaise = parseRupeesToPaise(addonPriceRupees);
      await api.addons.create({
        name: addonName.trim(),
        addonType,
        pricePaise,
        taxCategoryId: addonTaxCatId || taxCategories[0]?.id || '',
      });
      setAddonName('');
      setAddonPriceRupees('');
      setSuccessNotice('Add-on / Dip created and published to menu.');
      await load();
    } catch (err) {
      setAddonError(err instanceof ApiError ? err.message : 'Failed to create add-on.');
    } finally {
      setSavingAddon(false);
    }
  }

  async function handleExportCatalog(fmt: 'json' | 'csv') {
    setError(null);
    try {
      const data = await api.products.exportCatalog();
      if (fmt === 'json') {
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        triggerBlobDownload(blob, `bangin-menu-v${data.menuVersion}.json`);
      } else {
        const csv = serializeCatalogToCsv(data);
        const blob = new Blob([csv], { type: 'text/csv; charset=utf-8' });
        triggerBlobDownload(blob, `bangin-menu-v${data.menuVersion}.csv`);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to export menu catalog.');
    }
  }

  function handleImportTextChange(text: string, fmt: 'json' | 'csv') {
    setImportText(text);
    setImportParseError(null);
    if (!text.trim()) {
      setParsedImport(null);
      return;
    }
    try {
      const parsed = parseMenuImportText(text, fmt);
      setParsedImport(parsed);
    } catch (err) {
      setParsedImport(null);
      setImportParseError(err instanceof Error ? err.message : 'Could not parse import file.');
    }
  }

  async function handleImportFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const fmt: 'json' | 'csv' = file.name.toLowerCase().endsWith('.csv') ? 'csv' : 'json';
    setImportFormat(fmt);
    const text = await file.text();
    handleImportTextChange(text, fmt);
  }

  async function submitImport() {
    if (!parsedImport || parsedImport.payload.products.length === 0) return;
    setImporting(true);
    setImportParseError(null);
    try {
      const res = await api.products.importCatalog(parsedImport.payload);
      setImportOpen(false);
      setImportText('');
      setParsedImport(null);
      setSuccessNotice(
        `Imported +${res.createdCategories} categories and +${res.createdProducts} products (Menu v${res.menuVersion}).`,
      );
      await load();
    } catch (err) {
      setImportParseError(err instanceof ApiError ? err.message : 'Bulk import failed.');
    } finally {
      setImporting(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Products, Variants, Add-ons & Combos"
        description={`Dynamic catalog management (Menu v${snapshot?.menuVersion ?? '—'}). All price changes are tracked separately in Pricing.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setAddonTaxCatId(taxCategories[0]?.id ?? '');
                setAddonError(null);
                setAddonModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#46536A] bg-[#252F43] px-3 py-1.5 text-xs font-semibold text-[#F2F5FC] hover:bg-[#293750]"
            >
              <Layers className="h-3.5 w-3.5" />
              Add-ons &amp; Dips ({addons.length})
            </button>
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#46536A] bg-[#252F43] px-3 py-1.5 text-xs font-semibold text-[#F2F5FC] hover:bg-[#293750]"
            >
              <Upload className="h-3.5 w-3.5" />
              Import JSON/CSV
            </button>
            <button
              type="button"
              onClick={() => void handleExportCatalog('json')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#46536A] bg-[#252F43] px-3 py-1.5 text-xs font-semibold text-[#F2F5FC] hover:bg-[#293750]"
            >
              <Download className="h-3.5 w-3.5" />
              Export JSON
            </button>
            <button
              type="button"
              onClick={() => void handleExportCatalog('csv')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#46536A] bg-[#252F43] px-3 py-1.5 text-xs font-semibold text-[#F2F5FC] hover:bg-[#293750]"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={openCreateProduct}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#E7BB58] px-3.5 py-1.5 text-xs font-semibold text-[#0B1220] hover:bg-[#ECC66E]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Product
            </button>
          </div>
        }
      />

      {successNotice && (
        <div className="mb-4 rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-4 py-2.5 text-xs font-medium text-emerald-300">
          {successNotice}
        </div>
      )}
      {error && (
        <div className="mb-4">
          <ErrorAlert message={error} onRetry={() => void load()} />
        </div>
      )}

      {/* Filter Bar */}
      <div className="mb-6 grid gap-3 rounded-xl border border-[#344158] bg-[#1A2539] p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="relative">
          <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[#8295C1]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, SKU, HSN..."
            className="w-full rounded-lg border border-[#46536A] bg-[#293750] py-2 pr-3 pl-9 text-xs text-[#F2F5FC] placeholder:text-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          aria-label="Filter by category"
          className="rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-xs text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
        >
          <option value="">All Categories</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select
          value={foodFilter}
          onChange={(e) => setFoodFilter(e.target.value)}
          aria-label="Filter by food type"
          className="rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-xs text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
        >
          <option value="">All Food Types</option>
          <option value="VEG">VEG</option>
          <option value="NON_VEG">NON_VEG</option>
          <option value="EGGETARIAN">EGGETARIAN</option>
          <option value="BEVERAGE">BEVERAGE</option>
        </select>
        <label className="flex items-center gap-2 text-xs font-medium text-[#B8C4D9]">
          <input
            type="checkbox"
            checked={showInactive}
            onChange={(e) => setShowInactive(e.target.checked)}
            className="rounded border-[#46536A]"
          />
          Include deactivated products
        </label>
      </div>

      {loading ? (
        <LoadingState label="Loading menu products..." />
      ) : filteredProducts.length === 0 ? (
        <EmptyState
          title="No products match your filters"
          description="Add menu items manually or import from a verified Bangin' JSON/CSV menu template."
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-[#344158] bg-[#1A2539]">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#344158] bg-[#202B40] text-xs font-semibold text-[#B8C4D9]">
                <tr>
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Type / HSN</th>
                  <th className="px-4 py-3 text-right">Base Price</th>
                  <th className="px-4 py-3">Variants &amp; Combos</th>
                  <th className="px-4 py-3">Availability</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#344158] text-xs">
                {filteredProducts.map((p) => {
                  const imgSrc = resolveAssetUrl(p.imageUrl);
                  const combo = comboMap.get(p.id);
                  return (
                    <tr
                      key={p.id}
                      className={`transition-colors hover:bg-[#202B40] ${!p.isActive ? 'opacity-65' : ''}`}
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          {imgSrc ? (
                            <img
                              src={imgSrc}
                              alt={p.name}
                              className="h-10 w-10 rounded-lg border border-[#344158] object-cover"
                            />
                          ) : (
                            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-dashed border-[#46536A] bg-[#35425A] text-[10px] font-semibold text-[#B8C4D9]">
                              IMG
                            </div>
                          )}
                          <div>
                            <div className="font-semibold text-[#F2F5FC]">
                              {p.name}
                              {p.isCombo && (
                                <span className="ml-1.5 rounded border border-[#E7BB58]/35 bg-[#E7BB58]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#E7BB58]">
                                  COMBO
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#8295C1]">
                              {p.sku ? `SKU: ${p.sku}` : 'No SKU'}
                              {!p.isActive && ' · DEACTIVATED'}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-[#B8C4D9]">
                        {catNameById.get(p.categoryId) ?? '—'}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col gap-1">
                          <StatusPill tone={foodTypeTone(p.foodType)}>{p.foodType}</StatusPill>
                          <span className="font-mono text-[11px] text-[#8295C1]">
                            HSN {p.hsnSacCode}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-[#E7BB58]">
                        <MoneyText paise={p.basePricePaise} />
                      </td>
                      <td className="px-4 py-3">
                        {p.variants.length > 0 && (
                          <div className="space-y-0.5">
                            {p.variants.map((v) => (
                              <div key={v.id} className="text-[11px] text-[#B8C4D9]">
                                {v.name}: <MoneyText paise={v.pricePaise} className="font-medium text-[#F2F5FC]" />
                              </div>
                            ))}
                          </div>
                        )}
                        {combo && combo.items.length > 0 && (
                          <div className="mt-1 text-[11px] text-[#8295C1]">
                            Bundle:{' '}
                            {combo.items
                              .map(
                                (ci) =>
                                  `${ci.quantity}x ${productNameById.get(ci.componentProductId) ?? 'Item'}`,
                              )
                              .join(', ')}
                          </div>
                        )}
                        {p.addonIds.length > 0 && (
                          <div className="mt-0.5 text-[11px] text-[#8295C1]">
                            {p.addonIds.length} add-on(s) linked
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col gap-1.5">
                          <button
                            type="button"
                            onClick={() => void toggleAvailability(p)}
                            className={`w-fit rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                              p.isAvailable
                                ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                                : 'border-[#E7BB58]/35 bg-[#E7BB58]/15 text-[#E7BB58]'
                            }`}
                          >
                            {p.isAvailable ? 'Available' : 'Out of Stock'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void toggleActive(p)}
                            className="w-fit text-[11px] font-medium text-[#8295C1] underline hover:text-[#F2F5FC]"
                          >
                            {p.isActive ? 'Deactivate' : 'Reactivate'}
                          </button>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <label
                            title="Upload Product Image"
                            className="cursor-pointer rounded-lg border border-[#46536A] bg-[#252F43] p-1.5 text-[#B8C4D9] hover:bg-[#293750] hover:text-[#F2F5FC]"
                          >
                            <ImagePlus className="h-3.5 w-3.5" />
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              className="hidden"
                              onChange={(e) => void handleImageUpload(p.id, e)}
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => setVariantTarget(p)}
                            className="rounded-lg border border-[#46536A] bg-[#252F43] px-2 py-1 text-[11px] font-medium text-[#F2F5FC] hover:bg-[#293750]"
                          >
                            +Variant
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditProduct(p)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#46536A] bg-[#252F43] px-2 py-1 text-[11px] font-medium text-[#F2F5FC] hover:bg-[#293750]"
                          >
                            <Pencil className="h-3 w-3" />
                            Edit
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create / Edit Product Modal */}
      <Modal
        open={productModalOpen}
        onClose={() => setProductModalOpen(false)}
        title={editingProduct ? `Edit Product — ${editingProduct.name}` : 'Create Product'}
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={saveProduct} className="space-y-4 text-xs">
          {productFormError && <ErrorAlert message={productFormError} />}

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-semibold text-[#B8C4D9]">Product Name</label>
              <input
                type="text"
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
                required
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-[#B8C4D9]">Category</label>
              <select
                value={formCategoryId}
                onChange={(e) => setFormCategoryId(e.target.value)}
                className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
                required
              >
                <option value="">Select category...</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block font-semibold text-[#B8C4D9]">SKU (optional)</label>
              <input
                type="text"
                value={formSku}
                onChange={(e) => setFormSku(e.target.value)}
                className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-[#B8C4D9]">Food Type</label>
              <select
                value={formFoodType}
                onChange={(e) => setFormFoodType(e.target.value as FoodType)}
                className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
              >
                <option value="NON_VEG">NON_VEG</option>
                <option value="VEG">VEG</option>
                <option value="EGGETARIAN">EGGETARIAN</option>
                <option value="BEVERAGE">BEVERAGE</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-semibold text-[#B8C4D9]">
                Base Price (INR)
              </label>
              {editingProduct ? (
                <div className="rounded-lg border border-[#344158] bg-[#202B40] px-3 py-2 text-[#B8C4D9]">
                  <MoneyText paise={editingProduct.basePricePaise} className="font-semibold text-[#E7BB58]" />{' '}
                  <Link to="/pricing" className="ml-1 text-[#E7BB58] underline">
                    Change in Pricing
                  </Link>
                </div>
              ) : (
                <input
                  type="text"
                  value={formPriceRupees}
                  onChange={(e) => setFormPriceRupees(e.target.value)}
                  placeholder="180.00"
                  className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] placeholder:text-[#8295C1] tabular-nums focus:border-[#E7BB58] focus:outline-none"
                  required
                />
              )}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-semibold text-[#B8C4D9]">Tax Category</label>
              <select
                value={formTaxCatId}
                onChange={(e) => {
                  const id = e.target.value;
                  setFormTaxCatId(id);
                  const found = taxCategories.find((t) => t.id === id);
                  if (found) setFormHsn(found.hsnSacCode);
                }}
                className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
                required
              >
                <option value="">Select GST category...</option>
                {taxCategories.map((tc) => (
                  <option key={tc.id} value={tc.id}>
                    {tc.name} (HSN {tc.hsnSacCode})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-semibold text-[#B8C4D9]">HSN / SAC Code</label>
              <input
                type="text"
                value={formHsn}
                onChange={(e) => setFormHsn(e.target.value)}
                className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 font-mono text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">Description</label>
            <textarea
              value={formDescription}
              onChange={(e) => setFormDescription(e.target.value)}
              rows={2}
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
            />
          </div>

          {/* Linked Add-ons / Dips */}
          {addons.length > 0 && (
            <div>
              <div className="mb-1.5 font-semibold text-[#B8C4D9]">
                Linked Add-ons / Dips
              </div>
              <div className="flex flex-wrap gap-2 rounded-lg border border-[#344158] bg-[#202B40] p-2.5">
                {addons.map((a) => {
                  const checked = formAddonIds.includes(a.id);
                  return (
                    <label
                      key={a.id}
                      className="flex cursor-pointer items-center gap-1.5 rounded border border-[#46536A] bg-[#252F43] px-2 py-1 text-[#F2F5FC]"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setFormAddonIds((prev) =>
                            checked ? prev.filter((id) => id !== a.id) : [...prev, a.id],
                          )
                        }
                      />
                      <span>
                        {a.name} (<MoneyText paise={a.pricePaise} className="text-[#E7BB58]" />)
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {/* Create-only: Variants & Combos */}
          {!editingProduct && (
            <div className="space-y-3 rounded-lg border border-[#344158] bg-[#202B40] p-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#F2F5FC]">
                  Portion Variants (e.g. Medium / Large)
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setFormVariants((prev) => [
                      ...prev,
                      { name: '', priceRupees: '', skuSuffix: '', isDefault: prev.length === 0 },
                    ])
                  }
                  className="rounded border border-[#46536A] bg-[#252F43] px-2 py-1 text-[11px] font-semibold text-[#F2F5FC] hover:bg-[#293750]"
                >
                  + Add Variant Row
                </button>
              </div>
              {formVariants.map((v, idx) => (
                <div key={idx} className="grid grid-cols-4 gap-2">
                  <input
                    placeholder="Medium"
                    value={v.name}
                    onChange={(e) =>
                      setFormVariants((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, name: e.target.value } : row)),
                      )
                    }
                    className="rounded border border-[#46536A] bg-[#293750] px-2 py-1.5 text-[#F2F5FC] placeholder:text-[#8295C1]"
                  />
                  <input
                    placeholder="Price (INR)"
                    value={v.priceRupees}
                    onChange={(e) =>
                      setFormVariants((prev) =>
                        prev.map((row, i) =>
                          i === idx ? { ...row, priceRupees: e.target.value } : row,
                        ),
                      )
                    }
                    className="rounded border border-[#46536A] bg-[#293750] px-2 py-1.5 text-[#F2F5FC] placeholder:text-[#8295C1] tabular-nums"
                  />
                  <input
                    placeholder="SKU Suffix (M)"
                    value={v.skuSuffix}
                    onChange={(e) =>
                      setFormVariants((prev) =>
                        prev.map((row, i) =>
                          i === idx ? { ...row, skuSuffix: e.target.value } : row,
                        ),
                      )
                    }
                    className="rounded border border-[#46536A] bg-[#293750] px-2 py-1.5 text-[#F2F5FC] placeholder:text-[#8295C1]"
                  />
                  <label className="flex items-center gap-1 text-[11px] text-[#B8C4D9]">
                    <input
                      type="checkbox"
                      checked={v.isDefault}
                      onChange={(e) =>
                        setFormVariants((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, isDefault: e.target.checked } : row,
                          ),
                        )
                      }
                    />
                    Default
                  </label>
                </div>
              ))}

              <div className="border-t border-[#344158] pt-2">
                <label className="flex items-center gap-2 font-semibold text-[#F2F5FC]">
                  <input
                    type="checkbox"
                    checked={formIsCombo}
                    onChange={(e) => setFormIsCombo(e.target.checked)}
                  />
                  This item is a Combo / Bucket Meal
                </label>
                {formIsCombo && (
                  <div className="mt-2 space-y-2">
                    <button
                      type="button"
                      onClick={() =>
                        setFormComboItems((prev) => [
                          ...prev,
                          { componentProductId: products[0]?.id ?? '', quantity: 1 },
                        ])
                      }
                      className="rounded border border-[#46536A] bg-[#252F43] px-2 py-1 text-[11px] font-semibold text-[#F2F5FC] hover:bg-[#293750]"
                    >
                      + Add Combo Component
                    </button>
                    {formComboItems.map((ci, idx) => (
                      <div key={idx} className="grid grid-cols-3 gap-2">
                        <select
                          value={ci.componentProductId}
                          onChange={(e) =>
                            setFormComboItems((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, componentProductId: e.target.value } : row,
                              ),
                            )
                          }
                          className="col-span-2 rounded border border-[#46536A] bg-[#293750] px-2 py-1.5 text-[#F2F5FC]"
                        >
                          {products.map((prod) => (
                            <option key={prod.id} value={prod.id}>
                              {prod.name}
                            </option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min={1}
                          value={ci.quantity}
                          onChange={(e) =>
                            setFormComboItems((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, quantity: Number(e.target.value) || 1 } : row,
                              ),
                            )
                          }
                          className="rounded border border-[#46536A] bg-[#293750] px-2 py-1.5 text-[#F2F5FC]"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2 font-medium text-[#B8C4D9]">
              <input
                type="checkbox"
                checked={formIsAvailable}
                onChange={(e) => setFormIsAvailable(e.target.checked)}
              />
              Available for ordering on POS
            </label>
            {editingProduct && (
              <label className="flex items-center gap-2 font-medium text-[#B8C4D9]">
                <input
                  type="checkbox"
                  checked={formIsActive}
                  onChange={(e) => setFormIsActive(e.target.checked)}
                />
                Product Active
              </label>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setProductModalOpen(false)}
              className="rounded-lg border border-[#46536A] bg-[#252F43] px-4 py-2 font-semibold text-[#F2F5FC] hover:bg-[#293750]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingProduct}
              className="rounded-lg bg-[#E7BB58] px-4 py-2 font-semibold text-[#0B1220] hover:bg-[#ECC66E] disabled:opacity-50"
            >
              {savingProduct ? 'Saving...' : editingProduct ? 'Save Changes' : 'Create Product'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Add Variant Modal */}
      <Modal
        open={variantTarget !== null}
        onClose={() => setVariantTarget(null)}
        title={variantTarget ? `Add Variant — ${variantTarget.name}` : 'Add Variant'}
      >
        <form onSubmit={handleAddVariant} className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">Variant / Portion Name</label>
            <input
              type="text"
              value={newVariantName}
              onChange={(e) => setNewVariantName(e.target.value)}
              placeholder="Large"
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] placeholder:text-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
              required
            />
          </div>
          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">Price (INR)</label>
            <input
              type="text"
              value={newVariantPriceRupees}
              onChange={(e) => setNewVariantPriceRupees(e.target.value)}
              placeholder="250.00"
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] placeholder:text-[#8295C1] tabular-nums focus:border-[#E7BB58] focus:outline-none"
              required
            />
          </div>
          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">SKU Suffix</label>
            <input
              type="text"
              value={newVariantSuffix}
              onChange={(e) => setNewVariantSuffix(e.target.value)}
              placeholder="L"
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] placeholder:text-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
            />
          </div>
          <label className="flex items-center gap-2 font-medium text-[#B8C4D9]">
            <input
              type="checkbox"
              checked={newVariantDefault}
              onChange={(e) => setNewVariantDefault(e.target.checked)}
            />
            Mark as default variant
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setVariantTarget(null)}
              className="rounded-lg border border-[#46536A] bg-[#252F43] px-4 py-2 font-semibold text-[#F2F5FC] hover:bg-[#293750]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingVariant}
              className="rounded-lg bg-[#E7BB58] px-4 py-2 font-semibold text-[#0B1220] hover:bg-[#ECC66E]"
            >
              {savingVariant ? 'Adding...' : 'Add Variant'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Add-ons / Dips Manager Modal */}
      <Modal
        open={addonModalOpen}
        onClose={() => setAddonModalOpen(false)}
        title="Add-ons, Dips & Modifiers"
        subtitle="Create dips or modifiers here and attach them to products."
      >
        <div className="space-y-4 text-xs">
          {addonError && <ErrorAlert message={addonError} />}

          <form onSubmit={handleCreateAddon} className="space-y-3 rounded-lg border border-[#344158] bg-[#202B40] p-3">
            <div className="font-semibold text-[#F2F5FC]">Create New Add-on / Dip</div>
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                type="text"
                value={addonName}
                onChange={(e) => setAddonName(e.target.value)}
                placeholder="Garlic Mayo Dip"
                className="rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] placeholder:text-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
                required
              />
              <select
                value={addonType}
                onChange={(e) => setAddonType(e.target.value as 'DIP' | 'TOPPING' | 'MODIFIER')}
                className="rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
              >
                <option value="DIP">DIP</option>
                <option value="TOPPING">TOPPING</option>
                <option value="MODIFIER">MODIFIER</option>
              </select>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                type="text"
                value={addonPriceRupees}
                onChange={(e) => setAddonPriceRupees(e.target.value)}
                placeholder="Price (INR, e.g. 20.00)"
                className="rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] placeholder:text-[#8295C1] tabular-nums focus:border-[#E7BB58] focus:outline-none"
                required
              />
              <select
                value={addonTaxCatId}
                onChange={(e) => setAddonTaxCatId(e.target.value)}
                className="rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
                required
              >
                {taxCategories.map((tc) => (
                  <option key={tc.id} value={tc.id}>
                    {tc.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingAddon}
                className="rounded-lg bg-[#E7BB58] px-3 py-1.5 font-semibold text-[#0B1220] hover:bg-[#ECC66E]"
              >
                {savingAddon ? 'Adding...' : 'Add Dip / Modifier'}
              </button>
            </div>
          </form>

          <div className="divide-y divide-[#344158] rounded-lg border border-[#344158] bg-[#202B40]">
            {addons.length === 0 ? (
              <div className="p-4 text-center text-[#8295C1]">No add-ons configured yet.</div>
            ) : (
              addons.map((a) => (
                <div key={a.id} className="flex items-center justify-between px-3 py-2">
                  <div>
                    <span className="font-semibold text-[#F2F5FC]">{a.name}</span>{' '}
                    <span className="rounded border border-[#46536A] bg-[#252F43] px-1.5 py-0.5 text-[10px] font-medium text-[#B8C4D9]">
                      {a.addonType}
                    </span>
                  </div>
                  <MoneyText paise={a.pricePaise} className="font-semibold text-[#E7BB58]" />
                </div>
              ))
            )}
          </div>
        </div>
      </Modal>

      {/* Bulk JSON/CSV Import Modal */}
      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Bulk Import Catalog (JSON / CSV)"
        maxWidthClass="max-w-2xl"
      >
        <div className="space-y-4 text-xs">
          <div className="rounded-lg border border-[#E7BB58]/35 bg-[#E7BB58]/15 p-3 text-[#F2F5FC]">
            <div className="font-semibold text-[#E7BB58]">
              Note for Bangin&apos; Menu Templates (JSON &amp; CSV):
            </div>
            <p className="mt-1 leading-relaxed text-[#B8C4D9]">
              Verified Bangin&apos; menu JSON templates only pre-populate items whose prices were
              confirmed (tax-inclusive 5% GST). CSV templates such as{' '}
              <code className="font-mono text-[#F2F5FC]">bangin-menu-unconfirmed-template.csv</code> contain{' '}
              <code className="font-mono text-[#F2F5FC]">#</code> comments and placeholder rows (
              <code className="font-mono text-[#F2F5FC]">UPDATE_FROM_FULL_MENU</code> or blank prices) which are
              automatically skipped until you enter verified rupee prices.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setImportFormat('json');
                  handleImportTextChange(importText, 'json');
                }}
                className={`rounded-lg px-3 py-1.5 font-semibold ${
                  importFormat === 'json'
                    ? 'bg-[#243E8C] text-[#F2F5FC]'
                    : 'bg-[#252F43] text-[#B8C4D9] hover:bg-[#293750]'
                }`}
              >
                JSON Format
              </button>
              <button
                type="button"
                onClick={() => {
                  setImportFormat('csv');
                  handleImportTextChange(importText, 'csv');
                }}
                className={`rounded-lg px-3 py-1.5 font-semibold ${
                  importFormat === 'csv'
                    ? 'bg-[#243E8C] text-[#F2F5FC]'
                    : 'bg-[#252F43] text-[#B8C4D9] hover:bg-[#293750]'
                }`}
              >
                CSV Format
              </button>
            </div>

            <label className="cursor-pointer rounded-lg border border-[#46536A] bg-[#252F43] px-3 py-1.5 font-semibold text-[#F2F5FC] hover:bg-[#293750]">
              Choose .json / .csv File
              <input
                type="file"
                accept=".json,.csv,application/json,text/csv"
                className="hidden"
                onChange={(e) => void handleImportFile(e)}
              />
            </label>
          </div>

          <textarea
            rows={8}
            value={importText}
            onChange={(e) => handleImportTextChange(e.target.value, importFormat)}
            placeholder={
              importFormat === 'json'
                ? 'Paste Bangin verified JSON ({ "categories": [...], "products": [...] })...'
                : 'categoryName,sku,name,foodType,priceRupees,description,hsnSacCode,isAvailable\nRolls,ROLL-01,Crispy Chicken Roll,NON_VEG,150.00,Fresh roll,996331,true'
            }
            className="w-full rounded-lg border border-[#46536A] bg-[#293750] p-3 font-mono text-[11px] text-[#F2F5FC] placeholder:text-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
          />

          {importParseError && <ErrorAlert message={importParseError} />}

          {parsedImport && (
            <div className="space-y-2 rounded-lg border border-[#344158] bg-[#202B40] p-3">
              <div className="font-semibold text-[#F2F5FC]">
                Ready to import: {parsedImport.payload.categories.length} category(s),{' '}
                {parsedImport.payload.products.length} product(s)
                {parsedImport.skippedRows > 0 && ` (${parsedImport.skippedRows} placeholder rows skipped)`}
              </div>
              {parsedImport.comments.map((c, i) => (
                <div key={i} className="text-[11px] text-[#B8C4D9]">
                  Template note: {c}
                </div>
              ))}
              {parsedImport.warnings.length > 0 && (
                <ul className="max-h-24 list-disc overflow-y-auto pl-4 text-[11px] text-[#E7BB58]">
                  {parsedImport.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setImportOpen(false)}
              className="rounded-lg border border-[#46536A] bg-[#252F43] px-4 py-2 font-semibold text-[#F2F5FC] hover:bg-[#293750]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!parsedImport || parsedImport.payload.products.length === 0 || importing}
              onClick={() => void submitImport()}
              className="rounded-lg bg-[#E7BB58] px-4 py-2 font-semibold text-[#0B1220] hover:bg-[#ECC66E] disabled:opacity-50"
            >
              {importing ? 'Importing...' : 'Run Bulk Import'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
