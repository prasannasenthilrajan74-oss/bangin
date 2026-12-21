import { formatBps, formatPaise, parseRupeesToPaise } from '@bangin/shared-contracts';
import type { FoodType, ImportCatalogPayload, SyncMenuPayload } from './types';

export { formatBps, formatPaise, parseRupeesToPaise };

export function formatDateTime(iso: string | Date | null | undefined): string {
  if (!iso) return 'Never';
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return 'Invalid date';
  return `${d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  })} IST`;
}

export function formatDateOnly(iso: string | Date | null | undefined): string {
  if (!iso) return '—';
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatRelativeSyncAge(iso: string | null | undefined): string {
  if (!iso) return 'Never synced';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return 'Unknown';
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.floor(diffMin / 60);
  if (hrs < 24) return `${hrs}h ${diffMin % 60}m ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ${hrs % 24}h ago`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb < 10 ? 2 : 1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

function getIstYmd(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function todayIsoDate(): string {
  return getIstYmd(new Date());
}

export function monthStartIsoDate(): string {
  return `${getIstYmd(new Date()).slice(0, 7)}-01`;
}

export function currentMonthYm(): string {
  return getIstYmd(new Date()).slice(0, 7);
}

/**
 * Splits a CSV line handling quoted cells and escaped double quotes.
 */
function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export interface ParsedMenuImportResult {
  payload: ImportCatalogPayload;
  warnings: string[];
  comments: string[];
  skippedRows: number;
}

const VALID_FOOD_TYPES = new Set<FoodType>(['VEG', 'NON_VEG', 'EGGETARIAN', 'BEVERAGE']);

/**
 * Parses either a Bangin' menu JSON payload (`bangin-menu-verified.json` or raw ImportCatalogPayload)
 * or a CSV template (including `#` comment headers and `priceRupees` or `basePricePaise` columns).
 */
export function parseMenuImportText(
  content: string,
  format: 'json' | 'csv',
): ParsedMenuImportResult {
  if (format === 'json') {
    const parsed = JSON.parse(content) as Partial<ImportCatalogPayload> & {
      notes?: string;
      brand?: { brandName?: string };
    };
    if (!Array.isArray(parsed.products)) {
      throw new Error('JSON must contain a "products" array.');
    }
    const comments: string[] = [];
    if (parsed.notes) {
      comments.push(parsed.notes);
    }
    const categories = Array.isArray(parsed.categories)
      ? parsed.categories
      : Array.from(new Set(parsed.products.map((p) => p.categoryName))).map((name, idx) => ({
          name,
          displayOrder: idx + 1,
        }));

    return {
      payload: {
        categories,
        products: parsed.products.map((p) => ({
          categoryName: p.categoryName,
          sku: p.sku,
          name: p.name,
          description: p.description,
          foodType: p.foodType && VALID_FOOD_TYPES.has(p.foodType) ? p.foodType : 'NON_VEG',
          basePricePaise: Number(p.basePricePaise),
          hsnSacCode: p.hsnSacCode,
          isCombo: Boolean(p.isCombo),
          variants: Array.isArray(p.variants) ? p.variants : undefined,
        })),
      },
      warnings: [],
      comments,
      skippedRows: 0,
    };
  }

  // CSV parsing (supports `#` template comments like bangin-menu-unconfirmed-template.csv)
  const rawLines = content.split(/\r?\n/);
  const comments: string[] = [];
  const dataLines: string[] = [];

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('#')) {
      comments.push(trimmed.replace(/^#\s?/, ''));
    } else {
      dataLines.push(trimmed);
    }
  }

  if (dataLines.length < 2) {
    throw new Error('CSV must include a header row and at least one product row.');
  }

  const headers = parseCsvLine(dataLines[0]).map((h) => h.trim());
  const colIndex = (name: string) =>
    headers.findIndex((h) => h.toLowerCase() === name.toLowerCase());

  const idxCategory = colIndex('categoryName');
  const idxName = colIndex('name');
  const idxSku = colIndex('sku');
  const idxFoodType = colIndex('foodType');
  const idxPriceRupees = colIndex('priceRupees');
  const idxBasePricePaise = colIndex('basePricePaise');
  const idxDescription = colIndex('description');
  const idxHsn = colIndex('hsnSacCode');
  const idxIsCombo = colIndex('isCombo');

  if (idxCategory === -1 || idxName === -1 || (idxPriceRupees === -1 && idxBasePricePaise === -1)) {
    throw new Error(
      'CSV header must include categoryName, name, and either priceRupees or basePricePaise.',
    );
  }

  const categoriesMap = new Map<string, number>();
  const products: ImportCatalogPayload['products'] = [];
  const warnings: string[] = [];
  let skippedRows = 0;

  for (let i = 1; i < dataLines.length; i++) {
    const cells = parseCsvLine(dataLines[i]);
    const categoryName = (cells[idxCategory] ?? '').trim();
    const name = (cells[idxName] ?? '').trim();
    const sku = idxSku >= 0 ? cells[idxSku]?.trim() || undefined : undefined;
    const rawFoodType = (idxFoodType >= 0 ? cells[idxFoodType] : 'NON_VEG')?.trim().toUpperCase();
    const foodType: FoodType = VALID_FOOD_TYPES.has(rawFoodType as FoodType)
      ? (rawFoodType as FoodType)
      : 'NON_VEG';
    const description = idxDescription >= 0 ? cells[idxDescription]?.trim() || undefined : undefined;
    const hsnSacCode = idxHsn >= 0 ? cells[idxHsn]?.trim() || undefined : undefined;
    const isCombo = idxIsCombo >= 0 ? cells[idxIsCombo]?.trim().toLowerCase() === 'true' : false;

    const rawPricePaise = idxBasePricePaise >= 0 ? cells[idxBasePricePaise]?.trim() : '';
    const rawPriceRupees = idxPriceRupees >= 0 ? cells[idxPriceRupees]?.trim() : '';

    if (!categoryName || !name || name === 'UPDATE_FROM_FULL_MENU') {
      skippedRows++;
      warnings.push(`Row ${i + 1}: Skipped placeholder or incomplete item (${name || 'empty name'}).`);
      continue;
    }

    let basePricePaise: number;
    if (rawPricePaise) {
      const n = Number(rawPricePaise);
      if (!Number.isInteger(n) || n < 0) {
        skippedRows++;
        warnings.push(`Row ${i + 1} (${name}): Invalid basePricePaise "${rawPricePaise}".`);
        continue;
      }
      basePricePaise = n;
    } else if (rawPriceRupees) {
      try {
        basePricePaise = parseRupeesToPaise(rawPriceRupees);
      } catch {
        skippedRows++;
        warnings.push(`Row ${i + 1} (${name}): Invalid priceRupees "${rawPriceRupees}".`);
        continue;
      }
    } else {
      skippedRows++;
      warnings.push(`Row ${i + 1} (${name}): Missing price — skipped unconfirmed item.`);
      continue;
    }

    if (!categoriesMap.has(categoryName.toLowerCase())) {
      categoriesMap.set(categoryName.toLowerCase(), categoriesMap.size + 1);
    }

    products.push({
      categoryName,
      sku,
      name,
      description,
      foodType,
      basePricePaise,
      hsnSacCode,
      isCombo,
    });
  }

  const categories = Array.from(categoriesMap.entries()).map(([lowerName, displayOrder]) => {
    const matchingProd = products.find((p) => p.categoryName.toLowerCase() === lowerName);
    return {
      name: matchingProd ? matchingProd.categoryName : lowerName,
      displayOrder,
    };
  });

  return {
    payload: { categories, products },
    warnings,
    comments,
    skippedRows,
  };
}

export function serializeCatalogToCsv(snapshot: SyncMenuPayload): string {
  const catNameById = new Map(snapshot.categories.map((c) => [c.id, c.name]));
  const header = 'categoryName,sku,name,foodType,priceRupees,description,hsnSacCode,isAvailable,isCombo';
  const escapeCell = (val: string | number | boolean | null | undefined): string => {
    const s = String(val ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const lines = snapshot.products.map((p) =>
    [
      escapeCell(catNameById.get(p.categoryId) ?? 'Uncategorized'),
      escapeCell(p.sku ?? ''),
      escapeCell(p.name),
      escapeCell(p.foodType),
      escapeCell((p.basePricePaise / 100).toFixed(2)),
      escapeCell(p.description ?? ''),
      escapeCell(p.hsnSacCode),
      escapeCell(p.isAvailable),
      escapeCell(p.isCombo),
    ].join(','),
  );
  return [header, ...lines].join('\n');
}
