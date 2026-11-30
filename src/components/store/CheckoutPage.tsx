import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Banknote,
  CheckCircle2,
  Loader2,
  Lock,
  MapPin,
  Tag,
  Truck,
} from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import {
  calculateOrderTotals,
  calculatePromoDiscountAmount,
  placeCustomerOrder,
  updateUserProfileFields,
  validatePromoCode,
} from '../../lib/firestoreService';
import {
  evaluateStorePinCodePolicy,
  formatINR,
  formatIndianMobile,
  getEstimatedDeliveryRange,
  INDIA_STATES_AND_UTS,
  isValidIndianMobile,
  isValidIndianPinCode,
  normalizeIndianMobile,
  PinCodeCheckResult,
} from '../../lib/indiaLocale';
import { Promotion } from '../../types';
import { ResilientImage } from '../ui/ResilientImage';

export function CheckoutPage() {
  const {
    cart,
    cartSubtotal,
    clearCart,
    user,
    userProfile,
    loginWithGoogle,
    siteSettings,
    isCatalogSeeded,
    navigate,
    addToast,
  } = useStore();

  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerMobile, setCustomerMobile] = useState('');
  const [houseNumber, setHouseNumber] = useState('');
  const [streetArea, setStreetArea] = useState('');
  const [landmark, setLandmark] = useState('');
  const [city, setCity] = useState('');
  const [stateRegion, setStateRegion] = useState('');
  const [pinCode, setPinCode] = useState('');
  const [notes, setNotes] = useState('');
  const [codConfirmed, setCodConfirmed] = useState(false);

  const [checkingPin, setCheckingPin] = useState(false);
  const [pinResult, setPinResult] = useState<PinCodeCheckResult | null>(null);
  const lastCheckedPinRef = useRef<string>('');

  const [promoInput, setPromoInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState<Promotion | null>(null);
  const [promoError, setPromoError] = useState('');
  const [promoChecking, setPromoChecking] = useState(false);

  const [placingOrder, setPlacingOrder] = useState(false);
  const submittingRef = useRef(false);
  const idempotentOrderRef = useRef<{ signature: string; orderId: string } | null>(null);

  const [placedReceipt, setPlacedReceipt] = useState<{
    orderId: string;
    orderNumber: string;
    subtotal: number;
    promoCode: string;
    discountAmount: number;
    shippingCost: number;
    total: number;
    itemCount: number;
    estimatedDelivery: string;
  } | null>(null);

  const promoEvaluation = useMemo(
    () => calculatePromoDiscountAmount(appliedPromo, cartSubtotal),
    [appliedPromo, cartSubtotal]
  );

  const activePromoCode = appliedPromo && promoEvaluation.eligible ? appliedPromo.code : '';
  const discountAmount = promoEvaluation.eligible ? promoEvaluation.discountAmount : 0;

  const orderTotals = useMemo(
    () =>
      calculateOrderTotals({
        subtotal: cartSubtotal,
        discountAmount,
        freeShippingThreshold: siteSettings.freeShippingThreshold,
        standardShippingCost: siteSettings.standardShippingCost,
      }),
    [cartSubtotal, discountAmount, siteSettings.freeShippingThreshold, siteSettings.standardShippingCost]
  );

  const cartSignature = useMemo(() => {
    const itemsSig = cart
      .map((c) => `${c.productId}:${c.size}:${c.color}:${c.quantity}:${c.price}`)
      .join('|');
    return `${user?.uid || 'anon'}::${activePromoCode}::${orderTotals.total}::${itemsSig}`;
  }, [cart, user?.uid, activePromoCode, orderTotals.total]);

  useEffect(() => {
    if (userProfile) {
      setCustomerName((v) => v || userProfile.displayName || user?.displayName || '');
      setCustomerEmail((v) => v || userProfile.email || user?.email || '');
      setCustomerMobile((v) => v || normalizeIndianMobile(userProfile.phone || ''));
      setHouseNumber((v) => v || userProfile.houseNumber || '');
      setStreetArea((v) => v || userProfile.streetArea || userProfile.address || '');
      setLandmark((v) => v || userProfile.landmark || '');
      setCity((v) => v || userProfile.city || '');
      setStateRegion((v) => {
        if (v) return v;
        if (userProfile.state && INDIA_STATES_AND_UTS.includes(userProfile.state)) {
          return userProfile.state;
        }
        return '';
      });
      setPinCode(
        (v) =>
          v || (userProfile.pinCode || userProfile.postalCode || '').replace(/\D/g, '').slice(0, 6)
      );
    } else if (user) {
      setCustomerName((v) => v || user.displayName || '');
      setCustomerEmail((v) => v || user.email || '');
    }
  }, [user, userProfile]);

  const checkPinServiceability = useCallback(
    async (rawPin: string): Promise<PinCodeCheckResult> => {
      const cleaned = rawPin.replace(/\D/g, '').slice(0, 6);
      if (!isValidIndianPinCode(cleaned)) {
        const invalidRes: PinCodeCheckResult = {
          checked: true,
          serviceable: false,
          pinCode: cleaned,
          source: 'store_policy',
          message: 'Enter a valid 6-digit Indian PIN code (starting with 1–9).',
        };
        setPinResult(invalidRes);
        return invalidRes;
      }

      setCheckingPin(true);
      lastCheckedPinRef.current = cleaned;
      try {
        const res = await fetch('/api/shipping/check-pincode', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pinCode: cleaned,
            cod: true,
          }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data.providerConfigured) {
            const liveRes: PinCodeCheckResult = {
              checked: true,
              serviceable: Boolean(data.serviceable),
              pinCode: cleaned,
              source: 'provider_api',
              providerName: data.courierName || data.providerName || siteSettings.shippingProvider,
              estimatedDays: data.estimatedDays || siteSettings.estimatedDeliveryDays,
              codAvailable: data.codAvailable,
              message: data.message,
            };
            setPinResult(liveRes);
            return liveRes;
          }
        }
        const policyRes = evaluateStorePinCodePolicy(cleaned, siteSettings);
        setPinResult(policyRes);
        return policyRes;
      } catch {
        const policyRes = evaluateStorePinCodePolicy(cleaned, siteSettings);
        setPinResult(policyRes);
        return policyRes;
      } finally {
        setCheckingPin(false);
      }
    },
    [siteSettings]
  );

  useEffect(() => {
    if (
      pinCode.length === 6 &&
      isValidIndianPinCode(pinCode) &&
      lastCheckedPinRef.current !== pinCode
    ) {
      checkPinServiceability(pinCode);
    }
  }, [pinCode, checkPinServiceability]);

  const shippingCost = orderTotals.shippingCost;
  const finalTotal = orderTotals.total;
  const estimatedWindow = getEstimatedDeliveryRange(
    pinResult?.estimatedDays || siteSettings.estimatedDeliveryDays
  );

  const handleApplyPromo = async () => {
    setPromoError('');
    setPromoChecking(true);
    try {
      const result = await validatePromoCode(promoInput, cartSubtotal);
      if (result.valid && result.promo) {
        setAppliedPromo(result.promo);
        addToast(
          'success',
          'Promotion Applied',
          `${result.promo.code} saved you ${formatINR(result.discountAmount)}.`
        );
      } else {
        setAppliedPromo(null);
        setPromoError(result.error || 'Invalid promo code.');
      }
    } finally {
      setPromoChecking(false);
    }
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();

    // Synchronous mutex prevents accidental double-clicks or duplicate submissions
    if (submittingRef.current || placingOrder) return;

    if (!user) {
      addToast('error', 'Sign-In Required', 'Please sign in with Google to place a verified order.');
      return;
    }
    if (cart.length === 0) return;

    if (siteSettings.deliveryAvailable === false) {
      addToast('error', 'Delivery Paused', 'Deliveries are currently paused by the store.');
      return;
    }

    if (customerName.trim().length < 2) {
      addToast('error', 'Full Name Required', 'Please enter your full name (at least 2 characters).');
      return;
    }

    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(customerEmail.trim())) {
      addToast('error', 'Invalid Email Address', 'Please enter a valid email address.');
      return;
    }

    if (!isValidIndianMobile(customerMobile)) {
      addToast(
        'error',
        'Invalid Indian Mobile Number',
        'Enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.'
      );
      return;
    }

    if ([houseNumber.trim(), streetArea.trim()].filter(Boolean).join(', ').length < 4) {
      addToast(
        'error',
        'Complete Delivery Address',
        'Please enter your house/flat number and street/area for delivery.'
      );
      return;
    }

    if (city.trim().length < 2) {
      addToast('error', 'City Required', 'Please enter a valid Indian city name.');
      return;
    }

    if (!stateRegion || !INDIA_STATES_AND_UTS.includes(stateRegion)) {
      addToast('error', 'Select Indian State', 'Please select a valid Indian State or Union Territory.');
      return;
    }

    if (!isValidIndianPinCode(pinCode)) {
      addToast(
        'error',
        'Invalid Indian PIN Code',
        'Enter a valid 6-digit Indian PIN code (starting with 1–9).'
      );
      return;
    }

    if (!codConfirmed) {
      addToast(
        'error',
        'COD Confirmation Required',
        'Please confirm that you agree to pay the order amount upon delivery.'
      );
      return;
    }

    submittingRef.current = true;
    setPlacingOrder(true);
    try {
      const checkedPin =
        pinResult && pinResult.pinCode === pinCode
          ? pinResult
          : await checkPinServiceability(pinCode);

      if (!checkedPin.serviceable) {
        addToast('error', 'PIN Code Not Serviceable', checkedPin.message);
        return;
      }

      // Deterministic idempotency order ID per active checkout session prevents duplicate orders on retries
      if (
        !idempotentOrderRef.current ||
        idempotentOrderRef.current.signature !== cartSignature
      ) {
        idempotentOrderRef.current = {
          signature: cartSignature,
          orderId: `ord-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`,
        };
      }
      const idempotentOrderId = idempotentOrderRef.current.orderId;

      const formattedPhone = formatIndianMobile(customerMobile);
      const combinedAddress = [
        houseNumber.trim(),
        streetArea.trim(),
        landmark.trim() ? `Near ${landmark.trim()}` : '',
      ]
        .filter(Boolean)
        .join(', ');

      const deliveryLabel = `${checkedPin.estimatedDays || siteSettings.estimatedDeliveryDays || '3–5 business days'} (${estimatedWindow})`;

      const result = await placeCustomerOrder({
        orderId: idempotentOrderId,
        userId: user.uid,
        customerName,
        customerEmail,
        customerPhone: formattedPhone,
        shippingAddress: {
          address: combinedAddress,
          houseNumber: houseNumber.trim(),
          streetArea: streetArea.trim(),
          landmark: landmark.trim(),
          city: city.trim(),
          state: stateRegion,
          postalCode: pinCode.trim(),
          pinCode: pinCode.trim(),
        },
        items: cart.map((c) => ({
          productId: c.productId,
          name: c.name,
          sku: c.sku,
          price: c.price,
          quantity: c.quantity,
          size: c.size,
          color: c.color,
          image: c.image,
        })),
        promoCode: activePromoCode,
        discountAmount,
        shippingCost,
        notes,
        shippingProvider: checkedPin.providerName || siteSettings.shippingProvider || undefined,
        estimatedDelivery: deliveryLabel,
      });

      const placedItemCount = cart.slice(0, 7).reduce((sum, item) => sum + item.quantity, 0);
      idempotentOrderRef.current = null;

      updateUserProfileFields(user.uid, {
        displayName: customerName.trim(),
        phone: formattedPhone,
        address: combinedAddress,
        houseNumber: houseNumber.trim(),
        streetArea: streetArea.trim(),
        landmark: landmark.trim(),
        city: city.trim(),
        state: stateRegion,
        postalCode: pinCode.trim(),
        pinCode: pinCode.trim(),
      }).catch(() => {});

      setPlacedReceipt({
        orderId: result.orderId,
        orderNumber: result.orderNumber,
        subtotal: result.subtotal,
        promoCode: result.promoCode,
        discountAmount: result.discountAmount,
        shippingCost: result.shippingCost,
        total: result.total,
        itemCount: placedItemCount,
        estimatedDelivery: deliveryLabel,
      });
      clearCart();
      addToast('success', 'Order Placed', `COD Order ${result.orderNumber} has been placed.`);
    } catch (err) {
      console.error('Order checkout error:', err);
      const rawMsg = err instanceof Error ? err.message : '';
      let displayMessage =
        !isCatalogSeeded
          ? 'Please sign in as the store admin once to initialize the Firestore product catalog before placing live orders.'
          : 'Unable to complete your order right now. Please refresh your bag and try again.';

      if (rawMsg.trim().startsWith('{')) {
        try {
          const parsed = JSON.parse(rawMsg) as { error?: string };
          const inner = (parsed.error || '').toLowerCase();
          if (inner.includes('offline') || inner.includes('unavailable') || inner.includes('network')) {
            displayMessage =
              'Network connection interrupted while saving your order. Please check your connection and try again.';
          } else if (inner.includes('quota')) {
            displayMessage =
              'The store database temporarily reached its daily quota limit. Please try again later.';
          } else if (inner.includes('permission')) {
            displayMessage =
              'Order verification was rejected by server security rules. Please verify your cart items, promo code, and sign-in session, then try again.';
          }
        } catch {
          // Keep default helpful message
        }
      } else if (rawMsg) {
        displayMessage = rawMsg;
      }

      addToast('error', 'Checkout Could Not Be Completed', displayMessage);
    } finally {
      submittingRef.current = false;
      setPlacingOrder(false);
    }
  };

  if (placedReceipt) {
    return (
      <main className="min-h-[75vh] bg-[#FAFAFA] flex items-center justify-center px-4 sm:px-6 py-10 sm:py-16">
        <div className="max-w-lg w-full bg-white border border-zinc-200 rounded-2xl p-6 sm:p-10 text-center space-y-5">
          <div className="w-12 h-12 rounded-full bg-emerald-50 text-emerald-700 flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <div className="space-y-2">
            <p className="text-xs tracking-[0.2em] uppercase text-zinc-500">Order Placed · India</p>
            <h1 className="font-display text-3xl sm:text-4xl font-medium text-zinc-950">
              Thank You for Your Order
            </h1>
            <p className="text-sm text-zinc-600">
              Order{' '}
              <span className="font-mono font-semibold text-zinc-950">
                {placedReceipt.orderNumber}
              </span>{' '}
              ({placedReceipt.itemCount} {placedReceipt.itemCount === 1 ? 'item' : 'items'}) has been placed and is queued for dispatch across India.
            </p>
          </div>

          <div className="bg-zinc-50 border border-zinc-200/80 rounded-xl p-4 text-left space-y-2.5 text-xs">
            <div className="flex justify-between gap-4">
              <span className="text-zinc-500 shrink-0">Order Reference ID</span>
              <span className="font-mono text-zinc-900 truncate">{placedReceipt.orderId}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-500">Subtotal</span>
              <span className="font-mono text-zinc-900 tabular-nums">
                {formatINR(placedReceipt.subtotal)}
              </span>
            </div>
            {placedReceipt.discountAmount > 0 && (
              <div className="flex justify-between text-emerald-700">
                <span>Discount ({placedReceipt.promoCode})</span>
                <span className="font-mono tabular-nums">
                  -{formatINR(placedReceipt.discountAmount)}
                </span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-zinc-500">Shipping (India)</span>
              <span className="font-mono text-zinc-900 tabular-nums">
                {placedReceipt.shippingCost === 0 ? 'Free' : formatINR(placedReceipt.shippingCost)}
              </span>
            </div>
            <div className="flex justify-between pt-2 border-t border-zinc-200">
              <span className="text-zinc-700 font-medium">Total Payable on Delivery (INR)</span>
              <span className="font-mono font-semibold text-zinc-950 tabular-nums">
                {formatINR(placedReceipt.total)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-500">Payment Method</span>
              <span className="font-medium text-zinc-900">Cash on Delivery (COD)</span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-500">Payment Status</span>
              <span className="font-medium text-amber-700">Pending</span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-500">Order Status</span>
              <span className="font-medium text-zinc-900">Placed</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-zinc-500 shrink-0">Estimated Delivery</span>
              <span className="font-medium text-zinc-900 text-right">
                {placedReceipt.estimatedDelivery}
              </span>
            </div>
            <div className="pt-2 border-t border-zinc-200 text-zinc-600">
              Payment will be collected at the time of delivery.
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 pt-2">
            <button
              onClick={() =>
                navigate({ name: 'account', tab: 'track', orderNumber: placedReceipt.orderNumber })
              }
              className="flex-1 py-3 px-5 bg-zinc-950 text-white text-sm font-medium rounded-lg hover:bg-zinc-800 transition-colors cursor-pointer"
            >
              Track Order
            </button>
            <button
              onClick={() => navigate({ name: 'shop' })}
              className="flex-1 py-3 px-5 border border-zinc-300 text-zinc-900 text-sm font-medium rounded-lg hover:border-zinc-900 transition-colors cursor-pointer"
            >
              Continue Shopping
            </button>
          </div>
        </div>
      </main>
    );
  }

  if (cart.length === 0) {
    return (
      <main className="min-h-[70vh] bg-[#FAFAFA] flex flex-col items-center justify-center px-6 text-center">
        <h1 className="font-display text-4xl text-zinc-950">Your Bag Is Empty</h1>
        <p className="text-sm text-zinc-500 mt-2">Add garments to proceed to checkout.</p>
        <button
          onClick={() => navigate({ name: 'shop' })}
          className="mt-6 px-6 py-2.5 bg-zinc-950 text-white text-sm font-medium rounded-lg cursor-pointer"
        >
          Browse Collection
        </button>
      </main>
    );
  }

  return (
    <main className="bg-[#FAFAFA] min-h-screen py-8 sm:py-16">
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-10">
        <button
          onClick={() => navigate({ name: 'shop' })}
          className="inline-flex items-center gap-2 text-xs font-medium text-zinc-600 hover:text-zinc-950 mb-5 sm:mb-8 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Return to Collection</span>
        </button>

        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-6 sm:mb-10">
          <div>
            <h1 className="font-display text-3xl sm:text-4xl font-medium text-zinc-950">
              Checkout
            </h1>
            <p className="text-xs text-zinc-500 mt-1">
              India (INR ₹) · Estimated delivery: {siteSettings.estimatedDeliveryDays || '3–5 business days'} ({estimatedWindow})
            </p>
          </div>
          <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white border border-zinc-200 text-xs font-medium text-zinc-800 w-fit">
            <Truck className="w-3.5 h-3.5 text-zinc-900 shrink-0" />
            <span>
              {siteSettings.deliveryAvailable === false
                ? 'Deliveries Temporarily Paused'
                : 'Delivery Available Across India'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-10 items-start">
          {/* Left Form */}
          <div className="lg:col-span-7 space-y-6">
            {!user && (
              <div className="bg-white border border-zinc-200 rounded-2xl p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h2 className="text-sm font-semibold text-zinc-950">
                    Sign in to Place Your Order
                  </h2>
                  <p className="text-xs text-zinc-500 mt-1">
                    Verified Google authentication protects your order history, live tracking, and server-validated INR pricing.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={loginWithGoogle}
                  className="px-5 py-2.5 bg-zinc-950 text-white text-xs font-medium rounded-lg hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Sign in with Google
                </button>
              </div>
            )}

            <form
              id="checkout-form"
              onSubmit={handleSubmitOrder}
              className="bg-white border border-zinc-200/80 rounded-2xl p-4 sm:p-8 space-y-7 sm:space-y-8"
            >
              {/* 1. Contact Details */}
              <div className="space-y-4">
                <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-900">
                  1. Contact Details
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                      Full Name *
                    </label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={100}
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="Aarav Sharma"
                      className="w-full px-3.5 py-2.5 text-base sm:text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-zinc-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                      Mobile Number (India +91) *
                    </label>
                    <div className="flex items-stretch">
                      <span className="inline-flex items-center px-3 text-xs font-mono font-medium bg-zinc-100 border border-r-0 border-zinc-300 rounded-l-lg text-zinc-700 select-none">
                        +91
                      </span>
                      <input
                        type="tel"
                        inputMode="numeric"
                        required
                        maxLength={10}
                        value={customerMobile}
                        onChange={(e) =>
                          setCustomerMobile(e.target.value.replace(/\D/g, '').slice(0, 10))
                        }
                        placeholder="9876543210"
                        className="w-full min-w-0 px-3.5 py-2.5 text-base sm:text-sm font-mono border border-zinc-300 rounded-r-lg focus:outline-none focus:border-zinc-950 placeholder:font-sans"
                      />
                    </div>
                    {customerMobile.length > 0 && !isValidIndianMobile(customerMobile) && (
                      <p className="text-[11px] text-red-600 mt-1">
                        Enter a valid 10-digit Indian mobile number (starts with 6–9).
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                      Email Address *
                    </label>
                    <input
                      type="email"
                      required
                      maxLength={120}
                      value={customerEmail}
                      onChange={(e) => setCustomerEmail(e.target.value)}
                      placeholder="aarav@example.in"
                      className="w-full px-3.5 py-2.5 text-base sm:text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-zinc-950"
                    />
                  </div>
                </div>
              </div>

              {/* 2. India Delivery Address */}
              <div className="space-y-4 pt-6 border-t border-zinc-200/80">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-900">
                    2. India Delivery Address
                  </h2>
                  <span className="text-[11px] text-zinc-500">Country: India</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                      House / Flat Number *
                    </label>
                    <input
                      type="text"
                      required
                      minLength={1}
                      maxLength={100}
                      value={houseNumber}
                      onChange={(e) => setHouseNumber(e.target.value)}
                      placeholder="Flat 402, Sea Breeze Residency"
                      className="w-full px-3.5 py-2.5 text-base sm:text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-zinc-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                      Street / Area *
                    </label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      maxLength={160}
                      value={streetArea}
                      onChange={(e) => setStreetArea(e.target.value)}
                      placeholder="14th Road, Bandra West"
                      className="w-full px-3.5 py-2.5 text-base sm:text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-zinc-950"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                      Landmark (Optional)
                    </label>
                    <input
                      type="text"
                      maxLength={120}
                      value={landmark}
                      onChange={(e) => setLandmark(e.target.value)}
                      placeholder="Near Pali Hill Circle"
                      className="w-full px-3.5 py-2.5 text-base sm:text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-zinc-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                      City *
                    </label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={80}
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder="Mumbai"
                      className="w-full px-3.5 py-2.5 text-base sm:text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-zinc-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                      State / Union Territory *
                    </label>
                    <select
                      required
                      value={stateRegion}
                      onChange={(e) => setStateRegion(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-base sm:text-sm bg-white border border-zinc-300 rounded-lg focus:outline-none focus:border-zinc-950"
                    >
                      <option value="">Select Indian State / UT</option>
                      {INDIA_STATES_AND_UTS.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                      PIN Code (6 Digits) *
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        inputMode="numeric"
                        required
                        maxLength={6}
                        value={pinCode}
                        onChange={(e) => {
                          const next = e.target.value.replace(/\D/g, '').slice(0, 6);
                          setPinCode(next);
                          if (pinResult && pinResult.pinCode !== next) {
                            setPinResult(null);
                          }
                        }}
                        placeholder="400050"
                        className="flex-1 min-w-0 px-3.5 py-2.5 text-base sm:text-sm font-mono border border-zinc-300 rounded-lg focus:outline-none focus:border-zinc-950 placeholder:font-sans"
                      />
                      <button
                        type="button"
                        disabled={checkingPin || pinCode.length !== 6}
                        onClick={() => checkPinServiceability(pinCode)}
                        className="px-3.5 py-2 text-xs font-medium bg-zinc-900 text-white rounded-lg hover:bg-zinc-800 disabled:opacity-40 cursor-pointer shrink-0 inline-flex items-center gap-1.5"
                      >
                        {checkingPin ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <MapPin className="w-3.5 h-3.5" />
                        )}
                        <span>Check</span>
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                      Delivery Note (Optional)
                    </label>
                    <input
                      type="text"
                      maxLength={500}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Call before delivery / Leave at security gate"
                      className="w-full px-3.5 py-2.5 text-base sm:text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-zinc-950"
                    />
                  </div>
                </div>

                {pinResult && (
                  <div
                    className={`rounded-xl px-4 py-3 border text-xs flex items-start gap-2.5 ${
                      pinResult.serviceable
                        ? 'bg-emerald-50/70 border-emerald-200 text-emerald-800'
                        : 'bg-red-50/70 border-red-200 text-red-700'
                    }`}
                  >
                    {pinResult.serviceable ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <p className="font-medium">{pinResult.message}</p>
                      {pinResult.serviceable && (
                        <p className="text-[11px] opacity-90 mt-0.5">
                          Estimated delivery window: {estimatedWindow}
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* 3. Payment Method (Cash on Delivery Only) */}
              <div className="space-y-4 pt-6 border-t border-zinc-200/80">
                <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-900">
                  3. Payment Method
                </h2>

                <div className="p-4 sm:p-5 rounded-xl border border-zinc-950 bg-zinc-50/90 ring-1 ring-zinc-950/90 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-lg bg-zinc-950 text-white flex items-center justify-center shrink-0">
                        <Banknote className="w-4 h-4" />
                      </div>
                      <div>
                        <p className="text-xs font-semibold tracking-[0.14em] uppercase text-zinc-950">
                          CASH ON DELIVERY
                        </p>
                        <p className="text-xs text-zinc-600 mt-0.5">
                          Pay securely when your order arrives at your doorstep.
                        </p>
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Selected</span>
                    </span>
                  </div>

                  <label className="flex items-start gap-3 pt-3 border-t border-zinc-200/80 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      required
                      checked={codConfirmed}
                      onChange={(e) => setCodConfirmed(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-zinc-400 text-zinc-950 focus:ring-zinc-950 cursor-pointer shrink-0"
                    />
                    <span className="text-xs font-medium text-zinc-800 leading-relaxed">
                      I agree to pay the order amount upon delivery.
                    </span>
                  </label>
                </div>
              </div>
            </form>
          </div>

          {/* Right Order Summary */}
          <aside className="lg:col-span-5 bg-white border border-zinc-200/80 rounded-2xl p-4 sm:p-8 space-y-6 lg:sticky lg:top-24">
            <h2 className="font-display text-2xl font-medium text-zinc-950">Order Summary</h2>

            <ul className="divide-y divide-zinc-100 max-h-72 overflow-y-auto pr-1">
              {cart.map((item) => (
                <li
                  key={`${item.productId}-${item.size}-${item.color}`}
                  className="py-3.5 first:pt-0 flex items-center gap-3.5"
                >
                  <ResilientImage
                    src={item.image}
                    alt={item.name}
                    className="w-14 h-18 object-cover rounded-lg bg-zinc-100 shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-zinc-950 truncate">{item.name}</p>
                    <p className="text-xs text-zinc-500">
                      {item.size} · {item.color} · Qty {item.quantity}
                    </p>
                  </div>
                  <span className="text-sm font-mono tabular-nums font-medium text-zinc-950">
                    {formatINR(item.price * item.quantity)}
                  </span>
                </li>
              ))}
            </ul>

            {/* Promo Code Input */}
            <div className="pt-4 border-t border-zinc-200/80 space-y-2">
              <label className="text-xs font-medium text-zinc-700 flex items-center gap-1.5">
                <Tag className="w-3.5 h-3.5" />
                <span>Promo Code</span>
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={promoInput}
                  onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                  placeholder="KOVA15"
                  className="flex-1 min-w-0 px-3 py-2 text-sm sm:text-xs font-mono uppercase border border-zinc-300 rounded-lg focus:outline-none focus:border-zinc-950"
                />
                <button
                  type="button"
                  disabled={promoChecking || !promoInput.trim()}
                  onClick={handleApplyPromo}
                  className="px-4 py-2 text-xs font-medium bg-zinc-900 text-white rounded-lg hover:bg-zinc-800 disabled:opacity-40 cursor-pointer shrink-0"
                >
                  {promoChecking ? 'Checking...' : 'Apply'}
                </button>
              </div>
              {promoError && <p className="text-xs text-red-600">{promoError}</p>}
              {appliedPromo && promoEvaluation.eligible && (
                <div className="flex items-center justify-between text-xs text-emerald-700 pt-1">
                  <span>
                    Code <span className="font-mono font-semibold">{appliedPromo.code}</span>{' '}
                    applied ({appliedPromo.type === 'percentage' ? `${appliedPromo.value}% off` : `${formatINR(appliedPromo.value)} off`})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setAppliedPromo(null);
                      setPromoInput('');
                      setPromoError('');
                    }}
                    className="text-zinc-500 underline cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              )}
              {appliedPromo && !promoEvaluation.eligible && (
                <div className="flex items-center justify-between text-xs text-amber-700 pt-1 gap-2">
                  <span>
                    {promoEvaluation.reason || `Minimum order of ${formatINR(appliedPromo.minOrderAmount)} required for ${appliedPromo.code}.`}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setAppliedPromo(null);
                      setPromoInput('');
                    }}
                    className="text-zinc-500 underline cursor-pointer shrink-0"
                  >
                    Remove
                  </button>
                </div>
              )}
            </div>

            {/* Financial Breakdown */}
            <div className="pt-4 border-t border-zinc-200/80 space-y-2.5 text-sm">
              <div className="flex justify-between text-zinc-600">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">{formatINR(orderTotals.subtotal)}</span>
              </div>
              {discountAmount > 0 && activePromoCode && (
                <div className="flex justify-between text-emerald-700">
                  <span>Discount ({activePromoCode})</span>
                  <span className="font-mono tabular-nums">-{formatINR(discountAmount)}</span>
                </div>
              )}
              <div className="flex justify-between text-zinc-600">
                <span>Shipping (India)</span>
                <span className="font-mono tabular-nums">
                  {shippingCost === 0 ? 'Free' : formatINR(shippingCost)}
                </span>
              </div>
              <div className="flex justify-between text-zinc-600">
                <span>Payment Method</span>
                <span className="font-medium text-zinc-900">Cash on Delivery</span>
              </div>
              <div className="flex justify-between text-lg font-semibold text-zinc-950 pt-3 border-t border-zinc-200">
                <span>Payable on Delivery</span>
                <span className="font-mono tabular-nums">{formatINR(finalTotal)}</span>
              </div>
              <p className="text-[11px] text-zinc-500">
                Inclusive of all applicable Indian taxes · {formatINR(finalTotal, { decimals: true })} INR
              </p>
            </div>

            <button
              type="submit"
              form="checkout-form"
              disabled={placingOrder || !user || !codConfirmed || siteSettings.deliveryAvailable === false}
              className="w-full py-3.5 px-6 bg-zinc-950 text-white text-sm font-semibold tracking-[0.12em] uppercase rounded-lg hover:bg-zinc-800 transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer"
            >
              {placingOrder ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Lock className="w-4 h-4" />
              )}
              <span>{placingOrder ? 'Placing Order...' : 'PLACE ORDER'}</span>
            </button>

            <p className="text-[11px] text-zinc-500 text-center leading-relaxed">
              Pay securely in cash when your order arrives at your doorstep. Prices and promo codes are verified server-side.
            </p>
          </aside>
        </div>
      </div>
    </main>
  );
}
