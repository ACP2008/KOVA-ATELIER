import React, { useMemo, useState } from 'react';
import { Eye, Truck, X } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { updateOrderByAdmin } from '../../lib/firestoreService';
import {
  formatINR,
  formatIndiaDate,
  formatIndiaDateTime,
  formatIndianAddressLines,
  formatIndianMobile,
  getPaymentMethodLabel,
  getPaymentMethodShortLabel,
  INDIA_SHIPPING_PROVIDERS,
  normalizeOrderStatusForTracking,
  normalizePaymentStatus,
} from '../../lib/indiaLocale';
import { Order, OrderStatus, PaymentStatus } from '../../types';
import { ResilientImage } from '../ui/ResilientImage';

const ORDER_STATUSES: OrderStatus[] = [
  'Placed',
  'Confirmed',
  'Processing',
  'Shipped',
  'Delivered',
  'Cancelled',
];

const PAYMENT_STATUSES: ('Pending' | 'Paid' | 'Failed')[] = ['Pending', 'Paid', 'Failed'];

interface AdminOrdersProps {
  globalSearch: string;
}

export function AdminOrders({ globalSearch }: AdminOrdersProps) {
  const { adminOrders, addToast } = useStore();
  const [statusFilter, setStatusFilter] = useState<'All' | OrderStatus>('All');
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [adminNotes, setAdminNotes] = useState('');
  const [shippingProvider, setShippingProvider] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [estimatedDelivery, setEstimatedDelivery] = useState('');

  const filteredOrders = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    return adminOrders.filter((o) => {
      const normalizedStatus = normalizeOrderStatusForTracking(o.status);
      if (statusFilter !== 'All' && normalizedStatus !== statusFilter) return false;
      if (
        q &&
        !o.orderNumber.toLowerCase().includes(q) &&
        !o.customerName.toLowerCase().includes(q) &&
        !o.customerEmail.toLowerCase().includes(q) &&
        !(o.shippingAddress.pinCode || o.shippingAddress.postalCode || '').includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [adminOrders, statusFilter, globalSearch]);

  const openOrderDrawer = (order: Order) => {
    setSelectedOrder(order);
    setAdminNotes(order.notes || '');
    setShippingProvider(order.shippingProvider || '');
    setTrackingNumber(order.trackingNumber || '');
    setEstimatedDelivery(order.estimatedDelivery || '');
  };

  const handleStatusChange = async (order: Order, nextStatus: OrderStatus) => {
    setUpdatingId(order.id);
    try {
      await updateOrderByAdmin(order, { status: nextStatus });
      if (selectedOrder?.id === order.id) {
        setSelectedOrder({ ...order, status: nextStatus });
      }
      addToast('success', 'Order Status Updated', `${order.orderNumber} is now ${nextStatus}.`);
    } catch {
      addToast('error', 'Update Failed', 'Could not update order status.');
    } finally {
      setUpdatingId(null);
    }
  };

  const handlePaymentStatusChange = async (order: Order, nextPay: PaymentStatus) => {
    setUpdatingId(order.id);
    try {
      await updateOrderByAdmin(order, { paymentStatus: nextPay });
      if (selectedOrder?.id === order.id) {
        setSelectedOrder({ ...order, paymentStatus: nextPay });
      }
      addToast('success', 'Payment Status Updated', `${order.orderNumber} payment marked ${nextPay}.`);
    } catch {
      addToast('error', 'Update Failed', 'Could not update payment status.');
    } finally {
      setUpdatingId(null);
    }
  };

  const handleSaveShippingAndNotes = async () => {
    if (!selectedOrder) return;
    setUpdatingId(selectedOrder.id);
    try {
      await updateOrderByAdmin(selectedOrder, {
        notes: adminNotes,
        shippingProvider,
        trackingNumber,
        estimatedDelivery,
      });
      setSelectedOrder({
        ...selectedOrder,
        notes: adminNotes,
        shippingProvider: shippingProvider.trim(),
        trackingNumber: trackingNumber.trim(),
        estimatedDelivery: estimatedDelivery.trim(),
      });
      addToast(
        'success',
        'Fulfillment Updated',
        `Saved courier tracking and notes on ${selectedOrder.orderNumber}.`
      );
    } catch {
      addToast('error', 'Save Failed', 'Could not save shipping details or notes.');
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-zinc-950 dark:text-white tracking-tight">
          Order Management
        </h1>
        <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
          Manage Cash on Delivery (COD) orders, mark payments Paid upon collection, and update India courier tracking.
        </p>
      </div>

      {/* Status Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1.5">
        {(['All', ...ORDER_STATUSES] as const).map((s) => (
          <button
            key={s}
            onClick={() => setStatusFilter(s)}
            className={`px-3 sm:px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              statusFilter === s
                ? 'bg-zinc-950 dark:bg-white text-white dark:text-zinc-950'
                : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-zinc-800'
            }`}
          >
            {s}
          </button>
        ))}
      </div>

      {/* Orders Table */}
      <div className="glass-panel border border-zinc-200/80 dark:border-zinc-800/80 rounded-2xl overflow-hidden min-w-0">
        {filteredOrders.length === 0 ? (
          <div className="py-16 text-center px-6">
            <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">No orders found</p>
            <p className="text-xs text-zinc-500 mt-1">
              {statusFilter === 'All'
                ? 'Customer orders placed through checkout will appear here in real time.'
                : `No orders currently have status "${statusFilter}".`}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs whitespace-nowrap">
              <thead>
                <tr className="border-b border-zinc-200/80 dark:border-zinc-800 text-zinc-500">
                  <th className="py-3.5 px-5 font-medium">Order #</th>
                  <th className="py-3.5 px-3 font-medium">Customer</th>
                  <th className="py-3.5 px-3 font-medium">Date (IST)</th>
                  <th className="py-3.5 px-3 font-medium">Method</th>
                  <th className="py-3.5 px-3 font-medium">Payment Status</th>
                  <th className="py-3.5 px-3 font-medium">Order Status</th>
                  <th className="py-3.5 px-3 text-right font-medium">Amount (INR)</th>
                  <th className="py-3.5 px-5 text-right font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                {filteredOrders.map((order) => {
                  const normalizedPay = normalizePaymentStatus(order.paymentStatus);
                  const normalizedOrdStatus = normalizeOrderStatusForTracking(order.status);
                  return (
                    <tr key={order.id} className="hover:bg-zinc-50/70 dark:hover:bg-zinc-800/40">
                      <td className="py-3.5 px-5 font-mono font-semibold text-zinc-950 dark:text-white whitespace-nowrap">
                        {order.orderNumber}
                      </td>
                      <td className="py-3.5 px-3">
                        <p className="font-medium text-zinc-900 dark:text-zinc-100">{order.customerName}</p>
                        <p className="text-[11px] text-zinc-500">
                          {order.shippingAddress.city}
                          {order.shippingAddress.state ? `, ${order.shippingAddress.state}` : ''}
                          {(order.shippingAddress.pinCode || order.shippingAddress.postalCode)
                            ? ` · ${order.shippingAddress.pinCode || order.shippingAddress.postalCode}`
                            : ''}
                        </p>
                      </td>
                      <td className="py-3.5 px-3 font-mono text-zinc-500 whitespace-nowrap">
                        {formatIndiaDate(order.createdAt)}
                      </td>
                      <td className="py-3.5 px-3">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800/70 font-mono text-[11px] font-semibold text-zinc-800 dark:text-zinc-200">
                          {getPaymentMethodShortLabel(order.paymentMethod)}
                        </span>
                      </td>
                      <td className="py-3.5 px-3">
                        <select
                          disabled={updatingId === order.id}
                          value={normalizedPay}
                          onChange={(e) =>
                            handlePaymentStatusChange(order, e.target.value as PaymentStatus)
                          }
                          className="px-2.5 py-1 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-medium cursor-pointer"
                        >
                          {PAYMENT_STATUSES.map((ps) => (
                            <option key={ps} value={ps}>
                              {ps}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-3.5 px-3">
                        <select
                          disabled={updatingId === order.id}
                          value={normalizedOrdStatus}
                          onChange={(e) => handleStatusChange(order, e.target.value as OrderStatus)}
                          className="px-2.5 py-1 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-medium cursor-pointer"
                        >
                          {ORDER_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono font-semibold tabular-nums text-zinc-950 dark:text-white">
                        {formatINR(order.total)}
                      </td>
                      <td className="py-3.5 px-5 text-right">
                        <button
                          onClick={() => openOrderDrawer(order)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 hover:border-zinc-900 dark:hover:border-zinc-300 text-xs cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Inspect</span>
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

      {/* Order Detail Drawer */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-xs"
            onClick={() => setSelectedOrder(null)}
          />
          <aside className="relative w-full max-w-[100vw] sm:max-w-xl bg-white dark:bg-zinc-900 border-l border-zinc-200 dark:border-zinc-800 h-[100dvh] flex flex-col shadow-2xl text-xs">
            <div className="px-4 sm:px-6 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <h2 className="font-mono text-base font-semibold text-zinc-950 dark:text-white truncate">
                  {selectedOrder.orderNumber}
                </h2>
                <p className="text-zinc-500 mt-0.5 truncate">
                  Placed {formatIndiaDateTime(selectedOrder.createdAt)}
                </p>
              </div>
              <button
                onClick={() => setSelectedOrder(null)}
                className="p-1.5 text-zinc-400 hover:text-zinc-900 dark:hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
              {/* Status Controls */}
              <div className="grid grid-cols-1 min-[376px]:grid-cols-2 gap-3">
                <div>
                  <label className="block text-zinc-500 mb-1.5">Order Status</label>
                  <select
                    value={normalizeOrderStatusForTracking(selectedOrder.status)}
                    onChange={(e) =>
                      handleStatusChange(selectedOrder, e.target.value as OrderStatus)
                    }
                    className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-medium"
                  >
                    {ORDER_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-zinc-500 mb-1.5">Payment Status</label>
                  <select
                    value={normalizePaymentStatus(selectedOrder.paymentStatus)}
                    onChange={(e) =>
                      handlePaymentStatusChange(selectedOrder, e.target.value as PaymentStatus)
                    }
                    className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-medium"
                  >
                    {PAYMENT_STATUSES.map((ps) => (
                      <option key={ps} value={ps}>
                        {ps}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Customer Details & Indian Address */}
              <div className="p-4 rounded-xl bg-zinc-50 dark:bg-zinc-800/50 border border-zinc-200/70 dark:border-zinc-800 space-y-1.5">
                <p className="font-semibold text-zinc-900 dark:text-white uppercase tracking-wider text-[11px]">
                  Customer &amp; India Shipping Address
                </p>
                <p className="font-medium text-sm text-zinc-950 dark:text-white">
                  {selectedOrder.customerName}
                </p>
                <p className="text-zinc-600 dark:text-zinc-400">{selectedOrder.customerEmail}</p>
                <p className="font-mono text-zinc-600 dark:text-zinc-400">
                  {formatIndianMobile(selectedOrder.customerPhone)}
                </p>
                <div className="text-zinc-600 dark:text-zinc-400 pt-1 space-y-0.5">
                  {formatIndianAddressLines(selectedOrder.shippingAddress).map((line, i) => (
                    <p key={i}>{line}</p>
                  ))}
                </div>
                <div className="pt-2 border-t border-zinc-200/70 dark:border-zinc-700/70 space-y-0.5">
                  <p className="text-zinc-600 dark:text-zinc-400">
                    Payment Method:{' '}
                    <strong className="text-zinc-900 dark:text-white">
                      {getPaymentMethodShortLabel(selectedOrder.paymentMethod)} ({getPaymentMethodLabel(selectedOrder.paymentMethod)})
                    </strong>
                  </p>
                  <p className="text-[11px] text-zinc-500">
                    Mark payment as Paid only after COD payment is collected upon delivery.
                  </p>
                </div>
              </div>

              {/* Ordered Items */}
              <div className="space-y-3">
                <p className="font-semibold text-zinc-900 dark:text-white uppercase tracking-wider text-[11px]">
                  Ordered Garments ({selectedOrder.items.length})
                </p>
                <div className="divide-y divide-zinc-200/70 dark:divide-zinc-800 border border-zinc-200/70 dark:border-zinc-800 rounded-xl overflow-hidden">
                  {selectedOrder.items.map((item, idx) => (
                    <div key={`${item.productId}-${idx}`} className="p-3 flex items-center gap-3">
                      <ResilientImage
                        src={item.image}
                        alt={item.name}
                        className="w-11 h-14 rounded-lg object-cover bg-zinc-100 shrink-0"
                      />
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-zinc-950 dark:text-white truncate">
                          {item.name}
                        </p>
                        <p className="text-zinc-500 mt-0.5">
                          {item.sku} · {item.size} · {item.color} · Qty {item.quantity}
                        </p>
                      </div>
                      <span className="font-mono font-semibold tabular-nums">
                        {formatINR(item.price * item.quantity)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Financial Summary */}
              <div className="space-y-2 pt-3 border-t border-zinc-200 dark:border-zinc-800">
                <div className="flex justify-between text-zinc-500">
                  <span>Subtotal</span>
                  <span className="font-mono tabular-nums">{formatINR(selectedOrder.subtotal)}</span>
                </div>
                {selectedOrder.discountAmount > 0 && (
                  <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
                    <span>Discount ({selectedOrder.promoCode})</span>
                    <span className="font-mono tabular-nums">
                      -{formatINR(selectedOrder.discountAmount)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between text-zinc-500">
                  <span>Shipping (India)</span>
                  <span className="font-mono tabular-nums">
                    {selectedOrder.shippingCost === 0
                      ? 'Free'
                      : formatINR(selectedOrder.shippingCost)}
                  </span>
                </div>
                <div className="flex justify-between text-sm font-semibold text-zinc-950 dark:text-white pt-2 border-t border-zinc-200 dark:border-zinc-800">
                  <span>Total (INR)</span>
                  <span className="font-mono tabular-nums">{formatINR(selectedOrder.total)}</span>
                </div>
              </div>

              {/* India Courier Tracking & Notes */}
              <div className="space-y-3 pt-3 border-t border-zinc-200 dark:border-zinc-800">
                <div className="flex items-center gap-1.5 font-semibold text-zinc-900 dark:text-white uppercase tracking-wider text-[11px]">
                  <Truck className="w-3.5 h-3.5" />
                  <span>India Courier Tracking &amp; Notes</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-zinc-500 mb-1">Shipping Provider</label>
                    <select
                      value={shippingProvider}
                      onChange={(e) => setShippingProvider(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                    >
                      <option value="">Not assigned</option>
                      {INDIA_SHIPPING_PROVIDERS.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-zinc-500 mb-1">AWB / Tracking Number</label>
                    <input
                      type="text"
                      maxLength={80}
                      value={trackingNumber}
                      onChange={(e) => setTrackingNumber(e.target.value)}
                      placeholder="Enter real courier AWB"
                      className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-transparent font-mono"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-zinc-500 mb-1">Estimated Delivery</label>
                    <input
                      type="text"
                      maxLength={80}
                      value={estimatedDelivery}
                      onChange={(e) => setEstimatedDelivery(e.target.value)}
                      placeholder="e.g. 3–5 business days"
                      className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-transparent"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block font-medium text-zinc-700 dark:text-zinc-300">
                    Fulfillment / Delivery Notes
                  </label>
                  <textarea
                    rows={3}
                    maxLength={500}
                    value={adminNotes}
                    onChange={(e) => setAdminNotes(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-transparent"
                  />
                </div>

                <button
                  onClick={handleSaveShippingAndNotes}
                  disabled={updatingId === selectedOrder.id}
                  className="px-4 py-2 rounded-lg bg-zinc-950 dark:bg-white text-white dark:text-zinc-950 font-medium cursor-pointer disabled:opacity-50"
                >
                  Save Fulfillment Details
                </button>
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
