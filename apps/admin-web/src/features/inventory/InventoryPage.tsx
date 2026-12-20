import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, Plus, ShoppingCart, Sliders, Utensils } from 'lucide-react';
import { EmptyState, ErrorAlert, LoadingState, PageHeader } from '../../components/DataState';
import { Modal } from '../../components/Modal';
import { MoneyText } from '../../components/MoneyText';
import { StatusPill } from '../../components/StatusBadge';
import { api, ApiError } from '../../lib/api';
import { formatDateTime, parseRupeesToPaise, todayIsoDate } from '../../lib/format';
import type {
  IngredientRecord,
  InventoryUnit,
  ProductItem,
  RecipeRecord,
  StockMovementRecord,
  SupplierRecord,
} from '../../lib/types';

type InventoryTab = 'ingredients' | 'suppliers' | 'movements' | 'recipes';

export function InventoryPage() {
  const [tab, setTab] = useState<InventoryTab>('ingredients');
  const [ingredients, setIngredients] = useState<IngredientRecord[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [recipes, setRecipes] = useState<RecipeRecord[]>([]);
  const [movements, setMovements] = useState<StockMovementRecord[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Add Ingredient
  const [ingModalOpen, setIngModalOpen] = useState(false);
  const [ingName, setIngName] = useState('');
  const [ingUnit, setIngUnit] = useState<InventoryUnit>('KG');
  const [ingInitStock, setIngInitStock] = useState('0');
  const [ingReorder, setIngReorder] = useState('5');
  const [ingAvgCostRupees, setIngAvgCostRupees] = useState('0');

  // Add Supplier
  const [supModalOpen, setSupModalOpen] = useState(false);
  const [supName, setSupName] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supGstin, setSupGstin] = useState('');
  const [supAddress, setSupAddress] = useState('');

  // Purchase Entry
  const [purchModalOpen, setPurchModalOpen] = useState(false);
  const [purchSupplierId, setPurchSupplierId] = useState('');
  const [purchBillNo, setPurchBillNo] = useState('');
  const [purchDate, setPurchDate] = useState(todayIsoDate());
  const [purchNotes, setPurchNotes] = useState('');
  const [purchItems, setPurchItems] = useState<
    Array<{ ingredientId: string; quantity: string; unitCostRupees: string }>
  >([]);

  // Stock Adjustment / Wastage
  const [adjModalOpen, setAdjModalOpen] = useState(false);
  const [adjIngredientId, setAdjIngredientId] = useState('');
  const [adjType, setAdjType] = useState<'ADJUSTMENT' | 'WASTAGE'>('WASTAGE');
  const [adjDelta, setAdjDelta] = useState('');
  const [adjReason, setAdjReason] = useState('');

  // Recipe Builder
  const [recipeProductId, setRecipeProductId] = useState('');
  const [recipeVariantId, setRecipeVariantId] = useState('');
  const [recipeDraftItems, setRecipeDraftItems] = useState<
    Array<{ ingredientId: string; quantityPerSale: string; unit: InventoryUnit }>
  >([]);

  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ings, sups, recs, movs, prods] = await Promise.all([
        api.inventory.ingredients(),
        api.inventory.suppliers(),
        api.inventory.recipes(),
        api.inventory.movements(),
        api.products.list(),
      ]);
      setIngredients(ings);
      setSuppliers(sups);
      setRecipes(recs);
      setMovements(movs);
      setProducts(prods);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load inventory.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const ingMap = useMemo(
    () => new Map(ingredients.map((i) => [i.id, i])),
    [ingredients],
  );
  const prodMap = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products],
  );
  const lowStockCount = ingredients.filter((i) => i.isLowStock).length;

  const selectedRecipeProduct = products.find((p) => p.id === recipeProductId) ?? null;

  function loadProductRecipeIntoBuilder(productId: string) {
    setRecipeProductId(productId);
    setRecipeVariantId('');
    const existing = recipes.filter((r) => r.productId === productId);
    if (existing.length > 0) {
      setRecipeVariantId(existing[0].variantId ?? '');
      setRecipeDraftItems(
        existing.map((r) => ({
          ingredientId: r.ingredientId,
          quantityPerSale: String(Number(r.quantityPerSale)),
          unit: r.unit as InventoryUnit,
        })),
      );
    } else if (ingredients.length > 0) {
      setRecipeDraftItems([
        {
          ingredientId: ingredients[0].id,
          quantityPerSale: '0.1',
          unit: ingredients[0].unit as InventoryUnit,
        },
      ]);
    } else {
      setRecipeDraftItems([]);
    }
  }

  async function handleCreateIngredient(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await api.inventory.createIngredient({
        name: ingName.trim(),
        unit: ingUnit,
        initialStock: Number(ingInitStock) || 0,
        reorderLevel: Number(ingReorder) || 0,
        avgCostPaisePerUnit: parseRupeesToPaise(ingAvgCostRupees || '0'),
      });
      setIngModalOpen(false);
      setIngName('');
      setNotice(`Ingredient "${ingName.trim()}" added.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to add ingredient.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateSupplier(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await api.inventory.createSupplier({
        name: supName.trim(),
        phone: supPhone.trim() || undefined,
        gstin: supGstin.trim() || undefined,
        address: supAddress.trim() || undefined,
      });
      setSupModalOpen(false);
      setSupName('');
      setNotice(`Supplier "${supName.trim()}" created.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create supplier.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRecordPurchase(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const items = purchItems
        .filter((it) => it.ingredientId && Number(it.quantity) > 0)
        .map((it) => ({
          ingredientId: it.ingredientId,
          quantity: Number(it.quantity),
          unitCostPaise: parseRupeesToPaise(it.unitCostRupees),
        }));
      await api.inventory.recordPurchase({
        supplierId: purchSupplierId,
        billNumber: purchBillNo.trim(),
        purchaseDate: purchDate,
        notes: purchNotes.trim() || undefined,
        items,
      });
      setPurchModalOpen(false);
      setNotice(`Purchase Bill #${purchBillNo.trim()} recorded — stock & average cost updated.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to record purchase.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAdjustStock(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await api.inventory.adjustStock({
        ingredientId: adjIngredientId,
        quantityDelta: Number(adjDelta),
        movementType: adjType,
        reason: adjReason.trim(),
      });
      setAdjModalOpen(false);
      setAdjReason('');
      setNotice(`${adjType} recorded successfully.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to adjust stock.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveRecipe(e: FormEvent) {
    e.preventDefault();
    if (!recipeProductId) return;
    setSubmitting(true);
    setError(null);
    try {
      await api.inventory.setRecipe(recipeProductId, {
        variantId: recipeVariantId || null,
        items: recipeDraftItems
          .filter((r) => r.ingredientId && Number(r.quantityPerSale) > 0)
          .map((r) => ({
            ingredientId: r.ingredientId,
            quantityPerSale: Number(r.quantityPerSale),
            unit: r.unit,
          })),
      });
      setNotice('Recipe deduction rules saved.');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save recipe.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Inventory, Suppliers, Wastage & Recipes"
        description="Track raw ingredients, low-stock reorder alerts, purchases (auto-updating weighted average cost), wastage, and recipe deductions."
        actions={
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setAdjIngredientId(ingredients[0]?.id ?? '');
                setAdjDelta('1');
                setAdjReason('');
                setAdjModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#46536A] bg-[#252F43] px-3 py-1.5 text-xs font-semibold text-[#F2F5FC] hover:bg-[#293750]"
            >
              <Sliders className="h-3.5 w-3.5" />
              Adjust / Wastage
            </button>
            <button
              type="button"
              onClick={() => {
                setPurchSupplierId(suppliers[0]?.id ?? '');
                setPurchBillNo('');
                setPurchDate(todayIsoDate());
                setPurchNotes('');
                setPurchItems(
                  ingredients[0]
                    ? [{ ingredientId: ingredients[0].id, quantity: '1', unitCostRupees: '100.00' }]
                    : [],
                );
                setPurchModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#46536A] bg-[#252F43] px-3 py-1.5 text-xs font-semibold text-[#F2F5FC] hover:bg-[#293750]"
            >
              <ShoppingCart className="h-3.5 w-3.5" />
              Record Purchase
            </button>
            <button
              type="button"
              onClick={() => setSupModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#46536A] bg-[#252F43] px-3 py-1.5 text-xs font-semibold text-[#F2F5FC] hover:bg-[#293750]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Supplier
            </button>
            <button
              type="button"
              onClick={() => setIngModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#E7BB58] px-3.5 py-1.5 text-xs font-semibold text-[#0B1220] hover:bg-[#ECC66E]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Ingredient
            </button>
          </div>
        }
      />

      {lowStockCount > 0 && (
        <div className="mb-4 flex items-center gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/15 px-4 py-2.5 text-xs font-medium text-rose-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-300" />
          <span>
            <strong className="font-semibold text-rose-100">{lowStockCount} ingredient(s)</strong> are at or
            below their configured reorder level.
          </span>
        </div>
      )}

      {notice && (
        <div className="mb-4 rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-4 py-2.5 text-xs font-medium text-emerald-300">
          {notice}
        </div>
      )}
      {error && (
        <div className="mb-4">
          <ErrorAlert message={error} onRetry={() => void load()} />
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="mb-5 flex flex-wrap gap-2 border-b border-[#344158] pb-3">
        {(
          [
            ['ingredients', `Ingredients (${ingredients.length})`],
            ['suppliers', `Suppliers (${suppliers.length})`],
            ['movements', `Stock & Wastage Log (${movements.length})`],
            ['recipes', `Recipe Builder (${recipes.length})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              tab === key
                ? 'bg-[#243E8C] text-[#F2F5FC]'
                : 'border border-[#344158] bg-[#1A2539] text-[#B8C4D9] hover:bg-[#202B40] hover:text-[#F2F5FC]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <LoadingState label="Loading inventory data..." />
      ) : (
        <>
          {tab === 'ingredients' &&
            (ingredients.length === 0 ? (
              <EmptyState
                title="No ingredients configured"
                description="Add raw ingredients like chicken, oil, flour, or syrups to track stock and recipes."
              />
            ) : (
              <div className="overflow-hidden rounded-xl border border-[#344158] bg-[#1A2539]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#344158] bg-[#202B40] font-semibold text-[#B8C4D9]">
                    <tr>
                      <th className="px-4 py-3">Ingredient</th>
                      <th className="px-4 py-3">Unit</th>
                      <th className="px-4 py-3 text-right">Current Stock</th>
                      <th className="px-4 py-3 text-right">Reorder Level</th>
                      <th className="px-4 py-3 text-right">Avg Cost / Unit</th>
                      <th className="px-4 py-3">Stock Health</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#344158]">
                    {ingredients.map((ing) => (
                      <tr key={ing.id} className="hover:bg-[#202B40]">
                        <td className="px-4 py-3 font-semibold text-[#F2F5FC]">{ing.name}</td>
                        <td className="px-4 py-3 font-mono text-[#8295C1]">{ing.unit}</td>
                        <td className="tabular-nums px-4 py-3 text-right font-semibold text-[#F2F5FC]">
                          {ing.currentStockNum}
                        </td>
                        <td className="tabular-nums px-4 py-3 text-right text-[#B8C4D9]">
                          {ing.reorderLevelNum}
                        </td>
                        <td className="px-4 py-3 text-right text-[#E7BB58]">
                          <MoneyText paise={ing.avgCostPaisePerUnit} />
                        </td>
                        <td className="px-4 py-3">
                          {ing.isLowStock ? (
                            <StatusPill tone="rose">LOW STOCK</StatusPill>
                          ) : (
                            <StatusPill tone="emerald">Healthy</StatusPill>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}

          {tab === 'suppliers' &&
            (suppliers.length === 0 ? (
              <EmptyState
                title="No suppliers configured"
                description="Add your poultry, packaging, and dry goods vendors before recording purchases."
              />
            ) : (
              <div className="overflow-hidden rounded-xl border border-[#344158] bg-[#1A2539]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#344158] bg-[#202B40] font-semibold text-[#B8C4D9]">
                    <tr>
                      <th className="px-4 py-3">Supplier Name</th>
                      <th className="px-4 py-3">Phone</th>
                      <th className="px-4 py-3">GSTIN</th>
                      <th className="px-4 py-3">Address</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#344158]">
                    {suppliers.map((s) => (
                      <tr key={s.id} className="hover:bg-[#202B40]">
                        <td className="px-4 py-3 font-semibold text-[#F2F5FC]">{s.name}</td>
                        <td className="px-4 py-3 text-[#B8C4D9]">{s.phone ?? '—'}</td>
                        <td className="px-4 py-3 font-mono text-[#B8C4D9]">{s.gstin ?? '—'}</td>
                        <td className="px-4 py-3 text-[#8295C1]">{s.address ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}

          {tab === 'movements' &&
            (movements.length === 0 ? (
              <EmptyState
                title="No stock movements recorded"
                description="Purchases, sale deductions, manual adjustments, and wastage entries appear here."
              />
            ) : (
              <div className="overflow-hidden rounded-xl border border-[#344158] bg-[#1A2539]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#344158] bg-[#202B40] font-semibold text-[#B8C4D9]">
                    <tr>
                      <th className="px-4 py-3">Timestamp</th>
                      <th className="px-4 py-3">Ingredient</th>
                      <th className="px-4 py-3">Movement</th>
                      <th className="px-4 py-3 text-right">Quantity Delta</th>
                      <th className="px-4 py-3">Notes / Reference</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#344158]">
                    {movements.map((m) => {
                      const ing = ingMap.get(m.ingredientId);
                      const deltaNum = Number(m.quantityDelta);
                      return (
                        <tr key={m.id} className="hover:bg-[#202B40]">
                          <td className="px-4 py-3 text-[#8295C1]">
                            {formatDateTime(m.createdAt)}
                          </td>
                          <td className="px-4 py-3 font-semibold text-[#F2F5FC]">
                            {ing ? `${ing.name} (${ing.unit})` : m.ingredientId}
                          </td>
                          <td className="px-4 py-3">
                            <StatusPill
                              tone={
                                m.movementType === 'WASTAGE'
                                  ? 'rose'
                                  : m.movementType === 'PURCHASE'
                                    ? 'emerald'
                                    : 'slate'
                              }
                            >
                              {m.movementType}
                            </StatusPill>
                          </td>
                          <td
                            className={`tabular-nums px-4 py-3 text-right font-semibold ${
                              deltaNum < 0 ? 'text-rose-300' : 'text-emerald-300'
                            }`}
                          >
                            {deltaNum > 0 ? `+${deltaNum}` : deltaNum}
                          </td>
                          <td className="px-4 py-3 text-[#B8C4D9]">{m.notes ?? '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ))}

          {tab === 'recipes' && (
            <div className="grid gap-6 lg:grid-cols-2">
              <form
                onSubmit={handleSaveRecipe}
                className="space-y-4 rounded-xl border border-[#344158] bg-[#1A2539] p-5 text-xs"
              >
                <div className="flex items-center gap-2">
                  <Utensils className="h-4 w-4 text-[#E7BB58]" />
                  <h2 className="text-sm font-semibold text-[#F2F5FC]">
                    Configurable Recipe Builder
                  </h2>
                </div>
                <p className="text-[#8295C1]">
                  Map a product (and optional portion variant) to exact ingredient quantities
                  deducted automatically when synced POS invoices are ingested.
                </p>

                <div>
                  <label className="mb-1 block font-semibold text-[#B8C4D9]">Menu Product</label>
                  <select
                    value={recipeProductId}
                    onChange={(e) => loadProductRecipeIntoBuilder(e.target.value)}
                    className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
                    required
                  >
                    <option value="">Select product...</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                {selectedRecipeProduct && selectedRecipeProduct.variants.length > 0 && (
                  <div>
                    <label className="mb-1 block font-semibold text-[#B8C4D9]">
                      Variant (optional — leave blank for all variants)
                    </label>
                    <select
                      value={recipeVariantId}
                      onChange={(e) => setRecipeVariantId(e.target.value)}
                      className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
                    >
                      <option value="">All Variants / Base Product</option>
                      {selectedRecipeProduct.variants.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#B8C4D9]">Ingredient Deductions</span>
                    <button
                      type="button"
                      onClick={() =>
                        setRecipeDraftItems((prev) => [
                          ...prev,
                          {
                            ingredientId: ingredients[0]?.id ?? '',
                            quantityPerSale: '0.1',
                            unit: (ingredients[0]?.unit as InventoryUnit) ?? 'KG',
                          },
                        ])
                      }
                      className="rounded border border-[#46536A] bg-[#252F43] px-2.5 py-1 font-semibold text-[#F2F5FC] hover:bg-[#293750]"
                    >
                      + Add Ingredient Line
                    </button>
                  </div>
                  {recipeDraftItems.map((line, idx) => (
                    <div key={idx} className="grid grid-cols-3 gap-2">
                      <select
                        value={line.ingredientId}
                        onChange={(e) => {
                          const ing = ingMap.get(e.target.value);
                          setRecipeDraftItems((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? {
                                    ...row,
                                    ingredientId: e.target.value,
                                    unit: (ing?.unit as InventoryUnit) ?? row.unit,
                                  }
                                : row,
                            ),
                          );
                        }}
                        className="rounded border border-[#46536A] bg-[#293750] px-2 py-1.5 text-[#F2F5FC]"
                      >
                        {ingredients.map((ing) => (
                          <option key={ing.id} value={ing.id}>
                            {ing.name}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        step="0.0001"
                        min="0.0001"
                        value={line.quantityPerSale}
                        onChange={(e) =>
                          setRecipeDraftItems((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, quantityPerSale: e.target.value } : row,
                            ),
                          )
                        }
                        className="rounded border border-[#46536A] bg-[#293750] px-2 py-1.5 text-[#F2F5FC] tabular-nums"
                      />
                      <select
                        value={line.unit}
                        onChange={(e) =>
                          setRecipeDraftItems((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, unit: e.target.value as InventoryUnit } : row,
                            ),
                          )
                        }
                        className="rounded border border-[#46536A] bg-[#293750] px-2 py-1.5 text-[#F2F5FC]"
                      >
                        {(['KG', 'G', 'L', 'ML', 'PCS'] as const).map((u) => (
                          <option key={u} value={u}>
                            {u}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>

                <button
                  type="submit"
                  disabled={!recipeProductId || submitting}
                  className="rounded-lg bg-[#E7BB58] px-4 py-2 font-semibold text-[#0B1220] hover:bg-[#ECC66E] disabled:opacity-50"
                >
                  {submitting ? 'Saving Recipe...' : 'Save Recipe Mapping'}
                </button>
              </form>

              <div className="rounded-xl border border-[#344158] bg-[#1A2539] p-5 text-xs">
                <h3 className="mb-3 text-sm font-semibold text-[#F2F5FC]">
                  Configured Product Recipes ({recipes.length})
                </h3>
                {recipes.length === 0 ? (
                  <p className="text-[#8295C1]">No recipe deduction rules configured yet.</p>
                ) : (
                  <div className="divide-y divide-[#344158]">
                    {recipes.map((r) => {
                      const prod = prodMap.get(r.productId);
                      const ing = ingMap.get(r.ingredientId);
                      return (
                        <div key={r.id} className="flex items-center justify-between py-2.5">
                          <div>
                            <div className="font-semibold text-[#F2F5FC]">
                              {prod?.name ?? r.productId}
                            </div>
                            <div className="text-[11px] text-[#8295C1]">
                              Deducts: {ing?.name ?? r.ingredientId}
                            </div>
                          </div>
                          <span className="tabular-nums font-mono font-semibold text-[#E7BB58]">
                            {Number(r.quantityPerSale)} {r.unit}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* Add Ingredient Modal */}
      <Modal
        open={ingModalOpen}
        onClose={() => setIngModalOpen(false)}
        title="Add Raw Ingredient"
      >
        <form onSubmit={handleCreateIngredient} className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">Ingredient Name</label>
            <input
              type="text"
              value={ingName}
              onChange={(e) => setIngName(e.target.value)}
              placeholder="Boneless Chicken"
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] placeholder:text-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-semibold text-[#B8C4D9]">Unit</label>
              <select
                value={ingUnit}
                onChange={(e) => setIngUnit(e.target.value as InventoryUnit)}
                className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
              >
                <option value="KG">KG</option>
                <option value="G">G</option>
                <option value="L">L</option>
                <option value="ML">ML</option>
                <option value="PCS">PCS</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-semibold text-[#B8C4D9]">
                Avg Cost / Unit (INR)
              </label>
              <input
                type="text"
                value={ingAvgCostRupees}
                onChange={(e) => setIngAvgCostRupees(e.target.value)}
                className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] tabular-nums focus:border-[#E7BB58] focus:outline-none"
                required
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-semibold text-[#B8C4D9]">Initial Stock</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={ingInitStock}
                onChange={(e) => setIngInitStock(e.target.value)}
                className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] tabular-nums focus:border-[#E7BB58] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-[#B8C4D9]">Reorder Level</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={ingReorder}
                onChange={(e) => setIngReorder(e.target.value)}
                className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] tabular-nums focus:border-[#E7BB58] focus:outline-none"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setIngModalOpen(false)}
              className="rounded-lg border border-[#46536A] bg-[#252F43] px-4 py-2 font-semibold text-[#F2F5FC] hover:bg-[#293750]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-[#E7BB58] px-4 py-2 font-semibold text-[#0B1220] hover:bg-[#ECC66E]"
            >
              {submitting ? 'Saving...' : 'Save Ingredient'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Add Supplier Modal */}
      <Modal open={supModalOpen} onClose={() => setSupModalOpen(false)} title="Add Supplier">
        <form onSubmit={handleCreateSupplier} className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">Supplier Name</label>
            <input
              type="text"
              value={supName}
              onChange={(e) => setSupName(e.target.value)}
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-semibold text-[#B8C4D9]">Phone</label>
              <input
                type="text"
                value={supPhone}
                onChange={(e) => setSupPhone(e.target.value)}
                className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-[#B8C4D9]">GSTIN</label>
              <input
                type="text"
                value={supGstin}
                onChange={(e) => setSupGstin(e.target.value)}
                className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 font-mono text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">Address</label>
            <textarea
              value={supAddress}
              onChange={(e) => setSupAddress(e.target.value)}
              rows={2}
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setSupModalOpen(false)}
              className="rounded-lg border border-[#46536A] bg-[#252F43] px-4 py-2 font-semibold text-[#F2F5FC] hover:bg-[#293750]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-[#E7BB58] px-4 py-2 font-semibold text-[#0B1220] hover:bg-[#ECC66E]"
            >
              {submitting ? 'Saving...' : 'Save Supplier'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Record Purchase Modal */}
      <Modal
        open={purchModalOpen}
        onClose={() => setPurchModalOpen(false)}
        title="Record Raw Material Purchase"
        subtitle="Auto-increments ingredient stock and recomputes weighted average unit cost."
        maxWidthClass="max-w-xl"
      >
        <form onSubmit={handleRecordPurchase} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-semibold text-[#B8C4D9]">Supplier</label>
              <select
                value={purchSupplierId}
                onChange={(e) => setPurchSupplierId(e.target.value)}
                className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
                required
              >
                <option value="">Select supplier...</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-semibold text-[#B8C4D9]">Bill Number</label>
              <input
                type="text"
                value={purchBillNo}
                onChange={(e) => setPurchBillNo(e.target.value)}
                className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-semibold text-[#B8C4D9]">Purchase Date</label>
              <input
                type="date"
                value={purchDate}
                onChange={(e) => setPurchDate(e.target.value)}
                className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
                required
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-[#B8C4D9]">Notes</label>
              <input
                type="text"
                value={purchNotes}
                onChange={(e) => setPurchNotes(e.target.value)}
                className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-2 rounded-lg border border-[#344158] bg-[#202B40] p-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[#F2F5FC]">Purchase Line Items</span>
              <button
                type="button"
                onClick={() =>
                  setPurchItems((prev) => [
                    ...prev,
                    { ingredientId: ingredients[0]?.id ?? '', quantity: '1', unitCostRupees: '0' },
                  ])
                }
                className="rounded border border-[#46536A] bg-[#252F43] px-2 py-1 font-semibold text-[#F2F5FC] hover:bg-[#293750]"
              >
                + Add Line
              </button>
            </div>
            {purchItems.map((item, idx) => (
              <div key={idx} className="grid grid-cols-3 gap-2">
                <select
                  value={item.ingredientId}
                  onChange={(e) =>
                    setPurchItems((prev) =>
                      prev.map((row, i) =>
                        i === idx ? { ...row, ingredientId: e.target.value } : row,
                      ),
                    )
                  }
                  className="rounded border border-[#46536A] bg-[#293750] px-2 py-1.5 text-[#F2F5FC]"
                >
                  {ingredients.map((ing) => (
                    <option key={ing.id} value={ing.id}>
                      {ing.name} ({ing.unit})
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={item.quantity}
                  onChange={(e) =>
                    setPurchItems((prev) =>
                      prev.map((row, i) =>
                        i === idx ? { ...row, quantity: e.target.value } : row,
                      ),
                    )
                  }
                  placeholder="Qty"
                  className="rounded border border-[#46536A] bg-[#293750] px-2 py-1.5 text-[#F2F5FC] placeholder:text-[#8295C1] tabular-nums"
                />
                <input
                  type="text"
                  value={item.unitCostRupees}
                  onChange={(e) =>
                    setPurchItems((prev) =>
                      prev.map((row, i) =>
                        i === idx ? { ...row, unitCostRupees: e.target.value } : row,
                      ),
                    )
                  }
                  placeholder="Unit Cost (INR)"
                  className="rounded border border-[#46536A] bg-[#293750] px-2 py-1.5 text-[#F2F5FC] placeholder:text-[#8295C1] tabular-nums"
                />
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setPurchModalOpen(false)}
              className="rounded-lg border border-[#46536A] bg-[#252F43] px-4 py-2 font-semibold text-[#F2F5FC] hover:bg-[#293750]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || purchItems.length === 0}
              className="rounded-lg bg-[#E7BB58] px-4 py-2 font-semibold text-[#0B1220] hover:bg-[#ECC66E] disabled:opacity-50"
            >
              {submitting ? 'Recording...' : 'Record Purchase'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Stock Adjustment / Wastage Modal */}
      <Modal
        open={adjModalOpen}
        onClose={() => setAdjModalOpen(false)}
        title="Stock Adjustment / Wastage Log"
      >
        <form onSubmit={handleAdjustStock} className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">Movement Type</label>
            <select
              value={adjType}
              onChange={(e) => setAdjType(e.target.value as 'ADJUSTMENT' | 'WASTAGE')}
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
            >
              <option value="WASTAGE">WASTAGE (Deducts &amp; estimates cost)</option>
              <option value="ADJUSTMENT">ADJUSTMENT (+ or - reconciliation)</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">Ingredient</label>
            <select
              value={adjIngredientId}
              onChange={(e) => setAdjIngredientId(e.target.value)}
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
              required
            >
              {ingredients.map((ing) => (
                <option key={ing.id} value={ing.id}>
                  {ing.name} ({ing.currentStockNum} {ing.unit})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">
              {adjType === 'WASTAGE' ? 'Quantity Wasted (positive number)' : 'Quantity Delta (+ or -)'}
            </label>
            <input
              type="number"
              step="0.01"
              value={adjDelta}
              onChange={(e) => setAdjDelta(e.target.value)}
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] tabular-nums focus:border-[#E7BB58] focus:outline-none"
              required
            />
          </div>
          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">Reason</label>
            <input
              type="text"
              value={adjReason}
              onChange={(e) => setAdjReason(e.target.value)}
              placeholder="Spoilage / physical stock count correction"
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] placeholder:text-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
              required
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setAdjModalOpen(false)}
              className="rounded-lg border border-[#46536A] bg-[#252F43] px-4 py-2 font-semibold text-[#F2F5FC] hover:bg-[#293750]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-[#E7BB58] px-4 py-2 font-semibold text-[#0B1220] hover:bg-[#ECC66E]"
            >
              {submitting ? 'Submitting...' : 'Submit Movement'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
