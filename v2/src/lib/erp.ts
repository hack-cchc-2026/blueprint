import { decryptSecret } from './crypto';
import { logger } from './logger';
import { readState } from './store';
import type { ErpProduct, ErpPurchaseOrder, ErpSnapshot, ErpUnit } from './types';

declare global {
  // eslint-disable-next-line no-var
  var __dextrabaLastErpSnapshot: ErpSnapshot | undefined;
}

function getErpCredentials() {
  const state = readState();
  const cfg = state.erpConfig;
  const baseUrl = (cfg?.url || process.env.ERP_URL || 'http://127.0.0.1:3910').replace(/\/+$/, '');
  const client = cfg?.client || process.env.ERP_CLIENT || 'destraba-demo';
  const company = cfg?.company || process.env.ERP_COMPANY || 'ANDES';
  const user = cfg?.user || process.env.ERP_USER || 'simulator';
  const password = cfg?.encryptedPassword
    ? decryptSecret(cfg.encryptedPassword)
    : process.env.ERP_PASSWORD || 'fixture-only';
  return { baseUrl, client, company, user, password };
}

async function fetchWithRetry(url: string, init: RequestInit, retries = 2): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        ...init,
        cache: 'no-store',
        signal: AbortSignal.timeout(4500),
      });
      if (res.ok || res.status < 500) return res;
      lastErr = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastErr = err;
    }
    if (attempt < retries) {
      await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('ERP request failed');
}

async function getErpToken(creds: ReturnType<typeof getErpCredentials>): Promise<string> {
  const params = new URLSearchParams({
    Client: creds.client,
    Company: creds.company,
    User: creds.user,
    Password: creds.password,
  });

  const res = await fetchWithRetry(`${creds.baseUrl}/api/auth?${params.toString()}`, {
    method: 'GET',
  });

  if (!res.ok) {
    throw new Error(`ERP auth falló (${res.status})`);
  }

  const data = (await res.json()) as { access_token?: string; token?: string };
  const token = data.access_token || data.token;
  if (!token) {
    throw new Error('ERP no devolvió token de acceso');
  }
  return token;
}

export async function fetchErpSnapshot(businessCenterId = 'CORD-01'): Promise<ErpSnapshot> {
  const fetchedAt = new Date().toISOString();
  const creds = getErpCredentials();

  try {
    const healthRes = await fetchWithRetry(`${creds.baseUrl}/health`, { method: 'GET' }, 1);
    if (!healthRes.ok) {
      throw new Error(`Health check ERP devolvió HTTP ${healthRes.status}`);
    }

    const token = await getErpToken(creds);
    const headers = { Authorization: `Bearer ${token}` };

    // Full pagination for products (up to 10 pages of 100)
    const products: ErpProduct[] = [];
    for (let pageNumber = 1; pageNumber <= 10; pageNumber++) {
      const productsRes = await fetchWithRetry(
        `${creds.baseUrl}/api/sale/GetProducts?pageNumber=${pageNumber}&itemsPerPage=100`,
        { headers },
      );
      if (!productsRes.ok) break;
      const productsRaw = (await productsRes.json()) as Record<string, unknown>;
      const productArray = Array.isArray(productsRaw.productList)
        ? productsRaw.productList
        : Array.isArray(productsRaw.items)
          ? productsRaw.items
          : Array.isArray(productsRaw)
            ? productsRaw
            : [];

      if (productArray.length === 0) break;
      for (const p of productArray as Array<Record<string, unknown>>) {
        const stock = Number(p.stock ?? p.physicalStock ?? 0);
        const reserved = Number(p.totalReservedStock ?? p.reservedStock ?? 0);
        products.push({
          code: String(p.code ?? p.sku ?? ''),
          name: String(p.name ?? p.description ?? p.code ?? 'Producto'),
          unit: p.unit ? String(p.unit) : 'UN',
          stock,
          totalReservedStock: reserved,
          availableStock: Math.max(0, stock - reserved),
        });
      }
      if (productArray.length < 100) break;
    }

    // Full pagination for Purchase Orders (0-indexed Defontana contract)
    const poSummaries: Array<Record<string, unknown>> = [];
    for (let page = 0; page < 5; page++) {
      const poListRes = await fetchWithRetry(
        `${creds.baseUrl}/api/PurchaseOrder/List?Page=${page}&ItemsPerPage=50`,
        { headers },
      );
      if (!poListRes.ok) break;
      const poListRaw = (await poListRes.json()) as Record<string, unknown>;
      const batch = Array.isArray(poListRaw.data)
        ? poListRaw.data
        : Array.isArray(poListRaw.purchaseOrders)
          ? poListRaw.purchaseOrders
          : Array.isArray(poListRaw.items)
            ? poListRaw.items
            : Array.isArray(poListRaw)
              ? poListRaw
              : [];
      if (batch.length === 0) break;
      poSummaries.push(...(batch as Array<Record<string, unknown>>));
      if (batch.length < 50) break;
    }

    const purchaseOrders: ErpPurchaseOrder[] = [];
    for (const po of poSummaries.slice(0, 40)) {
      const poNumber = String(po.number ?? po.Number ?? '');
      const series = String(po.documentSerie ?? po.series ?? po.Series ?? 'OC');
      if (!poNumber) continue;

      let detail: Record<string, unknown> = po;
      try {
        const detailRes = await fetchWithRetry(
          `${creds.baseUrl}/api/PurchaseOrder/Get?Number=${encodeURIComponent(poNumber)}&Series=${encodeURIComponent(series)}`,
          { headers },
          1,
        );
        if (detailRes.ok) {
          const parsed = (await detailRes.json()) as Record<string, unknown>;
          detail = (parsed.purchaseOrderData as Record<string, unknown> | undefined) || parsed;
        }
      } catch {
        // fallback to summary
      }

      const rawLines = Array.isArray(detail.purchaseOrderDetail)
        ? detail.purchaseOrderDetail
        : Array.isArray(detail.lines)
          ? detail.lines
          : Array.isArray(detail.details)
            ? detail.details
            : Array.isArray(detail.items)
              ? detail.items
              : [];

      const lines = rawLines.map((l: Record<string, unknown>) => ({
        sku: String(l.productId ?? l.code ?? l.sku ?? l.productCode ?? ''),
        description: String(l.description ?? l.name ?? l.productId ?? l.code ?? ''),
        orderedQty: Number(l.quantity ?? l.orderedQty ?? l.count ?? 0),
        receivedQty: Number(l.receivedQuantity ?? l.receivedQty ?? 0),
      }));

      purchaseOrders.push({
        number: poNumber,
        series,
        status: String(detail.status ?? po.status ?? 'PENDIENTE'),
        supplierName: String(
          (detail.providerInfo as Record<string, unknown> | undefined)?.name ??
            (detail.supplier as Record<string, unknown> | undefined)?.name ??
            po.providerName ??
            detail.supplierName ??
            'Proveedor',
        ),
        businessCenterId:
          ((detail.businessCenterData as Record<string, unknown> | undefined)
            ?.businessCenterId as string | undefined) ||
          (detail.businessCenterId ? String(detail.businessCenterId) : businessCenterId),
        expectedDate: detail.expectedDate ? String(detail.expectedDate) : undefined,
        lines,
      });
    }

    const unitsRes = await fetchWithRetry(
      `${creds.baseUrl}/api/Construction/Units?businessCenterId=${encodeURIComponent(businessCenterId)}`,
      { headers },
      1,
    );
    const unitsRaw = unitsRes.ok ? ((await unitsRes.json()) as Record<string, unknown>) : {};
    const unitsArray = Array.isArray(unitsRaw.units)
      ? unitsRaw.units
      : Array.isArray(unitsRaw.items)
        ? unitsRaw.items
        : Array.isArray(unitsRaw)
          ? unitsRaw
          : [];

    const units: ErpUnit[] = (unitsArray as Array<Record<string, unknown>>).map((u) => ({
      code: String(u.code ?? u.unitCode ?? ''),
      building: String(u.building ?? u.buildingCode ?? 'ED-N'),
      floor: Number(u.floor ?? 1),
      sku: String(u.sku ?? u.productCode ?? ''),
      status: u.status ? String(u.status) : 'PLANIFICADO',
    }));

    const snapshot: ErpSnapshot = {
      online: true,
      erpUrl: creds.baseUrl,
      fetchedAt,
      products,
      purchaseOrders,
      units,
    };
    globalThis.__dextrabaLastErpSnapshot = snapshot;
    return snapshot;
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'No se pudo conectar a Cordillera ERP';
    logger.warn('erp.fetch.degraded', { erpUrl: creds.baseUrl, error: errMsg });

    // Circuit breaker: return cached snapshot marked offline so UI degrades gracefully
    if (globalThis.__dextrabaLastErpSnapshot) {
      return {
        ...globalThis.__dextrabaLastErpSnapshot,
        online: false,
        error: `Modo degradado (caché): ${errMsg}`,
      };
    }

    return {
      online: false,
      erpUrl: creds.baseUrl,
      fetchedAt,
      error: errMsg,
      products: [],
      purchaseOrders: [],
      units: [],
    };
  }
}
