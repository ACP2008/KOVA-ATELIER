import React, { useEffect, useState } from 'react';
import { Banknote, Check, LogOut, Package, Search, Shield, Truck, User } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { cancelOrderByCustomer, updateUserProfileFields } from '../../lib/firestoreService';
import {
  formatINR,
  formatIndiaDate,
  formatIndianAddressLines,
  formatIndianMobile,
  getPaymentMethodLabel,
  INDIA_STATES_AND_UTS,
  isValidIndianMobile,
  isValidIndianPinCode,
  normalizeIndianMobile,
  normalizeOrderStatusForTracking,
  normalizePaymentStatus,
} from '../../lib/indiaLocale';
import { Order, OrderStatus } from '../../types';
import { ResilientImage } from '../ui/ResilientImage';

const TRACK_STEPS: OrderStatus[] = ['Placed', 'Confirmed', 'Processing', 'Shipped', 'Delivered'];

export function AccountPage() {
  const {
    route,
    navigate,
    user,
    isAdmin,
    userProfile,
    customerOrders,
    loginWithGoogle,
    logout,
    addToast,
    requestConfirm,
  } = useStore();

  const initialTab = route.name === 'account' && route.tab ? route.tab : 'orders';
  const [activeTab, setActiveTab] = useState<'orders' | 'track' | 'profile'>(initialTab);
  const [trackQuery, setTrackQuery] = useState(
    route.name === 'account' && route.orderNumber ? route.orderNumber : ''
  );

  // Indian Profile & Address form state
  const [displayName, setDisplayName] = useState('');
  const [mobile, setMobile] = useState('');
  const [houseNumber, setHouseNumber] = useState('');
  const [streetArea, setStreetArea] = useState('');
  const [landmark, setLandmark] = useState('');
  const [city, setCity] = useState('');
  const [stateRegion, setStateRegion] = useState('');
  const [pinCode, setPinCode] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  useEffect(() => {
    if (route.name === 'account') {
      if (route.tab) setActiveTab(route.tab);
      if (route.orderNumber) setTrackQuery(route.orderNumber);
    }
  }, [route]);

  useEffect(() => {
    if (userProfile) {
      setDisplayName(userProfile.displayName || '');
      setMobile(normalizeIndianMobile(userProfile.phone || ''));
      setHouseNumber(userProfile.houseNumber || '');
      setStreetArea(userProfile.streetArea || userProfile.address || '');
      setLandmark(userProfile.landmark || '');
      setCity(userProfile.city || '');
      setStateRegion(
        userProfile.state && INDIA_STATES_AND_UTS.includes(userProfile.state)
          ? userProfile.state
          : ''
      );
      setPinCode((userProfile.pinCode || userProfile.postalCode || '').replace(/\D/g, '').slice(0, 6));
    }
  }, [userProfile]);

  const trackedOrder: Order | undefined = trackQuery.trim()
    ? customerOrders.find(
        (o) => o.orderNumber.toLowerCase() === trackQuery.trim().toLowerCase()
      )
    : customerOrders[0];

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;

    if (mobile.trim() && !isValidIndianMobile(mobile)) {
      addToast(
        'error',
        'Invalid Indian Mobile Number',
        'Enter a valid 10-digit Indian mobile number starting with 6–9.'
      );
      return;
    }

    if (pinCode.trim() && !isValidIndianPinCode(pinCode)) {
      addToast(
        'error',
        'Invalid PIN Code',
        'Enter a valid 6-digit Indian PIN code (starting with 1–9).'
      );
      return;
    }

    const formattedPhone = mobile.trim() ? formatIndianMobile(mobile) : '';
    const combinedAddress = [
      houseNumber.trim(),
      streetArea.trim(),
      landmark.trim() ? `Near ${landmark.trim()}` : '',
    ]
      .filter(Boolean)
      .join(', ');

    setSavingProfile(true);
    try {
      await updateUserProfileFields(user.uid, {
        displayName: displayName.trim(),
        phone: formattedPhone,
        address: combinedAddress,
        houseNumber: houseNumber.trim(),
        streetArea: streetArea.trim(),
        landmark: landmark.trim(),
        city: city.trim(),
        state: stateRegion,
        postalCode: pinCode.trim(),
        pinCode: pinCode.trim(),
      });
      addToast('success', 'Profile Saved', 'Your Indian delivery details have been updated.');
    } catch {
      addToast('error', 'Save Failed', 'Unable to update profile details.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleCancelOrder = (order: Order) => {
    requestConfirm({
      title: `Cancel Order ${order.orderNumber}?`,
      message: 'This will permanently cancel your placed order. You cannot undo this action.',
      confirmLabel: 'Cancel Order',
      destructive: true,
      onConfirm: async () => {
        try {
          await cancelOrderByCustomer(order.id);
          addToast('info', 'Order Cancelled', `${order.orderNumber} has been cancelled.`);
        } catch {
          addToast('error', 'Cancellation Failed', 'Only newly placed orders can be cancelled.');
        }
      },
    });
  };

  if (!user) {
    return (
      <main className="min-h-[75vh] bg-[#FAFAFA] flex items-center justify-center px-6 py-16">
        <div className="max-w-md w-full bg-white border border-zinc-200 rounded-2xl p-8 text-center space-y-5">
          <div className="w-12 h-12 rounded-full bg-zinc-100 flex items-center justify-center mx-auto text-zinc-700">
            <User className="w-5 h-5" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-display text-3xl font-medium text-zinc-950">Client Account</h1>
            <p className="text-sm text-zinc-600 leading-relaxed">
              Sign in with your Google account to view your order history, track deliveries across India in real time, and manage saved shipping addresses.
            </p>
          </div>
          <button
            onClick={loginWithGoogle}
            className="w-full py-3 px-6 bg-zinc-950 text-white text-sm font-medium rounded-lg hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            Continue with Google
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="bg-[#FAFAFA] min-h-screen py-8 sm:py-16">
      <div className="max-w-[1160px] mx-auto px-4 sm:px-6 lg:px-10">
        {/* Account Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 sm:gap-6 pb-6 sm:pb-8 border-b border-zinc-200/80">
          <div className="min-w-0">
            <p className="text-[11px] sm:text-xs tracking-[0.18em] uppercase text-zinc-500">
              Client Portal · India
            </p>
            <h1 className="font-display text-2xl sm:text-4xl font-medium text-zinc-950 mt-1 break-words">
              {userProfile?.displayName || user.displayName || 'Welcome'}
            </h1>
            <p className="text-xs text-zinc-500 mt-1 truncate">{user.email}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
            {isAdmin && (
              <button
                onClick={() => navigate({ name: 'admin', section: 'overview' })}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-zinc-950 text-white rounded-lg hover:bg-zinc-800 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Shield className="w-3.5 h-3.5" />
                <span>Admin Dashboard</span>
              </button>
            )}
            <button
              onClick={logout}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium border border-zinc-300 text-zinc-700 rounded-lg hover:border-zinc-900 transition-colors cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>

        {/* Section Tabs */}
        <div className="flex flex-wrap sm:inline-flex items-center gap-1 p-1 bg-zinc-200/60 rounded-lg my-6 sm:my-8 w-full sm:w-fit">
          {(
            [
              { id: 'orders', label: `Order History (${customerOrders.length})` },
              { id: 'track', label: 'Order Tracking' },
              { id: 'profile', label: 'Profile & Address' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex-1 sm:flex-none text-center px-3 sm:px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-white text-zinc-950 shadow-xs'
                  : 'text-zinc-600 hover:text-zinc-950'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Tab 1: Order History */}
        {activeTab === 'orders' && (
          <div className="space-y-4">
            {customerOrders.length === 0 ? (
              <div className="bg-white border border-zinc-200/80 rounded-2xl p-12 text-center space-y-3">
                <Package className="w-8 h-8 text-zinc-400 mx-auto stroke-[1.4]" />
                <h2 className="font-display text-2xl text-zinc-950">No orders placed yet</h2>
                <p className="text-sm text-zinc-500">
                  Once you place an order, it will appear here with live status updates.
                </p>
                <button
                  onClick={() => navigate({ name: 'shop' })}
                  className="mt-2 px-5 py-2.5 bg-zinc-950 text-white text-xs font-medium rounded-lg cursor-pointer"
                >
                  Shop Collection
                </button>
              </div>
            ) : (
              customerOrders.map((order) => (
                <div
                  key={order.id}
                  className="bg-white border border-zinc-200/80 rounded-2xl p-4 sm:p-6 space-y-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4 pb-4 border-b border-zinc-100">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-zinc-500">
                      <span className="font-mono font-semibold text-sm text-zinc-950">
                        {order.orderNumber}
                      </span>
                      <span>·</span>
                      <span>{formatIndiaDate(order.createdAt)}</span>
                      <span>·</span>
                      <span className="font-medium text-zinc-900">{order.status}</span>
                      <span>·</span>
                      <span>
                        Payment Method:{' '}
                        <strong className="font-medium text-zinc-900">
                          {getPaymentMethodLabel(order.paymentMethod)}
                        </strong>
                      </span>
                      <span>·</span>
                      <span>
                        Payment Status:{' '}
                        <strong
                          className={`font-medium ${
                            normalizePaymentStatus(order.paymentStatus) === 'Paid'
                              ? 'text-emerald-700'
                              : normalizePaymentStatus(order.paymentStatus) === 'Failed'
                                ? 'text-red-600'
                                : 'text-amber-700'
                          }`}
                        >
                          {normalizePaymentStatus(order.paymentStatus)}
                        </strong>
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono font-semibold text-base text-zinc-950 tabular-nums">
                        {formatINR(order.total)}
                      </span>
                      <button
                        onClick={() => {
                          setTrackQuery(order.orderNumber);
                          setActiveTab('track');
                        }}
                        className="text-xs font-medium text-zinc-900 underline underline-offset-4 cursor-pointer"
                      >
                        Track
                      </button>
                      {(order.status === 'Placed' || order.status === 'Pending') && (
                        <button
                          onClick={() => handleCancelOrder(order)}
                          className="text-xs font-medium text-red-600 hover:text-red-700 cursor-pointer"
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </div>

                  {order.status !== 'Cancelled' &&
                    normalizePaymentStatus(order.paymentStatus) !== 'Paid' && (
                      <div className="flex items-center gap-2 text-[11px] text-zinc-700 bg-amber-50/70 border border-amber-200/80 px-3.5 py-2 rounded-lg">
                        <Banknote className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                        <span>Payment will be collected at the time of delivery.</span>
                      </div>
                    )}

                  {(order.shippingProvider || order.trackingNumber) && (
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-zinc-600 bg-zinc-50 px-3.5 py-2 rounded-lg border border-zinc-200/70">
                      {order.shippingProvider && (
                        <span>
                          Courier: <strong className="text-zinc-900">{order.shippingProvider}</strong>
                        </span>
                      )}
                      {order.trackingNumber && (
                        <span className="font-mono">
                          AWB / Tracking: <strong className="text-zinc-900">{order.trackingNumber}</strong>
                        </span>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {order.items.map((item, idx) => (
                      <div key={`${item.productId}-${idx}`} className="flex items-center gap-3">
                        <ResilientImage
                          src={item.image}
                          alt={item.name}
                          className="w-12 h-16 object-cover rounded-lg bg-zinc-100 shrink-0"
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-zinc-950 truncate">{item.name}</p>
                          <p className="text-[11px] text-zinc-500">
                            {item.size} · {item.color} · Qty {item.quantity}
                          </p>
                          <p className="text-xs font-mono text-zinc-700 tabular-nums">
                            {formatINR(item.price * item.quantity)}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* Tab 2: Order Tracking */}
        {activeTab === 'track' && (
          <div className="bg-white border border-zinc-200/80 rounded-2xl p-4 sm:p-8 space-y-6 sm:space-y-8">
            <div className="flex flex-col sm:flex-row gap-3 max-w-lg">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={trackQuery}
                  onChange={(e) => setTrackQuery(e.target.value)}
                  placeholder="Enter order number (e.g. KV-2026-1042)"
                  className="w-full pl-10 pr-4 py-2.5 text-base sm:text-sm font-mono border border-zinc-300 rounded-lg focus:outline-none focus:border-zinc-950"
                />
              </div>
            </div>

            {!trackedOrder ? (
              <p className="text-sm text-zinc-500">
                {customerOrders.length === 0
                  ? 'You do not have any orders to track yet.'
                  : `No order found matching "${trackQuery}".`}
              </p>
            ) : (
              <div className="space-y-8">
                <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-zinc-200/80">
                  <div>
                    <p className="text-xs text-zinc-500">
                      Tracking Order · Placed {formatIndiaDate(trackedOrder.createdAt)}
                    </p>
                    <h2 className="font-mono text-xl font-semibold text-zinc-950">
                      {trackedOrder.orderNumber}
                    </h2>
                  </div>
                  <div className="text-right">
                    <p className="text-xs text-zinc-500">Current Status</p>
                    <p className="text-sm font-semibold text-zinc-950">{trackedOrder.status}</p>
                  </div>
                </div>

                {trackedOrder.status === 'Cancelled' ? (
                  <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800">
                    This order was cancelled. Please contact concierge if you need assistance placing a new order.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-5 gap-4">
                    {TRACK_STEPS.map((step, idx) => {
                      const normalizedStep = normalizeOrderStatusForTracking(trackedOrder.status);
                      const currentIdx = TRACK_STEPS.indexOf(normalizedStep);
                      const completed = idx <= currentIdx;
                      return (
                        <div key={step} className="flex sm:flex-col items-center gap-3 sm:text-center">
                          <div
                            className={`w-9 h-9 rounded-full flex items-center justify-center text-xs font-mono border transition-colors ${
                              completed
                                ? 'bg-zinc-950 text-white border-zinc-950'
                                : 'bg-white text-zinc-400 border-zinc-300'
                            }`}
                          >
                            {completed ? <Check className="w-4 h-4" /> : idx + 1}
                          </div>
                          <div>
                            <p
                              className={`text-xs font-medium ${
                                completed ? 'text-zinc-950' : 'text-zinc-400'
                              }`}
                            >
                              {step}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {trackedOrder.status !== 'Cancelled' && (
                  <div className="p-4 rounded-xl bg-amber-50/70 border border-amber-200/80 flex items-center gap-3 text-xs text-amber-950">
                    <Banknote className="w-4 h-4 text-amber-700 shrink-0" />
                    <span>
                      {normalizePaymentStatus(trackedOrder.paymentStatus) === 'Paid'
                        ? 'Cash on Delivery payment has been collected and marked Paid.'
                        : 'Payment will be collected at the time of delivery.'}
                    </span>
                  </div>
                )}

                {(trackedOrder.shippingProvider ||
                  trackedOrder.trackingNumber ||
                  trackedOrder.estimatedDelivery) && (
                  <div className="p-4 rounded-xl bg-zinc-50 border border-zinc-200/80 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-zinc-700">
                    <div className="flex items-center gap-2 font-semibold text-zinc-900">
                      <Truck className="w-4 h-4" />
                      <span>Delivery &amp; Courier Details</span>
                    </div>
                    {trackedOrder.shippingProvider && (
                      <span>
                        Provider: <strong className="text-zinc-950">{trackedOrder.shippingProvider}</strong>
                      </span>
                    )}
                    {trackedOrder.trackingNumber && (
                      <span className="font-mono">
                        Tracking / AWB: <strong className="text-zinc-950">{trackedOrder.trackingNumber}</strong>
                      </span>
                    )}
                    {trackedOrder.estimatedDelivery && (
                      <span>
                        Estimated Delivery: <strong className="text-zinc-950">{trackedOrder.estimatedDelivery}</strong>
                      </span>
                    )}
                  </div>
                )}

                {/* Products Ordered */}
                <div className="space-y-3 pt-4 border-t border-zinc-100">
                  <p className="text-xs font-semibold uppercase tracking-wider text-zinc-900">
                    Products Ordered ({trackedOrder.items.length})
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {trackedOrder.items.map((item, idx) => (
                      <div
                        key={`${item.productId}-${idx}`}
                        className="flex items-center gap-3 p-3 rounded-xl bg-zinc-50/80 border border-zinc-200/70"
                      >
                        <ResilientImage
                          src={item.image}
                          alt={item.name}
                          className="w-12 h-16 object-cover rounded-lg bg-zinc-100 shrink-0"
                        />
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-medium text-zinc-950 truncate">{item.name}</p>
                          <p className="text-[11px] text-zinc-500">
                            {item.size} · {item.color} · Qty {item.quantity}
                          </p>
                          <p className="text-xs font-mono font-medium text-zinc-900 tabular-nums mt-0.5">
                            {formatINR(item.price * item.quantity)}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-4 border-t border-zinc-100 text-xs text-zinc-600">
                  <div className="space-y-0.5">
                    <p className="font-semibold uppercase tracking-wider text-zinc-900 mb-1.5">
                      Delivery Information
                    </p>
                    <p className="font-medium text-zinc-900">{trackedOrder.customerName}</p>
                    {formatIndianAddressLines(trackedOrder.shippingAddress).map((line, i) => (
                      <p key={i}>{line}</p>
                    ))}
                    <p className="font-mono pt-1">{formatIndianMobile(trackedOrder.customerPhone)}</p>
                  </div>
                  <div className="space-y-1">
                    <p className="font-semibold uppercase tracking-wider text-zinc-900 mb-1.5">
                      Payment &amp; Order Summary (INR)
                    </p>
                    <p>
                      Payment Method:{' '}
                      <span className="font-medium text-zinc-900">
                        {getPaymentMethodLabel(trackedOrder.paymentMethod)}
                      </span>
                    </p>
                    <p>
                      Payment Status:{' '}
                      <span className="font-medium text-zinc-900">
                        {normalizePaymentStatus(trackedOrder.paymentStatus)}
                      </span>
                    </p>
                    <p>
                      Subtotal: <span className="font-mono tabular-nums">{formatINR(trackedOrder.subtotal)}</span>
                    </p>
                    {trackedOrder.discountAmount > 0 && (
                      <p className="text-emerald-700">
                        Discount ({trackedOrder.promoCode}): -{formatINR(trackedOrder.discountAmount)}
                      </p>
                    )}
                    <p>
                      Shipping:{' '}
                      <span className="font-mono tabular-nums">
                        {trackedOrder.shippingCost === 0 ? 'Free' : formatINR(trackedOrder.shippingCost)}
                      </span>
                    </p>
                    <p className="font-semibold text-zinc-950 pt-1">
                      Total Amount: <span className="font-mono tabular-nums">{formatINR(trackedOrder.total)}</span>
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Tab 3: Profile & Saved Indian Address */}
        {activeTab === 'profile' && (
          <form
            onSubmit={handleSaveProfile}
            className="bg-white border border-zinc-200/80 rounded-2xl p-4 sm:p-8 max-w-2xl space-y-5"
          >
            <div>
              <h2 className="font-display text-xl sm:text-2xl font-medium text-zinc-950">
                Saved Profile &amp; India Delivery Details
              </h2>
              <p className="text-xs text-zinc-500 mt-1">
                Pre-fills your Indian address and mobile number at checkout.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">Full Name</label>
                <input
                  type="text"
                  maxLength={100}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Aarav Sharma"
                  className="w-full px-3.5 py-2.5 text-base sm:text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-zinc-950"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                  Mobile Number (India +91)
                </label>
                <div className="flex items-stretch">
                  <span className="inline-flex items-center px-3 text-xs font-mono font-medium bg-zinc-100 border border-r-0 border-zinc-300 rounded-l-lg text-zinc-700 select-none">
                    +91
                  </span>
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    value={mobile}
                    onChange={(e) => setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
                    placeholder="9876543210"
                    className="w-full min-w-0 px-3.5 py-2.5 text-base sm:text-sm font-mono border border-zinc-300 rounded-r-lg focus:outline-none focus:border-zinc-950 placeholder:font-sans"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                  House / Flat Number
                </label>
                <input
                  type="text"
                  maxLength={100}
                  value={houseNumber}
                  onChange={(e) => setHouseNumber(e.target.value)}
                  placeholder="Flat 402, Sea Breeze"
                  className="w-full px-3.5 py-2.5 text-base sm:text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-zinc-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                  Street / Area
                </label>
                <input
                  type="text"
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
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">City</label>
                <input
                  type="text"
                  maxLength={80}
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="Mumbai"
                  className="w-full px-3.5 py-2.5 text-base sm:text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-zinc-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                  State / Union Territory
                </label>
                <select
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
                  PIN Code (6 Digits)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={pinCode}
                  onChange={(e) => setPinCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="400050"
                  className="w-full px-3.5 py-2.5 text-base sm:text-sm font-mono border border-zinc-300 rounded-lg focus:outline-none focus:border-zinc-950 placeholder:font-sans"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={savingProfile}
              className="px-6 py-2.5 bg-zinc-950 text-white text-sm font-medium rounded-lg hover:bg-zinc-800 transition-colors disabled:opacity-50 cursor-pointer"
            >
              {savingProfile ? 'Saving...' : 'Save Changes'}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
