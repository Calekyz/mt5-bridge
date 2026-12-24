// @ts-nocheck
const BASE_URL = "/v1";

export interface PaymentConfig {
  exchangeRate: number;
  mpesa: {
    tillNumber: string;
    businessName: string;
    paybillNumber?: string;
    accountName?: string;
  };
  binance: {
    binanceId?: string;
    walletAddress: string;
    walletProvider: string;
    network: string;
    minDeposit: string;
  };
  stkPushConfigured: boolean;
  isSimulationMode: boolean;
}

export interface ProductPlanInfo {
  id: string;
  name: string;
  usdPrice: number;
  exchangeRate: number;
  kesAmount: number;
  formattedKes: string;
  billing: string;
  subtitle: string;
  badge?: string;
  highlighted?: boolean;
  color?: string;
  features: string[];
}

export interface PaymentRecordDTO {
  id: string;
  userId: string;
  userEmail: string;
  userName?: string;
  productId: string;
  productName: string;
  usdPrice: number;
  exchangeRate: number;
  kesAmount: number;
  paymentMethod: 'mpesa_automated' | 'mpesa_manual' | 'binance_usdt';
  phoneNumber?: string;
  merchantRequestId?: string;
  checkoutRequestId?: string;
  mpesaReceiptNumber?: string;
  transactionHash?: string;
  binanceId?: string;
  smsMessage?: string;
  notes?: string;
  status: 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'CANCELLED' | 'EXPIRED';
  statusMessage?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

const DEFAULT_PRODUCTS: ProductPlanInfo[] = [
  {
    id: 'pc',
    name: 'PC Version',
    usdPrice: 115,
    exchangeRate: 129,
    kesAmount: 14835,
    formattedKes: '14,835',
    billing: 'one-time',
    subtitle: 'Full access on desktop MT5',
    badge: 'PC ACCESS',
    highlighted: false,
    features: [
      'Full access on PC / Desktop MT5',
      'All 4 trading algorithms',
      'Risk Guard auto-protection',
      'Lifetime PC access',
      'Priority email support',
    ],
  },
  {
    id: 'mobile',
    name: 'Mobile Version',
    usdPrice: 150,
    exchangeRate: 129,
    kesAmount: 19350,
    formattedKes: '19,350',
    billing: 'one-time',
    subtitle: 'Full access on mobile MT5',
    badge: 'MOBILE ACCESS',
    highlighted: true,
    features: [
      'Full access on mobile MT5',
      'All 4 trading algorithms',
      'Risk Guard auto-protection',
      'Lifetime mobile access',
      'Priority email support',
    ],
  },
];

export async function fetchPaymentConfig(): Promise<PaymentConfig> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 1200);

  try {
    const res = await fetch(`${BASE_URL}/payments/config`, { signal: controller.signal });
    clearTimeout(timeoutId);
    const data = await res.json();
    if (data.success && data.config) {
      return data.config;
    }
  } catch (err) {
    clearTimeout(timeoutId);
  }
  return {
    exchangeRate: 129,
    mpesa: {
      tillNumber: '372203',
      businessName: 'Pipnex Payment Agent'
    },
    binance: {
      binanceId: '1067841957',
      walletAddress: 'TVvYRDdPyQCCg22onuaau56rS5PNP3Gx7s',
      walletProvider: 'OKX USDT (TRC20)',
      network: 'USDT (TRC20)',
      minDeposit: '10 USDT'
    },
    stkPushConfigured: false,
    isSimulationMode: true
  };
}

export async function fetchProductsCatalogue(): Promise<ProductPlanInfo[]> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 1200);

  try {
    const res = await fetch(`${BASE_URL}/payments/products`, { signal: controller.signal });
    clearTimeout(timeoutId);
    const data = await res.json();
    if (data.success && Array.isArray(data.products) && data.products.length > 0) {
      return data.products;
    }
  } catch (err) {
    clearTimeout(timeoutId);
  }
  return DEFAULT_PRODUCTS;
}

export async function initiateMpesaStkPush(params: {
  productId: string;
  phoneNumber: string;
  userId?: string;
  userEmail?: string;
  userName?: string;
  customKesAmount?: number;
  customUsdPrice?: number;
}): Promise<{
  success: boolean;
  paymentId?: string;
  merchantRequestId?: string;
  checkoutRequestId?: string;
  externalReference?: string;
  kesAmount?: number;
  usdPrice?: number;
  productName?: string;
  message?: string;
  error?: string;
}> {
  try {
    const res = await fetch(`${BASE_URL}/payments/mpesa/stk-push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params)
    });
    const data = await res.json();
    return data;
  } catch (err: any) {
    return { success: false, error: err.message || 'Network error' };
  }
}

export async function submitManualPayment(params: {
  productId: string;
  paymentMethod: 'mpesa_manual' | 'binance_usdt';
  amountSent: string | number;
  transactionRef?: string;
  binanceId?: string;
  smsMessage?: string;
  userId?: string;
  userEmail?: string;
  userName?: string;
}): Promise<{
  success: boolean;
  payment?: PaymentRecordDTO;
  message?: string;
  error?: string;
}> {
  try {
    const res = await fetch(`${BASE_URL}/payments/manual/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params)
    });
    const data = await res.json();
    return data;
  } catch (err: any) {
    return { success: false, error: err.message || 'Network error' };
  }
}

export async function pollPaymentStatus(paymentId: string, forceComplete = false): Promise<{
  success: boolean;
  payment?: PaymentRecordDTO;
  isCompleted?: boolean;
  isFailed?: boolean;
  plan?: string;
  error?: string;
}> {
  try {
    const url = forceComplete 
      ? `${BASE_URL}/payments/status/${paymentId}?forceComplete=true`
      : `${BASE_URL}/payments/status/${paymentId}`;
    const res = await fetch(url);
    const data = await res.json();
    return data;
  } catch (err: any) {
    return { success: false, error: err.message || 'Network error' };
  }
}

export async function verifyMpesaStkPush(paymentId: string, receiptCode?: string): Promise<{
  success: boolean;
  payment?: PaymentRecordDTO;
  isCompleted?: boolean;
  message?: string;
  error?: string;
}> {
  try {
    const res = await fetch(`${BASE_URL}/payments/verify-stk/${paymentId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ receiptCode })
    });
    return await res.json();
  } catch (err: any) {
    return { success: false, error: err.message || 'Network error' };
  }
}

export async function simulateCompletePayment(paymentId: string, receiptNumber?: string): Promise<{
  success: boolean;
  payment?: PaymentRecordDTO;
  message?: string;
}> {
  try {
    const res = await fetch(`${BASE_URL}/payments/simulate-complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paymentId, receiptNumber })
    });
    return await res.json();
  } catch (err: any) {
    return { success: false };
  }
}

export async function fetchUserPaymentHistory(userEmail: string): Promise<PaymentRecordDTO[]> {
  try {
    const res = await fetch(`${BASE_URL}/payments/user/${encodeURIComponent(userEmail)}`);
    const data = await res.json();
    if (data.success && Array.isArray(data.payments)) {
      return data.payments;
    }
  } catch (err) {
    console.error('Error fetching user payment history:', err);
  }
  return [];
}

export async function fetchAdminPayments(): Promise<PaymentRecordDTO[]> {
  try {
    const res = await fetch(`${BASE_URL}/payments/admin/all`);
    const data = await res.json();
    if (data.success && Array.isArray(data.payments)) {
      return data.payments;
    }
  } catch (err) {
    console.error('Error fetching admin payments:', err);
  }
  return [];
}

export async function adminVerifyPayment(paymentId: string, action: 'approve' | 'reject', notes?: string) {
  try {
    const res = await fetch(`${BASE_URL}/payments/admin/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paymentId, action, notes })
    });
    return await res.json();
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}
