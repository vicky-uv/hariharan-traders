export const API = process.env.NEXT_PUBLIC_API_URL || "/api-proxy";

export type Role = "owner" | "manager" | "cashier";

export const ROLE_LABELS: Record<Role, string> = {
  owner: "Owner",
  manager: "Manager",
  cashier: "Cashier",
};

export type StaffUser = {
  id: number;
  business_id: number;
  full_name: string;
  username: string;
  role: Role;
  is_active: boolean;
  last_login_at: string | null;
  created_at: string;
};

export type AuthSession = {
  token: string;
  token_type: string;
  staff: StaffUser;
  business_id: number;
  business: BusinessProfile;
};

export type AuthStatus = {
  setup_required: boolean;
  business_name: string | null;
};

export type AuditLog = {
  id: number;
  business_id: number | null;
  staff_id: number | null;
  actor_name: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  summary: string | null;
  details: Record<string, unknown> | null;
  ip_address: string | null;
  created_at: string;
};

export type BusinessProfile = {
  id: number;
  name: string;
  address: string | null;
  phone: string | null;
  gstin: string | null;
  upi_id: string | null;
  invoice_footer: string | null;
};

export type Product = {
  id: number;
  name: string;
  variety: string | null;
  brand: string | null;
  is_active: boolean;
};

export type SKU = {
  id: number;
  product_id: number;
  product_name: string;
  sku: string;
  pack_size_kg: string;
  selling_price: string | null;
  wholesale_price: string | null;
  purchase_cost: string | null;
  stock_packs: number;
  stock_kg: string;
  loose_stock_kg: string;
  reorder_level_packs: number;
  is_active: boolean;
};

export type Customer = {
  id: number;
  name: string;
  phone: string | null;
  customer_type: "retail" | "wholesale";
  opening_balance: string;
  total_billed: string;
  total_paid: string;
  outstanding_balance: string;
};

export type Supplier = {
  id: number;
  name: string;
  phone: string | null;
  is_active: boolean;
};

export type InventoryTransaction = {
  id: number;
  sku_id: number;
  sku: string;
  product_name: string;
  pack_size_kg: string;
  supplier_id: number | null;
  supplier_name: string | null;
  transaction_type: string;
  quantity_change_packs: number;
  quantity_change_kg: string;
  weight_change_kg: string;
  unit_cost: string | null;
  reference_type: string | null;
  reference_id: number | null;
  note: string | null;
  created_at: string;
};

export type SaleItem = {
  id: number;
  sku_id: number;
  sku: string;
  product_name: string;
  pack_size_kg: string;
  quantity_packs: number;
  returned_packs: number;
  net_packs: number;
  quantity_kg: string | null;
  returned_kg: string;
  net_kg: string | null;
  total_kg: string;
  unit_price: string;
  line_total: string;
};

export type Sale = {
  id: number;
  bill_number: string;
  customer_id: number | null;
  customer_name: string | null;
  customer_type: "retail" | "wholesale" | null;
  walk_in_name: string | null;
  walk_in_phone: string | null;
  channel: string;
  status: string;
  payment_status: "paid" | "partial" | "credit" | "cancelled";
  subtotal_amount: string;
  discount_amount: string;
  extra_charges: string;
  extra_charges_label: string | null;
  total_amount: string;
  returned_amount: string;
  net_total: string;
  paid_amount: string;
  balance_due: string;
  notes: string | null;
  created_at: string;
  items: SaleItem[];
};

export type DailySummary = {
  period: "daily" | "weekly" | "monthly" | "custom";
  report_date: string;
  start_date: string;
  end_date: string;
  bills_count: number;
  cancelled_count: number;
  total_sales_amount: string;
  total_packs_sold: number;
  total_kg_sold: string;
  cash_collected: string;
  upi_collected: string;
  card_collected: string;
  bank_transfer_collected: string;
  total_collected: string;
  new_credit_given: string;
  estimated_cost: string;
  estimated_profit: string;
  items_missing_cost_count: number;
  low_stock_skus: SKU[];
};

export type PaymentAllocation = {
  sale_id: number;
  bill_number: string;
  amount: string;
};

export type Payment = {
  id: number;
  customer_id: number | null;
  customer_name: string | null;
  amount: string;
  method: string;
  reference: string | null;
  notes: string | null;
  created_at: string;
  allocations: PaymentAllocation[];
};

export type CustomerStatementEntry = {
  entry_type: "bill" | "payment" | "refund" | "cancelled_bill" | "opening_balance";
  date: string;
  reference: string;
  description: string;
  debit: string;
  credit: string;
  running_balance: string;
};

export type StocktakeResult = {
  previous_packs: number;
  counted_packs: number;
  delta_packs: number;
  previous_loose_kg: string;
  counted_loose_kg: string;
  delta_loose_kg: string;
  transaction: InventoryTransaction | null;
  kg_transaction: InventoryTransaction | null;
};

export type CustomerStatement = {
  customer: Customer;
  entries: CustomerStatementEntry[];
};

export async function readError(response: Response): Promise<string> {
  try {
    const body = await response.json();
    if (Array.isArray(body.detail)) {
      return body.detail.map((item: { msg?: string }) => item.msg ?? "Invalid input").join(", ");
    }
    return body.detail ?? "Request failed";
  } catch {
    return `Request failed (${response.status})`;
  }
}

export function formatMoney(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const num = Number(value);
  if (Number.isNaN(num)) return String(value);
  return `₹${num.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatKg(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "0";
  const num = Number(value);
  if (Number.isNaN(num)) return String(value);
  return num.toLocaleString("en-IN", { maximumFractionDigits: 3 });
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
