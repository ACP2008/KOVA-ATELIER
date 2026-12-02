import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  deleteStorageFileIfExists,
  extractStoragePathFromUrl,
  handleFirestoreError,
  OperationType,
} from './firebase';
import {
  AdminNotification,
  InventoryLog,
  Order,
  OrderItem,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  Product,
  ProductBadge,
  Promotion,
  ShippingAddress,
  SiteSettings,
  UserProfile,
} from '../types';
import {
  DEFAULT_SITE_SETTINGS,
  LEGACY_DELETED_IMAGE_FRAGMENTS,
  LEGACY_FEMALE_PRODUCT_IDS,
  MENS_CATEGORIES,
  SEED_PRODUCTS,
  SEED_PROMOTIONS,
} from '../data/seedCatalog';
import { formatINR, formatIndianMobile } from './indiaLocale';

export const AUTHORIZED_ADMIN_EMAIL = 'kovaatelier01@gmail.com';

export const BOOTSTRAP_ADMIN_EMAILS = [
  AUTHORIZED_ADMIN_EMAIL,
];

export function timestampToIso(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  if (typeof val === 'number') return new Date(val).toISOString();
  return new Date().toISOString();
}

export function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 100);
  return cleaned || `id-${Date.now()}`;
}

export function sanitizeSlug(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
  return cleaned || `item-${Date.now()}`;
}

export function sanitizeSku(raw: string): string {
  const cleaned = raw
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 36);
  return cleaned.length >= 3 ? cleaned : `KOVA-${Math.floor(1000 + Math.random() * 9000)}`;
}

export async function verifyAdminBackendAccess(
  uid: string,
  email: string | null,
  emailVerified: boolean
): Promise<boolean> {
  if (!uid || !email) return false;

  const normalizedEmail = email.trim().toLowerCase();
  // Strictly restrict admin access to the sole authorized administrator email
  if (normalizedEmail !== AUTHORIZED_ADMIN_EMAIL) {
    return false;
  }

  // 1. Verified authorized administrator email (mirrors Firestore security rules)
  if (emailVerified) {
    return true;
  }

  // 2. Trusted Firestore /admins/{uid} record bound to the authorized email
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    if (snap.exists()) {
      const data = snap.data();
      const docEmail = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
      if (docEmail === AUTHORIZED_ADMIN_EMAIL && (!('role' in data) || data.role === 'admin')) {
        return true;
      }
    }
  } catch {
    // Read denied or unavailable
  }

  return false;
}

export async function seedInitialCatalogIfEmpty(): Promise<boolean> {
  const productsPath = 'products';
  let didWrite = false;
  try {
    const existingSnap = await getDocs(collection(db, productsPath));
    const tshirtCatSet = new Set<string>(MENS_CATEGORIES);
    const existingIds = new Set(existingSnap.docs.map((d) => d.id));

    // 1. Migrate or archive existing product documents individually so one legacy doc never blocks the rest
    for (const d of existingSnap.docs) {
      const data = d.data();
      const cat = String(data.category || '');
      const status = String(data.status || 'active');

      if (LEGACY_FEMALE_PRODUCT_IDS.includes(d.id)) {
        try {
          await deleteDoc(doc(db, 'products', d.id));
          didWrite = true;
        } catch (err) {
          console.warn(`Could not remove legacy product ${d.id}:`, err);
        }
        continue;
      }

      if (!tshirtCatSet.has(cat)) {
        if (status !== 'archived') {
          try {
            await updateDoc(doc(db, 'products', d.id), {
              status: 'archived',
              updatedAt: serverTimestamp(),
            });
            didWrite = true;
          } catch (err) {
            console.warn(`Could not archive non-tshirt product ${d.id}:`, err);
          }
        }
        continue;
      }

      const imgs = Array.isArray(data.images) ? (data.images as string[]) : [];
      const cleanedImgs = imgs.filter(
        (img) => !LEGACY_DELETED_IMAGE_FRAGMENTS.some((frag) => String(img).includes(frag))
      );
      const seedMatch = SEED_PRODUCTS.find((sp) => sp.id === d.id);
      const needsInrSeedMigration = Boolean(
        seedMatch && Number(data.price || 0) > 0 && Number(data.price || 0) < 200
      );

      if (cleanedImgs.length !== imgs.length || needsInrSeedMigration) {
        const updateFields: Record<string, unknown> = {
          updatedAt: serverTimestamp(),
        };
        if (cleanedImgs.length !== imgs.length) {
          updateFields.images =
            cleanedImgs.length > 0
              ? cleanedImgs
              : ['/src/assets/images/mens_oversized_black_tee_1795777633835.jpg'];
        }
        if (needsInrSeedMigration && seedMatch) {
          updateFields.price = Math.round(seedMatch.price);
          updateFields.discountPrice = Math.round(seedMatch.discountPrice);
        }
        try {
          await updateDoc(doc(db, 'products', d.id), updateFields);
          didWrite = true;
        } catch (err) {
          console.warn(`Could not migrate product ${d.id}:`, err);
        }
      }
    }

    // 2. Ensure dedicated Men's T-Shirt flagship items exist
    const activeTShirtsCount = existingSnap.docs.filter((d) => {
      const data = d.data();
      return (
        !LEGACY_FEMALE_PRODUCT_IDS.includes(d.id) &&
        tshirtCatSet.has(String(data.category || '')) &&
        data.status !== 'archived'
      );
    }).length;

    if (activeTShirtsCount < 4) {
      for (const product of SEED_PRODUCTS) {
        if (!existingIds.has(product.id)) {
          const { id, ...rest } = product;
          try {
            await setDoc(doc(db, 'products', id), {
              ...rest,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            didWrite = true;
          } catch (err) {
            console.warn(`Could not seed product ${id}:`, err);
          }
        }
      }
    }

    // 3. Ensure default promotions exist and migrate legacy USD seed minimums to INR
    try {
      const promoSnap = await getDocs(collection(db, 'promotions'));
      if (promoSnap.empty) {
        for (const promo of SEED_PROMOTIONS) {
          await setDoc(doc(db, 'promotions', promo.code), {
            ...promo,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          didWrite = true;
        }
      } else {
        for (const pd of promoSnap.docs) {
          const pdata = pd.data();
          if (pd.id === 'KOVA15' && Number(pdata.minOrderAmount || 0) === 100) {
            await updateDoc(doc(db, 'promotions', pd.id), {
              minOrderAmount: 1499,
              updatedAt: serverTimestamp(),
            });
            didWrite = true;
          } else if (pd.id === 'WELCOME10' && Number(pdata.minOrderAmount || 0) === 50) {
            await updateDoc(doc(db, 'promotions', pd.id), {
              minOrderAmount: 799,
              updatedAt: serverTimestamp(),
            });
            didWrite = true;
          }
        }
      }
    } catch (err) {
      console.warn('Promotions migration skipped:', err);
    }

    // 4. Ensure siteSettings/store exists with strictly whitelisted Indian fields
    try {
      const settingsSnap = await getDoc(doc(db, 'siteSettings', 'store'));
      if (!settingsSnap.exists()) {
        await saveSiteSettingsToFirestore(DEFAULT_SITE_SETTINGS);
        didWrite = true;
      } else {
        const sData = settingsSnap.data();
        const heroImg = String(sData.heroImage || '');
        const editImg = String(sData.editorialImage || '');
        const heroBroken =
          !heroImg || LEGACY_DELETED_IMAGE_FRAGMENTS.some((f) => heroImg.includes(f));
        const editBroken =
          !editImg || LEGACY_DELETED_IMAGE_FRAGMENTS.some((f) => editImg.includes(f));
        const hasLegacyCopy =
          String(sData.heroTitle || '').includes('Pure Wool & Silk') ||
          String(sData.editorialTitle || '').toUpperCase().includes('FORMAL COLLECTION') ||
          String(sData.tagline || '').toLowerCase().includes('selvedge denim');
        const hasLegacyUsDefaults =
          String(sData.contactPhone || '') === '+1 (212) 555-0194' ||
          String(sData.whatsappNumber || '') === '12125550194' ||
          String(sData.promoBannerText || '').includes('$') ||
          (Number(sData.freeShippingThreshold) === 200 && Number(sData.standardShippingCost) === 15) ||
          !sData.currency;

        if (heroBroken || editBroken || hasLegacyCopy || hasLegacyUsDefaults) {
          const isLegacyShip =
            Number(sData.freeShippingThreshold) === 200 && Number(sData.standardShippingCost) === 15;
          await saveSiteSettingsToFirestore({
            storeName: String(sData.storeName || DEFAULT_SITE_SETTINGS.storeName),
            tagline: hasLegacyCopy
              ? DEFAULT_SITE_SETTINGS.tagline
              : String(sData.tagline || DEFAULT_SITE_SETTINGS.tagline),
            logoText: String(sData.logoText || DEFAULT_SITE_SETTINGS.logoText),
            heroTitle: hasLegacyCopy
              ? DEFAULT_SITE_SETTINGS.heroTitle
              : String(sData.heroTitle || DEFAULT_SITE_SETTINGS.heroTitle),
            heroSubtitle: hasLegacyCopy
              ? DEFAULT_SITE_SETTINGS.heroSubtitle
              : String(sData.heroSubtitle || DEFAULT_SITE_SETTINGS.heroSubtitle),
            heroCtaText: hasLegacyCopy
              ? DEFAULT_SITE_SETTINGS.heroCtaText
              : String(sData.heroCtaText || DEFAULT_SITE_SETTINGS.heroCtaText),
            heroImage: heroBroken ? DEFAULT_SITE_SETTINGS.heroImage : heroImg,
            promoBannerText: String(sData.promoBannerText || '').includes('$')
              ? DEFAULT_SITE_SETTINGS.promoBannerText
              : String(sData.promoBannerText || DEFAULT_SITE_SETTINGS.promoBannerText),
            promoBannerActive:
              typeof sData.promoBannerActive === 'boolean'
                ? sData.promoBannerActive
                : DEFAULT_SITE_SETTINGS.promoBannerActive,
            editorialTitle: hasLegacyCopy
              ? DEFAULT_SITE_SETTINGS.editorialTitle
              : String(sData.editorialTitle || DEFAULT_SITE_SETTINGS.editorialTitle),
            editorialSubtitle: hasLegacyCopy
              ? DEFAULT_SITE_SETTINGS.editorialSubtitle
              : String(sData.editorialSubtitle || DEFAULT_SITE_SETTINGS.editorialSubtitle),
            editorialImage: editBroken ? DEFAULT_SITE_SETTINGS.editorialImage : editImg,
            contactEmail: String(sData.contactEmail || DEFAULT_SITE_SETTINGS.contactEmail),
            contactPhone:
              String(sData.contactPhone || '') === '+1 (212) 555-0194'
                ? ''
                : String(sData.contactPhone || ''),
            whatsappNumber:
              String(sData.whatsappNumber || '') === '12125550194'
                ? ''
                : String(sData.whatsappNumber || ''),
            businessAddress: String(sData.businessAddress || ''),
            instagramUrl: String(sData.instagramUrl || DEFAULT_SITE_SETTINGS.instagramUrl),
            pinterestUrl: String(sData.pinterestUrl || DEFAULT_SITE_SETTINGS.pinterestUrl),
            twitterUrl: String(sData.twitterUrl || DEFAULT_SITE_SETTINGS.twitterUrl),
            freeShippingThreshold: isLegacyShip
              ? DEFAULT_SITE_SETTINGS.freeShippingThreshold
              : Number(sData.freeShippingThreshold ?? DEFAULT_SITE_SETTINGS.freeShippingThreshold),
            standardShippingCost: isLegacyShip
              ? DEFAULT_SITE_SETTINGS.standardShippingCost
              : Number(sData.standardShippingCost ?? DEFAULT_SITE_SETTINGS.standardShippingCost),
            shippingProvider: String(sData.shippingProvider || DEFAULT_SITE_SETTINGS.shippingProvider),
            estimatedDeliveryDays: String(
              sData.estimatedDeliveryDays || DEFAULT_SITE_SETTINGS.estimatedDeliveryDays
            ),
            deliveryAvailable: sData.deliveryAvailable !== false,
            serviceabilityMode:
              sData.serviceabilityMode === 'pin_list' || sData.serviceabilityMode === 'provider_api'
                ? sData.serviceabilityMode
                : 'all_india',
            serviceablePinCodes: String(sData.serviceablePinCodes || ''),
            pickupPinCode: String(sData.pickupPinCode || ''),
            country: 'India',
            currency: 'INR',
            lowStockThreshold: Number(
              sData.lowStockThreshold ?? DEFAULT_SITE_SETTINGS.lowStockThreshold ?? 5
            ),
          });
          didWrite = true;
        }
      }
    } catch (err) {
      console.warn('SiteSettings migration skipped:', err);
    }

    return didWrite;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, productsPath);
  }
}

export async function saveProductToFirestore(
  product: Omit<Product, 'createdAt' | 'updatedAt'>,
  isEdit: boolean,
  existingCreatedAt?: unknown
): Promise<void> {
  const id = sanitizeId(product.id);
  const path = `products/${id}`;
  const priceInt = Math.max(1, Math.round(Number(product.price) || 1));
  const discountInt =
    product.discountPrice && product.discountPrice > 0 && product.discountPrice < priceInt
      ? Math.round(Number(product.discountPrice))
      : 0;

  const variantEntries = Object.entries(product.variantStock || {}).slice(0, 60);
  const cleanVariantStock: Record<string, number> = {};
  let computedTotal = 0;
  for (const [k, v] of variantEntries) {
    const qty = Math.max(0, Math.round(Number(v) || 0));
    cleanVariantStock[k] = qty;
    computedTotal += qty;
  }

  const finalStock =
    variantEntries.length > 0
      ? computedTotal
      : Math.max(0, Math.round(Number(product.stockQuantity) || 0));

  const cleanImages: string[] = [];
  const cleanImagePaths: string[] = [];
  const rawPaths = Array.isArray(product.imagePaths) ? product.imagePaths : [];

  for (let i = 0; i < product.images.length && cleanImages.length < 8; i++) {
    const rawUrl = (product.images[i] || '').trim();
    if (
      !rawUrl ||
      rawUrl.startsWith('blob:') ||
      rawUrl.startsWith('data:') ||
      rawUrl.startsWith('file:')
    ) {
      continue;
    }
    cleanImages.push(rawUrl.slice(0, 1500));
    const explicitPath = typeof rawPaths[i] === 'string' ? rawPaths[i].trim() : '';
    const resolvedPath = explicitPath || extractStoragePathFromUrl(rawUrl) || '';
    cleanImagePaths.push(resolvedPath.slice(0, 500));
  }

  if (cleanImages.length === 0) {
    throw new Error('At least one permanent product image URL is required.');
  }

  const payload = {
    name: product.name.trim().slice(0, 120),
    slug: sanitizeSlug(product.slug || product.name),
    category: product.category,
    description: product.description.trim().slice(0, 2000),
    fabricInfo: (product.fabricInfo || '').trim().slice(0, 500),
    price: priceInt,
    discountPrice: discountInt,
    sku: sanitizeSku(product.sku),
    sizes: product.sizes.slice(0, 10),
    colors: product.colors.slice(0, 10),
    images: cleanImages,
    imagePaths: cleanImagePaths,
    stockQuantity: finalStock,
    variantStock: cleanVariantStock,
    featured: Boolean(product.featured),
    newArrival: Boolean(product.newArrival),
    bestSeller: Boolean(product.bestSeller),
    badge: (product.badge || '') as ProductBadge,
    status: product.status,
    createdAt: isEdit && existingCreatedAt ? existingCreatedAt : serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    if (isEdit) {
      // Preserve Firestore Timestamp for createdAt by reading existing doc if needed
      const snap = await getDoc(doc(db, 'products', id));
      if (snap.exists()) {
        await setDoc(doc(db, 'products', id), {
          ...payload,
          createdAt: snap.data().createdAt,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(doc(db, 'products', id), {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } else {
      await setDoc(doc(db, 'products', id), payload);
    }
  } catch (error) {
    handleFirestoreError(error, isEdit ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function updateProductBadgeInFirestore(
  productId: string,
  badge: ProductBadge
): Promise<void> {
  const path = `products/${productId}`;
  try {
    const updatePayload: Record<string, unknown> = {
      badge,
      updatedAt: serverTimestamp(),
    };
    if (badge === 'BESTSELLER') {
      updatePayload.bestSeller = true;
    } else if (badge === 'NEW ARRIVAL') {
      updatePayload.newArrival = true;
    }
    await updateDoc(doc(db, 'products', productId), updatePayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteProductFromFirestore(productId: string): Promise<void> {
  const path = `products/${productId}`;
  try {
    await deleteDoc(doc(db, 'products', productId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function collectProductStoragePaths(product: Pick<Product, 'images' | 'imagePaths'>): string[] {
  const paths = new Set<string>();
  if (Array.isArray(product.imagePaths)) {
    for (const p of product.imagePaths) {
      if (typeof p === 'string' && p.trim().startsWith('products/')) {
        paths.add(p.trim());
      }
    }
  }
  if (Array.isArray(product.images)) {
    for (const url of product.images) {
      const extracted = extractStoragePathFromUrl(url);
      if (extracted && extracted.startsWith('products/')) {
        paths.add(extracted);
      }
    }
  }
  return Array.from(paths);
}

export async function cleanupUnusedStorageImages(
  candidatePaths: string[],
  otherProducts: Product[]
): Promise<void> {
  const uniqueCandidates = Array.from(
    new Set(
      candidatePaths
        .map((p) => (p || '').trim())
        .filter((p) => p.startsWith('products/'))
    )
  );
  if (uniqueCandidates.length === 0) return;

  const referencedPaths = new Set<string>();
  for (const prod of otherProducts) {
    for (const refPath of collectProductStoragePaths(prod)) {
      referencedPaths.add(refPath);
    }
  }

  const safeToDelete = uniqueCandidates.filter((p) => !referencedPaths.has(p));
  if (safeToDelete.length === 0) return;

  await Promise.allSettled(safeToDelete.map((path) => deleteStorageFileIfExists(path)));
}

export async function adjustProductVariantStock(params: {
  product: Product;
  size: string;
  color: string;
  change: number;
  reason: string;
  performedBy: string;
}): Promise<void> {
  const { product, size, color, change, reason, performedBy } = params;
  const prodRef = doc(db, 'products', product.id);
  const key = `${size}_${color}`;
  const prevVariantQty = product.variantStock[key] ?? 0;
  const newVariantQty = Math.max(0, prevVariantQty + change);
  const actualChange = newVariantQty - prevVariantQty;

  const updatedVariantStock = {
    ...product.variantStock,
    [key]: newVariantQty,
  };
  const newTotalStock = Object.values(updatedVariantStock).reduce((sum, q) => sum + q, 0);

  const path = `products/${product.id}`;
  try {
    const prodSnap = await getDoc(prodRef);
    if (!prodSnap.exists()) {
      throw new Error('Product document does not exist in Firestore yet.');
    }

    const batch = writeBatch(db);
    batch.update(prodRef, {
      variantStock: updatedVariantStock,
      stockQuantity: newTotalStock,
      updatedAt: serverTimestamp(),
    });

    const logId = `log-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    batch.set(doc(db, 'inventoryLogs', logId), {
      productId: product.id,
      productName: product.name.slice(0, 120),
      sku: product.sku.slice(0, 40),
      size: size.slice(0, 20),
      color: color.slice(0, 40),
      previousStock: prevVariantQty,
      change: actualChange,
      newStock: newVariantQty,
      reason: reason.trim().slice(0, 200) || 'Manual stock adjustment',
      performedBy: performedBy.slice(0, 120),
      createdAt: serverTimestamp(),
    });

    if (newTotalStock <= 5) {
      const notifId = `notif-stock-${Date.now()}`;
      batch.set(doc(db, 'notifications', notifId), {
        type: 'low_stock',
        title: `Low Stock Alert: ${product.name.slice(0, 80)}`,
        message: `${product.sku} (${size} / ${color}) now has ${newTotalStock} total units remaining.`,
        relatedId: product.id,
        read: false,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

async function fetchDocFresh(ref: ReturnType<typeof doc>) {
  try {
    return await getDocFromServer(ref);
  } catch {
    return await getDoc(ref);
  }
}

export function calculatePromoDiscountAmount(
  promo: Pick<Promotion, 'type' | 'value' | 'minOrderAmount' | 'active' | 'expiresAt'> | null | undefined,
  subtotal: number
): { eligible: boolean; discountAmount: number; reason?: string } {
  const safeSubtotal = Math.max(0, Math.round(Number(subtotal) || 0));
  if (!promo) return { eligible: false, discountAmount: 0 };
  if (!promo.active) {
    return { eligible: false, discountAmount: 0, reason: 'This promo code is currently disabled.' };
  }
  if (promo.expiresAt && new Date(promo.expiresAt) < new Date()) {
    return { eligible: false, discountAmount: 0, reason: 'This promo code has expired.' };
  }
  const minAmount = Math.round(Number(promo.minOrderAmount || 0));
  if (safeSubtotal < minAmount) {
    return {
      eligible: false,
      discountAmount: 0,
      reason: `Minimum order of ${formatINR(minAmount)} required for this promo code.`,
    };
  }
  const value = Math.round(Number(promo.value || 0));
  const discountAmount =
    promo.type === 'percentage'
      ? Math.round((safeSubtotal * value) / 100)
      : Math.min(safeSubtotal, value);
  return { eligible: true, discountAmount: Math.max(0, Math.min(safeSubtotal, discountAmount)) };
}

export function calculateOrderTotals(params: {
  subtotal: number;
  discountAmount: number;
  freeShippingThreshold: number;
  standardShippingCost: number;
}): {
  subtotal: number;
  discountAmount: number;
  netAfterDiscount: number;
  shippingCost: number;
  total: number;
} {
  const subtotal = Math.max(0, Math.round(Number(params.subtotal) || 0));
  const discountAmount = Math.max(0, Math.min(subtotal, Math.round(Number(params.discountAmount) || 0)));
  const netAfterDiscount = Math.max(0, subtotal - discountAmount);
  const threshold = Math.max(0, Math.round(Number(params.freeShippingThreshold ?? 999)));
  const stdCost = Math.max(0, Math.round(Number(params.standardShippingCost ?? 79)));
  const shippingCost = netAfterDiscount >= threshold ? 0 : stdCost;
  const total = subtotal - discountAmount + shippingCost;
  return { subtotal, discountAmount, netAfterDiscount, shippingCost, total };
}

export async function validatePromoCode(
  rawCode: string,
  subtotal: number
): Promise<{ valid: boolean; promo?: Promotion; discountAmount: number; error?: string }> {
  const code = rawCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (!code || code.length < 3) {
    return { valid: false, discountAmount: 0, error: 'Please enter a valid promo code.' };
  }

  try {
    const snap = await fetchDocFresh(doc(db, 'promotions', code));
    if (!snap.exists()) {
      return { valid: false, discountAmount: 0, error: 'Promo code not found or inactive.' };
    }
    const data = snap.data() as Promotion;
    const calc = calculatePromoDiscountAmount(data, subtotal);
    if (!calc.eligible) {
      return {
        valid: false,
        discountAmount: 0,
        error:
          calc.reason?.replace('this promo code', code) ||
          `Promo code ${code} cannot be applied to this order.`,
      };
    }

    return { valid: true, promo: data, discountAmount: calc.discountAmount };
  } catch {
    return { valid: false, discountAmount: 0, error: 'Promo code not found or unavailable.' };
  }
}

export async function placeCustomerOrder(params: {
  orderId?: string;
  userId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  shippingAddress: ShippingAddress;
  items: OrderItem[];
  promoCode: string;
  discountAmount: number;
  shippingCost: number;
  notes: string;
  shippingProvider?: string;
  estimatedDelivery?: string;
}): Promise<{
  orderId: string;
  orderNumber: string;
  subtotal: number;
  promoCode: string;
  discountAmount: number;
  shippingCost: number;
  total: number;
}> {
  const activeUser = auth.currentUser;
  const activeAuthUid = activeUser?.uid;
  if (!activeUser || !activeAuthUid) {
    throw new Error('Your sign-in session expired. Please sign in again to place your order.');
  }
  const verifiedUserId = activeAuthUid;

  // Ensure a fresh Firebase Auth ID token is ready for Firestore security rules
  try {
    await activeUser.getIdToken();
  } catch {
    throw new Error('Could not verify your sign-in session. Please sign in again and retry.');
  }

  const orderId = params.orderId
    ? sanitizeId(params.orderId)
    : `ord-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
  const orderNumber = `KV-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;

  // 1. Authoritatively reconcile item prices against live Firestore server product documents
  const slicedItems = params.items.slice(0, 7);
  if (slicedItems.length === 0) {
    throw new Error('Your shopping bag is empty. Please add a T-shirt before placing an order.');
  }
  const verifiedItems: OrderItem[] = [];
  for (const item of slicedItems) {
    const cleanProductId = String(item.productId || '').trim();
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanProductId)) {
      throw new Error(`Invalid product reference for "${item.name || 'item'}". Please refresh your bag.`);
    }
    let prodSnap;
    try {
      prodSnap = await fetchDocFresh(doc(db, 'products', cleanProductId));
    } catch {
      throw new Error(
        `"${item.name}" is currently unavailable in the live catalog. Please remove it from your bag and try again.`
      );
    }
    if (!prodSnap.exists()) {
      throw new Error(
        `"${item.name}" is no longer available in the live catalog. Please remove it from your bag and try again.`
      );
    }
    const pdata = prodSnap.data();
    const rawPrice = Math.trunc(Math.round(Number(pdata.price || 0)));
    const rawDiscount = Math.trunc(Math.round(Number(pdata.discountPrice || 0)));
    const liveEffectivePrice = rawDiscount > 0 && rawDiscount < rawPrice ? rawDiscount : rawPrice;
    if (!Number.isFinite(liveEffectivePrice) || liveEffectivePrice < 1) {
      throw new Error(`Invalid catalog pricing for "${item.name}".`);
    }

    const rawImgs = Array.isArray(pdata.images) ? (pdata.images as string[]) : [];
    const candidateImg = (item.image || rawImgs[0] || '').trim();
    const safeImg =
      candidateImg &&
      !candidateImg.startsWith('data:') &&
      !candidateImg.startsWith('blob:') &&
      !candidateImg.startsWith('file:')
        ? candidateImg
        : rawImgs[0] || '/src/assets/images/mens_oversized_black_tee_1795777633835.jpg';

    verifiedItems.push({
      productId: cleanProductId,
      name: String(pdata.name || item.name || 'T-Shirt').trim().slice(0, 120) || 'T-Shirt',
      sku: String(pdata.sku || item.sku || 'KOVA-TEE').trim().slice(0, 40) || 'KOVA-TEE',
      price: liveEffectivePrice,
      quantity: Math.max(1, Math.min(20, Math.trunc(Math.round(Number(item.quantity) || 1)))),
      size: (item.size || 'M').trim().slice(0, 20) || 'M',
      color: (item.color || 'Black').trim().slice(0, 40) || 'Black',
      image: safeImg.slice(0, 1500),
    });
  }

  const requestedPromoCode = (params.promoCode || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 32);

  // 2. Verify order totals against Express backend (/api/orders/verify-totals),
  //    which reads live Firestore products, promotions, and siteSettings/store.
  let verifiedSubtotal = verifiedItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
  let verifiedPromoCode = '';
  let verifiedDiscount = 0;
  let liveFreeThreshold = 999;
  let liveStdShipping = 79;
  let verifiedShippingCost = 0;
  let verifiedTotal = 0;
  let serverVerified = false;

  try {
    const verifyRes = await fetch('/api/orders/verify-totals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: verifiedItems.map((i) => ({ productId: i.productId, quantity: i.quantity })),
        promoCode: requestedPromoCode,
      }),
    });

    if (verifyRes.ok) {
      const serverData = (await verifyRes.json()) as {
        verified?: boolean;
        items?: Array<{ productId: string; unitPrice: number; quantity: number }>;
        subtotal?: number;
        promoCode?: string;
        discountAmount?: number;
        promoError?: string | null;
        freeShippingThreshold?: number;
        shippingCost?: number;
        total?: number;
      };

      if (requestedPromoCode && serverData.promoError) {
        throw new Error(serverData.promoError);
      }

      if (serverData.verified && Array.isArray(serverData.items)) {
        // Align unit prices directly with server-verified live Firestore prices
        for (let idx = 0; idx < verifiedItems.length; idx += 1) {
          const srvItem = serverData.items[idx];
          if (srvItem && srvItem.productId === verifiedItems[idx].productId && srvItem.unitPrice >= 1) {
            verifiedItems[idx].price = Math.trunc(Math.round(srvItem.unitPrice));
          }
        }
        verifiedSubtotal = Math.trunc(Math.round(Number(serverData.subtotal || 0)));
        verifiedPromoCode = typeof serverData.promoCode === 'string' ? serverData.promoCode : '';
        verifiedDiscount = Math.trunc(Math.round(Number(serverData.discountAmount || 0)));
        liveFreeThreshold = Math.trunc(Math.round(Number(serverData.freeShippingThreshold ?? 999)));
        verifiedShippingCost = Math.trunc(Math.round(Number(serverData.shippingCost ?? 0)));
        verifiedTotal = Math.trunc(Math.round(Number(serverData.total || 0)));
        serverVerified = true;
      }
    } else if (verifyRes.status >= 400 && verifyRes.status < 500) {
      const errBody = (await verifyRes.json().catch(() => ({}))) as { error?: string };
      if (errBody.error) {
        throw new Error(errBody.error);
      }
    }
  } catch (err) {
    // Re-throw genuine validation / promo errors; only fall back on network/server unavailability
    if (
      err instanceof Error &&
      !err.message.toLowerCase().includes('fetch') &&
      !err.message.toLowerCase().includes('network') &&
      !err.message.toLowerCase().includes('abort')
    ) {
      throw err;
    }
  }

  // Fallback reconciliation directly against live Firestore server documents if backend API was unavailable
  if (!serverVerified) {
    if (requestedPromoCode) {
      const promoSnap = await fetchDocFresh(doc(db, 'promotions', requestedPromoCode));
      if (!promoSnap.exists()) {
        throw new Error(`Promo code ${requestedPromoCode} is not active or does not exist.`);
      }
      const promo = promoSnap.data() as Promotion;
      const promoCalc = calculatePromoDiscountAmount(promo, verifiedSubtotal);
      if (!promoCalc.eligible) {
        throw new Error(
          promoCalc.reason?.replace('this promo code', requestedPromoCode) ||
            `Promo code ${requestedPromoCode} cannot be applied to this order.`
        );
      }
      verifiedPromoCode = requestedPromoCode;
      verifiedDiscount = promoCalc.discountAmount;
    }

    try {
      const settingsSnap = await fetchDocFresh(doc(db, 'siteSettings', 'store'));
      if (settingsSnap.exists()) {
        const sdata = settingsSnap.data();
        if (typeof sdata.freeShippingThreshold === 'number' && Number.isFinite(sdata.freeShippingThreshold)) {
          liveFreeThreshold = Math.trunc(Math.round(sdata.freeShippingThreshold));
        }
        if (typeof sdata.standardShippingCost === 'number' && Number.isFinite(sdata.standardShippingCost)) {
          liveStdShipping = Math.trunc(Math.round(sdata.standardShippingCost));
        }
      }
    } catch {
      // Fallback to default threshold/cost if settings doc is absent
    }

    const fallbackTotals = calculateOrderTotals({
      subtotal: verifiedSubtotal,
      discountAmount: verifiedDiscount,
      freeShippingThreshold: liveFreeThreshold,
      standardShippingCost: liveStdShipping,
    });
    verifiedSubtotal = fallbackTotals.subtotal;
    verifiedDiscount = fallbackTotals.discountAmount;
    verifiedShippingCost = fallbackTotals.shippingCost;
    verifiedTotal = fallbackTotals.total;
  }

  // Ensure empty promoCode always carries 0 discountAmount
  if (!verifiedPromoCode) {
    verifiedDiscount = 0;
  }

  const cleanName = params.customerName.trim().slice(0, 100);
  if (cleanName.length < 2) {
    throw new Error('Please enter your full name (at least 2 characters).');
  }
  const cleanEmail = params.customerEmail.trim().slice(0, 120);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) {
    throw new Error('Please enter a valid email address.');
  }
  const normalizedPhone = formatIndianMobile(params.customerPhone);
  if (!/^\+91 [6-9]\d{4} \d{5}$/.test(normalizedPhone)) {
    throw new Error('Please enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.');
  }
  const pinCodeClean = (params.shippingAddress.pinCode || params.shippingAddress.postalCode || '')
    .replace(/\D/g, '')
    .slice(0, 6);
  if (!/^[1-9]\d{5}$/.test(pinCodeClean)) {
    throw new Error('Please enter a valid 6-digit Indian PIN code (starting with 1–9).');
  }
  const cleanCity = params.shippingAddress.city.trim().slice(0, 80);
  if (cleanCity.length < 2) {
    throw new Error('Please enter a valid Indian city name.');
  }
  const cleanState = params.shippingAddress.state.trim().slice(0, 80);
  if (cleanState.length < 2) {
    throw new Error('Please select a valid Indian State or Union Territory.');
  }

  const houseClean = (params.shippingAddress.houseNumber || '').trim().slice(0, 100);
  const streetClean = (params.shippingAddress.streetArea || '').trim().slice(0, 160);
  const landmarkClean = (params.shippingAddress.landmark || '').trim().slice(0, 120);
  const rawCombined =
    params.shippingAddress.address.trim() ||
    [houseClean, streetClean, landmarkClean ? `Near ${landmarkClean}` : '']
      .filter(Boolean)
      .join(', ');
  const combinedAddress = (
    rawCombined.length >= 4 ? rawCombined : `${rawCombined}, ${cleanCity}`
  ).slice(0, 250);
  if (combinedAddress.length < 4) {
    throw new Error('Please enter a complete delivery address (at least 4 characters).');
  }

  const orderPath = `orders/${orderId}`;
  const orderDoc: Record<string, unknown> = {
    orderNumber,
    userId: verifiedUserId,
    customerName: cleanName,
    customerEmail: cleanEmail,
    customerPhone: normalizedPhone.slice(0, 30),
    shippingAddress: {
      address: combinedAddress,
      houseNumber: houseClean,
      streetArea: streetClean,
      landmark: landmarkClean,
      city: cleanCity,
      state: cleanState,
      postalCode: pinCodeClean,
      pinCode: pinCodeClean,
    },
    items: verifiedItems,
    subtotal: verifiedSubtotal,
    promoCode: verifiedPromoCode,
    discountAmount: verifiedDiscount,
    shippingCost: verifiedShippingCost,
    total: verifiedTotal,
    paymentMethod: 'COD',
    paymentStatus: 'Pending',
    status: 'Placed',
    notes: (params.notes || '').trim().slice(0, 500),
    currency: 'INR',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (params.shippingProvider && params.shippingProvider.trim()) {
    orderDoc.shippingProvider = params.shippingProvider.trim().slice(0, 80);
  }
  if (params.estimatedDelivery && params.estimatedDelivery.trim()) {
    orderDoc.estimatedDelivery = params.estimatedDelivery.trim().slice(0, 80);
  }

  try {
    // 3. Commit the customer's verified COD order document directly (standalone write
    //    so admin notification errors can never roll back a legitimate customer order).
    await setDoc(doc(db, 'orders', orderId), orderDoc);
  } catch (error) {
    console.error('Order create diagnostic:', {
      orderId,
      orderNumber,
      serverVerified,
      docKeys: Object.keys(orderDoc),
      addrKeys: Object.keys(orderDoc.shippingAddress as Record<string, unknown>),
      itemCount: verifiedItems.length,
      items: verifiedItems.map((i) => ({
        productId: i.productId,
        price: i.price,
        qty: i.quantity,
        skuLen: i.sku.length,
        imgLen: i.image.length,
        keys: Object.keys(i),
      })),
      subtotal: verifiedSubtotal,
      promoCode: verifiedPromoCode,
      discountAmount: verifiedDiscount,
      shippingCost: verifiedShippingCost,
      total: verifiedTotal,
      liveFreeThreshold,
      liveStdShipping,
      addressLen: combinedAddress.length,
      phoneLen: normalizedPhone.length,
      pinLen: pinCodeClean.length,
    });
    handleFirestoreError(error, OperationType.CREATE, orderPath);
  }

  // 4. Create deterministic 1:1 admin notification (best-effort; never blocks order confirmation)
  const notifId = `notif-ord-${orderId}`;
  try {
    await setDoc(doc(db, 'notifications', notifId), {
      type: 'new_order',
      title: `New COD Order ${orderNumber}`,
      message: `${cleanName.slice(0, 60)} placed a COD order totaling ${formatINR(verifiedTotal)}.`,
      relatedId: orderId,
      read: false,
      createdAt: serverTimestamp(),
    });
  } catch (notifErr) {
    console.warn('Admin order notification skipped:', notifErr);
  }

  return {
    orderId,
    orderNumber,
    subtotal: verifiedSubtotal,
    promoCode: verifiedPromoCode,
    discountAmount: verifiedDiscount,
    shippingCost: verifiedShippingCost,
    total: verifiedTotal,
  };
}

export async function updateOrderByAdmin(
  order: Order,
  updates: {
    status?: OrderStatus;
    paymentStatus?: PaymentStatus;
    notes?: string;
    shippingProvider?: string;
    trackingNumber?: string;
    estimatedDelivery?: string;
  }
): Promise<void> {
  const path = `orders/${order.id}`;
  try {
    const batch = writeBatch(db);
    const updatePayload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (updates.status !== undefined) updatePayload.status = updates.status;
    if (updates.paymentStatus !== undefined) updatePayload.paymentStatus = updates.paymentStatus;
    if (updates.notes !== undefined) updatePayload.notes = updates.notes.slice(0, 500);
    if (updates.shippingProvider !== undefined) {
      updatePayload.shippingProvider = updates.shippingProvider.trim().slice(0, 80);
    }
    if (updates.trackingNumber !== undefined) {
      updatePayload.trackingNumber = updates.trackingNumber.trim().slice(0, 80);
    }
    if (updates.estimatedDelivery !== undefined) {
      updatePayload.estimatedDelivery = updates.estimatedDelivery.trim().slice(0, 80);
    }

    batch.update(doc(db, 'orders', order.id), updatePayload);

    if (updates.status && updates.status !== order.status) {
      const notifId = `notif-status-${Date.now()}`;
      batch.set(doc(db, 'notifications', notifId), {
        type: 'order_status',
        title: `Order ${order.orderNumber} → ${updates.status}`,
        message: `Order status for ${order.customerName} updated from ${order.status} to ${updates.status}.`,
        relatedId: order.id,
        read: false,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function cancelOrderByCustomer(orderId: string): Promise<void> {
  const path = `orders/${orderId}`;
  try {
    await updateDoc(doc(db, 'orders', orderId), {
      status: 'Cancelled',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function ensureUserProfileInFirestore(params: {
  uid: string;
  displayName: string;
  email: string;
  initialWishlist?: string[];
}): Promise<UserProfile> {
  const path = `users/${params.uid}`;
  try {
    const userRef = doc(db, 'users', params.uid);
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      const d = snap.data();
      return {
        uid: d.uid,
        displayName: d.displayName || '',
        email: d.email || params.email,
        phone: d.phone || '',
        address: d.address || '',
        houseNumber: d.houseNumber || '',
        streetArea: d.streetArea || '',
        landmark: d.landmark || '',
        city: d.city || '',
        state: d.state || '',
        postalCode: d.postalCode || '',
        pinCode: d.pinCode || d.postalCode || '',
        wishlist: Array.isArray(d.wishlist) ? d.wishlist : [],
        createdAt: timestampToIso(d.createdAt),
        updatedAt: timestampToIso(d.updatedAt),
      };
    }

    const freshProfile = {
      uid: params.uid,
      displayName: (params.displayName || '').slice(0, 100),
      email: params.email.slice(0, 120),
      phone: '',
      address: '',
      houseNumber: '',
      streetArea: '',
      landmark: '',
      city: '',
      state: '',
      postalCode: '',
      pinCode: '',
      wishlist: (params.initialWishlist || []).slice(0, 50),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(userRef, freshProfile);
    return {
      ...freshProfile,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserProfileFields(
  uid: string,
  fields: Partial<
    Pick<
      UserProfile,
      | 'displayName'
      | 'phone'
      | 'address'
      | 'houseNumber'
      | 'streetArea'
      | 'landmark'
      | 'city'
      | 'state'
      | 'postalCode'
      | 'pinCode'
      | 'wishlist'
    >
  >
): Promise<void> {
  const path = `users/${uid}`;
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (fields.displayName !== undefined) payload.displayName = fields.displayName.slice(0, 100);
  if (fields.phone !== undefined) payload.phone = fields.phone.slice(0, 30);
  if (fields.address !== undefined) payload.address = fields.address.slice(0, 250);
  if (fields.houseNumber !== undefined) payload.houseNumber = fields.houseNumber.slice(0, 100);
  if (fields.streetArea !== undefined) payload.streetArea = fields.streetArea.slice(0, 160);
  if (fields.landmark !== undefined) payload.landmark = fields.landmark.slice(0, 120);
  if (fields.city !== undefined) payload.city = fields.city.slice(0, 80);
  if (fields.state !== undefined) payload.state = fields.state.slice(0, 80);
  if (fields.postalCode !== undefined) payload.postalCode = fields.postalCode.slice(0, 20);
  if (fields.pinCode !== undefined) payload.pinCode = fields.pinCode.slice(0, 10);
  if (fields.wishlist !== undefined) payload.wishlist = fields.wishlist.slice(0, 50);

  try {
    await updateDoc(doc(db, 'users', uid), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function savePromotionToFirestore(promo: Promotion, isEdit: boolean): Promise<void> {
  const code = promo.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32);
  const path = `promotions/${code}`;
  const valueInt =
    promo.type === 'percentage'
      ? Math.max(1, Math.min(90, Math.round(promo.value)))
      : Math.max(1, Math.min(100000, Math.round(promo.value)));

  try {
    const refDoc = doc(db, 'promotions', code);
    const snap = isEdit ? await getDoc(refDoc) : null;
    await setDoc(refDoc, {
      code,
      type: promo.type,
      value: valueInt,
      minOrderAmount: Math.max(0, Math.min(500000, Math.round(promo.minOrderAmount || 0))),
      expiresAt: promo.expiresAt.slice(0, 40),
      active: Boolean(promo.active),
      usageCount: Math.max(0, Math.round(promo.usageCount || 0)),
      createdAt: snap?.exists() ? snap.data().createdAt : serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, isEdit ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deletePromotionFromFirestore(code: string): Promise<void> {
  const path = `promotions/${code}`;
  try {
    await deleteDoc(doc(db, 'promotions', code));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveSiteSettingsToFirestore(settings: SiteSettings): Promise<void> {
  const path = 'siteSettings/store';
  try {
    await setDoc(doc(db, 'siteSettings', 'store'), {
      storeName: settings.storeName.trim().slice(0, 80),
      tagline: settings.tagline.trim().slice(0, 160),
      logoText: settings.logoText.trim().slice(0, 40),
      heroTitle: settings.heroTitle.trim().slice(0, 120),
      heroSubtitle: settings.heroSubtitle.trim().slice(0, 300),
      heroCtaText: settings.heroCtaText.trim().slice(0, 40),
      heroImage: settings.heroImage.trim().slice(0, 1500),
      promoBannerText: settings.promoBannerText.trim().slice(0, 180),
      promoBannerActive: Boolean(settings.promoBannerActive),
      editorialTitle: settings.editorialTitle.trim().slice(0, 120),
      editorialSubtitle: settings.editorialSubtitle.trim().slice(0, 300),
      editorialImage: settings.editorialImage.trim().slice(0, 1500),
      contactEmail: settings.contactEmail.trim().slice(0, 120),
      contactPhone: settings.contactPhone.trim().slice(0, 30),
      whatsappNumber: settings.whatsappNumber.trim().slice(0, 30),
      businessAddress: (settings.businessAddress || '').trim().slice(0, 300),
      instagramUrl: settings.instagramUrl.trim().slice(0, 200),
      pinterestUrl: settings.pinterestUrl.trim().slice(0, 200),
      twitterUrl: settings.twitterUrl.trim().slice(0, 200),
      freeShippingThreshold: Math.max(0, Math.min(100000, Math.round(Number(settings.freeShippingThreshold) || 0))),
      standardShippingCost: Math.max(0, Math.min(10000, Math.round(Number(settings.standardShippingCost) || 0))),
      shippingProvider: (settings.shippingProvider || 'Shiprocket').trim().slice(0, 80),
      estimatedDeliveryDays: (settings.estimatedDeliveryDays || '3–5 business days').trim().slice(0, 60),
      deliveryAvailable: settings.deliveryAvailable !== false,
      serviceabilityMode: settings.serviceabilityMode || 'all_india',
      serviceablePinCodes: (settings.serviceablePinCodes || '').trim().slice(0, 2000),
      pickupPinCode: (settings.pickupPinCode || '').replace(/\D/g, '').slice(0, 6),
      country: 'India',
      currency: 'INR',
      lowStockThreshold: Math.max(
        1,
        Math.min(100, Math.round(Number(settings.lowStockThreshold ?? 5) || 5))
      ),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function markNotificationReadInFirestore(notificationId: string): Promise<void> {
  const path = `notifications/${notificationId}`;
  try {
    await updateDoc(doc(db, 'notifications', notificationId), { read: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function markAllNotificationsReadInFirestore(notifications: AdminNotification[]): Promise<void> {
  const unread = notifications.filter((n) => !n.read);
  if (unread.length === 0) return;
  try {
    const batch = writeBatch(db);
    for (const n of unread) {
      batch.update(doc(db, 'notifications', n.id), { read: true });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'notifications');
  }
}

export async function subscribeToNewsletter(email: string): Promise<void> {
  const cleanEmail = email.trim().toLowerCase().slice(0, 120);
  const subId = `sub-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const path = `newsletter/${subId}`;
  try {
    await setDoc(doc(db, 'newsletter', subId), {
      email: cleanEmail,
      subscribedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function mapOrderDoc(id: string, data: Record<string, unknown>): Order {
  const rawAddr = (data.shippingAddress as ShippingAddress) || {
    address: '',
    city: '',
    state: '',
    postalCode: '',
  };
  return {
    id,
    orderNumber: String(data.orderNumber || ''),
    userId: String(data.userId || ''),
    customerName: String(data.customerName || ''),
    customerEmail: String(data.customerEmail || ''),
    customerPhone: String(data.customerPhone || ''),
    shippingAddress: {
      address: String(rawAddr.address || ''),
      houseNumber: rawAddr.houseNumber ? String(rawAddr.houseNumber) : '',
      streetArea: rawAddr.streetArea ? String(rawAddr.streetArea) : '',
      landmark: rawAddr.landmark ? String(rawAddr.landmark) : '',
      city: String(rawAddr.city || ''),
      state: String(rawAddr.state || ''),
      postalCode: String(rawAddr.postalCode || rawAddr.pinCode || ''),
      pinCode: String(rawAddr.pinCode || rawAddr.postalCode || ''),
    },
    items: (data.items as OrderItem[]) || [],
    subtotal: Number(data.subtotal || 0),
    promoCode: String(data.promoCode || ''),
    discountAmount: Number(data.discountAmount || 0),
    shippingCost: Number(data.shippingCost || 0),
    total: Number(data.total || 0),
    paymentMethod: (data.paymentMethod as PaymentMethod) || 'COD',
    paymentStatus: (data.paymentStatus as PaymentStatus) || 'Pending',
    status: (data.status as OrderStatus) || 'Placed',
    notes: String(data.notes || ''),
    shippingProvider: data.shippingProvider ? String(data.shippingProvider) : undefined,
    trackingNumber: data.trackingNumber ? String(data.trackingNumber) : undefined,
    estimatedDelivery: data.estimatedDelivery ? String(data.estimatedDelivery) : undefined,
    currency: 'INR',
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
  };
}

export function mapInventoryLogDoc(id: string, data: Record<string, unknown>): InventoryLog {
  return {
    id,
    productId: String(data.productId || ''),
    productName: String(data.productName || ''),
    sku: String(data.sku || ''),
    size: String(data.size || ''),
    color: String(data.color || ''),
    previousStock: Number(data.previousStock || 0),
    change: Number(data.change || 0),
    newStock: Number(data.newStock || 0),
    reason: String(data.reason || ''),
    performedBy: String(data.performedBy || ''),
    createdAt: timestampToIso(data.createdAt),
  };
}

export function mapNotificationDoc(id: string, data: Record<string, unknown>): AdminNotification {
  return {
    id,
    type: (data.type as AdminNotification['type']) || 'new_order',
    title: String(data.title || ''),
    message: String(data.message || ''),
    relatedId: String(data.relatedId || ''),
    read: Boolean(data.read),
    createdAt: timestampToIso(data.createdAt),
  };
}
