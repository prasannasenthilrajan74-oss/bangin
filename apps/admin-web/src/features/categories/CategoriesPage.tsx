import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, Pencil, Plus } from 'lucide-react';
import { EmptyState, ErrorAlert, LoadingState, PageHeader } from '../../components/DataState';
import { Modal } from '../../components/Modal';
import { StatusPill } from '../../components/StatusBadge';
import { api, ApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import type { CategoryRecord } from '../../lib/types';

export function CategoriesPage() {
  const [categories, setCategories] = useState<CategoryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newOrder, setNewOrder] = useState('1');
  const [submitting, setSubmitting] = useState(false);

  const [editing, setEditing] = useState<CategoryRecord | null>(null);
  const [editName, setEditName] = useState('');
  const [editOrder, setEditOrder] = useState('0');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await api.categories.list();
      setCategories(list);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load categories.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.categories.create({
        name: newName.trim(),
        displayOrder: Number(newOrder) || 0,
      });
      setCreateOpen(false);
      setNewName('');
      setNotice(`Category "${res.category.name}" created (Menu v${res.menuVersion}).`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create category.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleEdit(e: FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.categories.update(editing.id, {
        name: editName.trim(),
        displayOrder: Number(editOrder) || 0,
      });
      setEditing(null);
      setNotice(`Category "${res.category.name}" updated (Menu v${res.menuVersion}).`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update category.');
    } finally {
      setSubmitting(false);
    }
  }

  async function toggleActive(cat: CategoryRecord) {
    setError(null);
    try {
      await api.categories.update(cat.id, { isActive: !cat.isActive });
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to toggle category status.');
    }
  }

  async function moveOrder(cat: CategoryRecord, delta: number) {
    setError(null);
    try {
      await api.categories.update(cat.id, { displayOrder: Math.max(0, cat.displayOrder + delta) });
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to reorder category.');
    }
  }

  return (
    <div>
      <PageHeader
        title="Menu Categories"
        description="Create, rename, reorder display priority, and activate or deactivate categories synced to POS terminals."
        actions={
          <button
            type="button"
            onClick={() => {
              setNewOrder(String(categories.length + 1));
              setCreateOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#E7BB58] px-3.5 py-2 text-xs font-semibold text-[#0B1220] transition-colors hover:bg-[#ECC66E]"
          >
            <Plus className="h-3.5 w-3.5" />
            New Category
          </button>
        }
      />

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

      {loading ? (
        <LoadingState label="Loading categories..." />
      ) : categories.length === 0 ? (
        <EmptyState
          title="No categories configured"
          description="Create your first category (e.g., Fried Chicken, Chicken Buckets, Mojitos) to organize products."
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-[#344158] bg-[#1A2539]">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[#344158] bg-[#202B40] text-xs font-semibold text-[#B8C4D9]">
              <tr>
                <th className="px-4 py-3">Order</th>
                <th className="px-4 py-3">Category Name</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Updated</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#344158] text-xs">
              {categories.map((cat) => (
                <tr
                  key={cat.id}
                  className={`transition-colors hover:bg-[#202B40] ${!cat.isActive ? 'opacity-65' : ''}`}
                >
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1.5">
                      <span className="tabular-nums w-6 font-semibold text-[#F2F5FC]">
                        {cat.displayOrder}
                      </span>
                      <button
                        type="button"
                        onClick={() => void moveOrder(cat, -1)}
                        aria-label={`Move ${cat.name} up`}
                        className="rounded border border-[#46536A] bg-[#252F43] p-1 text-[#B8C4D9] hover:bg-[#293750] hover:text-[#F2F5FC]"
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void moveOrder(cat, 1)}
                        aria-label={`Move ${cat.name} down`}
                        className="rounded border border-[#46536A] bg-[#252F43] p-1 text-[#B8C4D9] hover:bg-[#293750] hover:text-[#F2F5FC]"
                      >
                        <ArrowDown className="h-3 w-3" />
                      </button>
                    </div>
                  </td>
                  <td className="px-4 py-3 font-semibold text-[#F2F5FC]">{cat.name}</td>
                  <td className="px-4 py-3">
                    <StatusPill tone={cat.isActive ? 'emerald' : 'slate'}>
                      {cat.isActive ? 'Active' : 'Inactive'}
                    </StatusPill>
                  </td>
                  <td className="px-4 py-3 text-[#8295C1]">{formatDateTime(cat.updatedAt)}</td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditing(cat);
                          setEditName(cat.name);
                          setEditOrder(String(cat.displayOrder));
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#46536A] bg-[#252F43] px-2.5 py-1 font-medium text-[#F2F5FC] hover:bg-[#293750]"
                      >
                        <Pencil className="h-3 w-3" />
                        Rename / Order
                      </button>
                      <button
                        type="button"
                        onClick={() => void toggleActive(cat)}
                        className="rounded-lg border border-[#46536A] bg-[#252F43] px-2.5 py-1 font-medium text-[#B8C4D9] hover:bg-[#293750] hover:text-[#F2F5FC]"
                      >
                        {cat.isActive ? 'Deactivate' : 'Activate'}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="New Category">
        <form onSubmit={handleCreate} className="space-y-4 text-xs">
          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">Category Name</label>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
              required
            />
          </div>
          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">Display Order</label>
            <input
              type="number"
              value={newOrder}
              onChange={(e) => setNewOrder(e.target.value)}
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="rounded-lg border border-[#46536A] bg-[#252F43] px-4 py-2 font-semibold text-[#F2F5FC] hover:bg-[#293750]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-[#E7BB58] px-4 py-2 font-semibold text-[#0B1220] hover:bg-[#ECC66E]"
            >
              {submitting ? 'Creating...' : 'Create Category'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={editing !== null} onClose={() => setEditing(null)} title="Edit Category">
        <form onSubmit={handleEdit} className="space-y-4 text-xs">
          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">Category Name</label>
            <input
              type="text"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
              required
            />
          </div>
          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">Display Order</label>
            <input
              type="number"
              value={editOrder}
              onChange={(e) => setEditOrder(e.target.value)}
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="rounded-lg border border-[#46536A] bg-[#252F43] px-4 py-2 font-semibold text-[#F2F5FC] hover:bg-[#293750]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-[#E7BB58] px-4 py-2 font-semibold text-[#0B1220] hover:bg-[#ECC66E]"
            >
              {submitting ? 'Saving...' : 'Save Category'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
