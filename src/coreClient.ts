import type {
    CatalogItem,
    CatalogResponse,
    OrderCreateResponse,
    OrderStatusResponse,
    UserOrdersResponse,
    PaginationInfo,
    OrderRetryResponse,
    VoucherValidationResponse,
    BotBalanceResponse,
    OrderCheckPaymentResponse,
    VoucherItem,
    CreateVoucherInput,
    UpdateVoucherInput,
    UserProfile,
    UserProfileResponse,
    AccountsListResponse,
    AccountLoginStartResponse,
    GiftAccountItem,
    FeaturedBundleConfig,
    FeaturedBundleResponse,
    SaveFeaturedBundleInput
} from "./types";
import type { Language } from "./i18n";
import { config } from "./config";

export class CoreClient {
    private readonly baseUrl: string;
    private featuredCache = new Map<string, { data: FeaturedBundleConfig; expiresAt: number }>();
    private featuredImageCache: { updatedAt: string; buffer: Buffer; mimetype: string } | null = null;

    constructor(baseUrl: string) {
        this.baseUrl = baseUrl.replace(/\/$/, "");
    }

    /**
     * Builds default headers with internal X-Webhook-Secret authentication.
     */
    private authHeaders(extra?: Record<string, string>): Record<string, string> {
        const headers: Record<string, string> = {};
        if (config.WEBHOOK_SECRET) {
            headers["X-Webhook-Secret"] = config.WEBHOOK_SECRET;
        }
        if (extra) {
            Object.assign(headers, extra);
        }
        return headers;
    }

    /**
     * Clears cached featured bundle config and image bytes.
     */
    invalidateFeaturedCache(): void {
        this.featuredCache.clear();
        this.featuredImageCache = null;
    }

    /**
     * Fetches the active catalog from the core service.
     */
    async getCatalog(currencyOrRetries?: string | number, retriesCount = 3): Promise<CatalogItem[]> {
        const currency = typeof currencyOrRetries === "string" ? currencyOrRetries : undefined;
        const retries = typeof currencyOrRetries === "number" ? currencyOrRetries : retriesCount;
        const query = currency ? `?currency=${encodeURIComponent(currency)}` : "";

        for (let attempt = 1; attempt <= retries; attempt++) {
            try {
                const res = await fetch(`${this.baseUrl}/api/catalog${query}`, {
                    headers: this.authHeaders(),
                    signal: AbortSignal.timeout(10000)
                });
                if (!res.ok) {
                    const errBody = await res.text();
                    throw new Error(`Failed to fetch catalog: ${res.status} ${errBody}`);
                }
                const data = (await res.json()) as CatalogResponse;
                return data.items;
            } catch (err) {
                if (attempt === retries) throw err;
                console.warn(`[CoreClient] getCatalog attempt ${attempt} failed, retrying in 1.5s...`);
                await new Promise((r) => setTimeout(r, 1500));
            }
        }
        return [];
    }

    /**
     * Creates an order with unique nominal code in core service.
     */
    async createOrder(
        gamertag: string,
        itemName: string,
        platformUserId: string,
        voucherCode?: string
    ): Promise<OrderCreateResponse> {
        const res = await fetch(`${this.baseUrl}/api/orders`, {
            method: "POST",
            headers: this.authHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({
                platform: "whatsapp",
                platformUserId,
                gamertag,
                itemName,
                voucherCode: voucherCode || undefined
            }),
            signal: AbortSignal.timeout(15000)
        });

        const data = (await res.json()) as { success: boolean; message?: string } & OrderCreateResponse;
        if (!res.ok || !data.success) {
            throw new Error(data.message || `Failed to create order (${res.status})`);
        }

        return data;
    }

    /**
     * Checks order status by ID.
     */
    async getOrderStatus(orderId: string): Promise<OrderStatusResponse["order"]> {
        const res = await fetch(`${this.baseUrl}/api/orders/${encodeURIComponent(orderId)}`, {
            headers: this.authHeaders(),
            signal: AbortSignal.timeout(10000)
        });
        const data = (await res.json()) as OrderStatusResponse & { message?: string };
        if (!res.ok || !data.success) {
            throw new Error(data.message || `Order #${orderId} not found`);
        }
        return data.order;
    }

    /**
     * Fetches recent orders for a platform user, supporting optional server-side pagination.
     */
    async getUserOrders(
        platformUserId: string,
        options?: { page?: number; limit?: number } | number
    ): Promise<OrderStatusResponse["order"][] & { pagination?: PaginationInfo }> {
        const url = new URL(`${this.baseUrl}/api/orders/user/${encodeURIComponent(platformUserId)}`);
        if (typeof options === "number") {
            url.searchParams.set("limit", options.toString());
        } else if (options) {
            if (options.page !== undefined) {
                url.searchParams.set("page", options.page.toString());
            }
            if (options.limit !== undefined) {
                url.searchParams.set("limit", options.limit.toString());
            }
        }
        const res = await fetch(url.toString(), {
            headers: this.authHeaders(),
            signal: AbortSignal.timeout(10000)
        });
        const data = (await res.json()) as UserOrdersResponse & { message?: string };
        if (!res.ok || !data.success) {
            throw new Error(data.message || `Failed to fetch orders for user (${res.status})`);
        }
        const orders = (data.orders || []) as OrderStatusResponse["order"][] & { pagination?: PaginationInfo };
        if (data.pagination) {
            orders.pagination = data.pagination;
        }
        return orders;
    }

    /**
     * Retries a single order that is in INSUFFICIENT_TOKENS or FAILED status.
     */
    async retryOrder(orderId: string, options?: { silent?: boolean }): Promise<OrderRetryResponse & { silent?: boolean }> {
        const res = await fetch(`${this.baseUrl}/api/orders/${encodeURIComponent(orderId)}/retry`, {
            method: "POST",
            headers: this.authHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({ silent: options?.silent ?? false }),
            signal: AbortSignal.timeout(15000)
        });
        const data = (await res.json()) as OrderRetryResponse & { message?: string; silent?: boolean };
        if (!res.ok || !data.success) {
            throw new Error(data.message || `Failed to retry order #${orderId} (${res.status})`);
        }
        return data;
    }

    /**
     * Manually marks an order as paid, bypassing the GoPay webhook.
     */
    async markOrderAsPaid(orderId: string, options?: { silent?: boolean }): Promise<{
        success: boolean;
        orderId: string;
        status: string;
        gamertag: string;
        itemName: string;
        totalNominal: number;
        silent?: boolean;
        message?: string;
    }> {
        const res = await fetch(`${this.baseUrl}/api/orders/${encodeURIComponent(orderId)}/paid`, {
            method: "POST",
            headers: this.authHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({ silent: options?.silent ?? false }),
            signal: AbortSignal.timeout(15000)
        });
        const data = (await res.json()) as {
            success: boolean;
            orderId: string;
            status: string;
            gamertag: string;
            itemName: string;
            totalNominal: number;
            silent?: boolean;
            message?: string;
        };
        if (!res.ok || !data.success) {
            throw new Error(data.message || `Failed to mark order #${orderId} as paid (${res.status})`);
        }
        return data;
    }


    /**
     * Cancels a pending order, releasing unique code and reverting voucher quota.
     */
    async cancelOrder(orderId: string, reason = "Cancelled by user", options?: { silent?: boolean; force?: boolean }): Promise<{
        success: boolean;
        orderId: string;
        status: string;
        previousStatus?: string;
        forced?: boolean;
        gamertag?: string;
        itemName?: string;
        totalNominal?: number;
        silent?: boolean;
        message?: string;
    }> {
        const res = await fetch(`${this.baseUrl}/api/orders/${encodeURIComponent(orderId)}/cancel`, {
            method: "POST",
            headers: this.authHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({
                reason,
                silent: options?.silent ?? false,
                force: options?.force ?? false,
            }),
            signal: AbortSignal.timeout(15000)
        });
        const data = (await res.json()) as {
            success: boolean;
            orderId: string;
            status: string;
            gamertag?: string;
            itemName?: string;
            totalNominal?: number;
            silent?: boolean;
            message?: string;
        };
        if (!res.ok || !data.success) {
            throw new Error(data.message || `Failed to cancel order #${orderId} (${res.status})`);
        }
        return data;
    }

    /**
     * Marks a paid failed/cancelled order as REFUNDED by Admin.
     */
    async markOrderRefunded(
        orderId: string,
        note?: string,
        options?: { silent?: boolean }
    ): Promise<{
        success: boolean;
        orderId: string;
        status: string;
        previousStatus?: string;
        refundedAt?: string | null;
        refundNote?: string | null;
        gamertag?: string;
        itemName?: string;
        totalNominal?: number;
        message?: string;
    }> {
        const res = await fetch(`${this.baseUrl}/api/orders/${encodeURIComponent(orderId)}/refund`, {
            method: "POST",
            headers: this.authHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({
                ...(note ? { note } : {}),
                silent: options?.silent ?? false,
            }),
            signal: AbortSignal.timeout(15000)
        });
        const data = (await res.json()) as {
            success: boolean;
            orderId: string;
            status: string;
            previousStatus?: string;
            refundedAt?: string | null;
            refundNote?: string | null;
            gamertag?: string;
            itemName?: string;
            totalNominal?: number;
            message?: string;
        };
        if (!res.ok || !data.success) {
            throw new Error(data.message || `Failed to mark order #${orderId} as refunded (${res.status})`);
        }
        return data;
    }

    /**
     * Updates an order's gamertag and re-enqueues it for gifting.
     */
    async updateOrderGamertag(orderId: string, gamertag: string, opts?: { silent?: boolean }): Promise<OrderRetryResponse> {
        const res = await fetch(`${this.baseUrl}/api/orders/${encodeURIComponent(orderId)}/update-gamertag`, {
            method: "POST",
            headers: this.authHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({
                gamertag,
                ...(opts?.silent !== undefined ? { silent: opts.silent } : {}),
            }),
            signal: AbortSignal.timeout(15000)
        });
        const data = (await res.json()) as OrderRetryResponse & { message?: string };
        if (!res.ok || !data.success) {
            throw new Error(data.message || `Failed to update gamertag for order #${orderId} (${res.status})`);
        }
        return data;
    }


    /**
     * Fetches the dynamic QRIS PNG buffer directly from core service.
     */
    async getOrderQrPng(orderId: string): Promise<Buffer> {
        const res = await fetch(`${this.baseUrl}/api/orders/${encodeURIComponent(orderId)}/qr.png`, {
            headers: this.authHeaders(),
            signal: AbortSignal.timeout(10000)
        });
        if (!res.ok) {
            throw new Error(`Failed to fetch QRIS PNG for order #${orderId} (${res.status})`);
        }
        const arrayBuffer = await res.arrayBuffer();
        return Buffer.from(arrayBuffer);
    }


    /**
     * Validates a voucher code against an item name.
     */
    async validateVoucher(code: string, itemName: string): Promise<VoucherValidationResponse> {
        const res = await fetch(`${this.baseUrl}/api/vouchers/validate`, {
            method: "POST",
            headers: this.authHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({ code, itemName }),
            signal: AbortSignal.timeout(10000)
        });
        const data = (await res.json()) as VoucherValidationResponse & { message?: string };
        if (!res.ok || !data.success) {
            throw new Error(data.message || `Invalid voucher '${code}'`);
        }
        return data;
    }

    /**
     * Lists all vouchers (active and inactive) from core service.
     */
    async listVouchers(): Promise<VoucherItem[]> {
        const res = await fetch(`${this.baseUrl}/api/vouchers`, {
            method: "GET",
            headers: {
                "Content-Type": "application/json",
                "X-Webhook-Secret": config.WEBHOOK_SECRET
            },
            signal: AbortSignal.timeout(15000)
        });
        const data = (await res.json()) as { success: boolean; vouchers: VoucherItem[]; message?: string };
        if (!res.ok || !data.success) {
            throw new Error(data.message || `Failed to fetch vouchers (${res.status})`);
        }
        return data.vouchers;
    }

    /**
     * Creates a new voucher in core service.
     */
    async createVoucher(payload: CreateVoucherInput): Promise<VoucherItem> {
        const res = await fetch(`${this.baseUrl}/api/vouchers`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-Webhook-Secret": config.WEBHOOK_SECRET
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(15000)
        });
        const data = (await res.json()) as { success: boolean; voucher: VoucherItem; message?: string };
        if (!res.ok || !data.success) {
            throw new Error(data.message || `Failed to create voucher (${res.status})`);
        }
        return data.voucher;
    }

    /**
     * Updates an existing voucher in core service.
     */
    async updateVoucher(code: string, payload: UpdateVoucherInput): Promise<VoucherItem> {
        const res = await fetch(`${this.baseUrl}/api/vouchers/${encodeURIComponent(code)}`, {
            method: "PATCH",
            headers: {
                "Content-Type": "application/json",
                "X-Webhook-Secret": config.WEBHOOK_SECRET
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(15000)
        });
        const data = (await res.json()) as { success: boolean; voucher: VoucherItem; message?: string };
        if (!res.ok || !data.success) {
            throw new Error(data.message || `Failed to update voucher '${code}' (${res.status})`);
        }
        return data.voucher;
    }

    /**
     * Permanently deletes a voucher from core service database.
     */
    async deleteVoucher(code: string): Promise<boolean> {
        const res = await fetch(`${this.baseUrl}/api/vouchers/${encodeURIComponent(code)}`, {
            method: "DELETE",
            headers: {
                "Content-Type": "application/json",
                "X-Webhook-Secret": config.WEBHOOK_SECRET
            },
            signal: AbortSignal.timeout(15000)
        });
        const data = (await res.json()) as { success: boolean; message?: string };
        if (!res.ok || !data.success) {
            throw new Error(data.message || `Failed to delete voucher '${code}' (${res.status})`);
        }
        return true;
    }

    /**
     * Updates the global store-wide discount percentage (0-90).
     */
    async setGlobalDiscount(percent: number): Promise<number> {
        const res = await fetch(`${this.baseUrl}/api/vouchers/discount`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-Webhook-Secret": config.WEBHOOK_SECRET
            },
            body: JSON.stringify({ percent }),
            signal: AbortSignal.timeout(15000)
        });
        const data = (await res.json()) as { success: boolean; discountPercent?: number; message?: string };
        if (!res.ok || !data.success || typeof data.discountPercent !== "number") {
            throw new Error(data.message || `Failed to update global store discount (${res.status})`);
        }
        this.invalidateFeaturedCache();
        return data.discountPercent;
    }


    /**
     * Gets The Hive bot token balance and daily sales summary.
     */
    async getBalance(forceRefresh = false): Promise<BotBalanceResponse> {
        const url = `${this.baseUrl}/api/bot/balance${forceRefresh ? "?refresh=true" : ""}`;
        const res = await fetch(url, {
            headers: this.authHeaders(),
            signal: AbortSignal.timeout(forceRefresh ? 90000 : 15000)
        });
        const data = (await res.json()) as BotBalanceResponse & { message?: string };
        if (!res.ok || !data.success) {
            throw new Error(data.message || `Failed to fetch bot balance (${res.status})`);
        }
        return data;
    }

    /**
     * Triggers catalog synchronization from The Hive via gibot in core service.
     */
    async syncCatalog(notifyJid?: string): Promise<{ success: boolean; message: string; inProgress?: boolean }> {
        const query = notifyJid ? `?notifyJid=${encodeURIComponent(notifyJid)}` : "";
        const res = await fetch(`${this.baseUrl}/api/catalog/sync${query}`, {
            method: "GET",
            headers: this.authHeaders(),
            signal: AbortSignal.timeout(10000)
        });
        const data = (await res.json()) as any;
        if (!res.ok || !data.success) {
            throw new Error(data.error || data.message || `Failed to sync catalog (${res.status})`);
        }
        return data;
    }

    /**
     * Marks an order as manually completed (SUCCESS) without triggering gibot.
     */
    async manualCompleteOrder(orderId: string, options?: { silent?: boolean }): Promise<{
        success: boolean;
        orderId: string;
        status: string;
        gamertag: string;
        itemName: string;
        totalNominal: number;
        silent?: boolean;
        message?: string;
    }> {
        const res = await fetch(`${this.baseUrl}/api/orders/${encodeURIComponent(orderId)}/manual-complete`, {
            method: "POST",
            headers: this.authHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({ silent: options?.silent ?? false }),
            signal: AbortSignal.timeout(15000)
        });
        const data = (await res.json()) as any;
        if (!res.ok || !data.success) {
            throw new Error(data.message || `Failed to complete order #${orderId} (${res.status})`);
        }
        return data;
    }


    /**
     * Checks if a pending order has been paid by querying the core GoBiz payment verifier.
     */
    async checkOrderPayment(orderId: string): Promise<OrderCheckPaymentResponse> {
        const res = await fetch(`${this.baseUrl}/api/orders/${encodeURIComponent(orderId)}/check-payment`, {
            method: "POST",
            headers: this.authHeaders({ "Content-Type": "application/json" }),
            signal: AbortSignal.timeout(15000),
        });
        const data = (await res.json()) as OrderCheckPaymentResponse;
        return data;
    }

    /**
     * Aliases for order operations
     */
    async markOrderPaid(orderId: string, options?: { silent?: boolean }) {
        return this.markOrderAsPaid(orderId, options);
    }

    async reprocessOrder(orderId: string, options?: { silent?: boolean }) {
        return this.retryOrder(orderId, options);
    }

    async updateOrderStatus(orderId: string, status: string) {
        if (status === "COMPLETED" || status === "SUCCESS") {
            return this.manualCompleteOrder(orderId);
        }
        if (status === "CANCELLED") {
            return this.cancelOrder(orderId, `Status updated to ${status}`, { force: true });
        }
        if (status === "REFUNDED") {
            return this.markOrderRefunded(orderId);
        }
        throw new Error(`Unsupported status update: ${status}`);
    }

    /**
     * Gets user profile and preferences (gamertag, language) from core service.
     */
    async getUserProfile(platformUserId: string): Promise<UserProfile> {
        const url = `${this.baseUrl}/api/users/${encodeURIComponent(platformUserId)}`;
        const res = await fetch(url, {
            headers: this.authHeaders(),
            signal: AbortSignal.timeout(10000)
        });
        const data = (await res.json()) as UserProfileResponse;
        if (!res.ok || !data.success) {
            throw new Error(data.message || `Failed to fetch user profile (${res.status})`);
        }
        return data.user;
    }

    /**
     * Updates user profile and preferences (gamertag, language) in core service.
     */
    async updateUserProfile(
        platformUserId: string,
        data: { gamertag?: string | null; language?: Language; platform?: string }
    ): Promise<UserProfile> {
        const url = `${this.baseUrl}/api/users/${encodeURIComponent(platformUserId)}`;
        const res = await fetch(url, {
            method: "PUT",
            headers: this.authHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify(data),
            signal: AbortSignal.timeout(10000)
        });
        const result = (await res.json()) as UserProfileResponse;
        if (!res.ok || !result.success) {
            throw new Error(result.message || `Failed to update user profile (${res.status})`);
        }
        return result.user;
    }

    /**
     * Fetches all registered gifting accounts and total active token balance.
     */
    async getAccounts(): Promise<AccountsListResponse> {
        const res = await fetch(`${this.baseUrl}/api/accounts`, {
            headers: this.authHeaders(),
            signal: AbortSignal.timeout(10000),
        });
        const data = (await res.json()) as AccountsListResponse & { message?: string };
        if (!res.ok || !data.success) {
            throw new Error(data.message || `Failed to fetch gift accounts (${res.status})`);
        }
        return data;
    }

    /**
     * Initiates headless Microsoft Device Code login for a new gifting account.
     */
    async startAccountLogin(notifyJid?: string): Promise<AccountLoginStartResponse> {
        const res = await fetch(`${this.baseUrl}/api/accounts/login`, {
            method: "POST",
            headers: this.authHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({ notifyJid }),
            signal: AbortSignal.timeout(25000),
        });
        const data = (await res.json()) as AccountLoginStartResponse;
        if (!res.ok || !data.success) {
            throw new Error(data.message || `Failed to start Microsoft account login (${res.status})`);
        }
        return data;
    }

    /**
     * Refreshes token balances across all active gifting accounts.
     */
    async refreshAllAccounts(): Promise<{
        success: boolean;
        refreshed: number;
        failed: number;
        accounts: GiftAccountItem[];
        message?: string;
    }> {
        const res = await fetch(`${this.baseUrl}/api/accounts/refresh-all`, {
            method: "POST",
            headers: this.authHeaders({ "Content-Type": "application/json" }),
            signal: AbortSignal.timeout(240000),
        });
        const data = (await res.json()) as {
            success: boolean;
            refreshed: number;
            failed: number;
            accounts: GiftAccountItem[];
            message?: string;
        };
        if (!res.ok || !data.success) {
            throw new Error(data.message || `Failed to refresh accounts (${res.status})`);
        }
        return data;
    }

    /**
     * Refreshes token balance for a single gifting account.
     */
    async refreshAccount(accountId: string): Promise<{
        success: boolean;
        account: GiftAccountItem;
        message?: string;
    }> {
        const res = await fetch(`${this.baseUrl}/api/accounts/${encodeURIComponent(accountId)}/refresh`, {
            method: "POST",
            headers: this.authHeaders({ "Content-Type": "application/json" }),
            signal: AbortSignal.timeout(120000),
        });
        const data = (await res.json()) as {
            success: boolean;
            account: GiftAccountItem;
            message?: string;
        };
        if (!res.ok || !data.success) {
            throw new Error(data.message || `Failed to refresh account (${res.status})`);
        }
        return data;
    }

    /**
     * Removes a gifting account from zwush-core and its saved auth file.
     */
    async deleteAccount(accountId: string): Promise<{
        success: boolean;
        deletedId: string;
        gamertag?: string;
        message?: string;
    }> {
        const res = await fetch(`${this.baseUrl}/api/accounts/${encodeURIComponent(accountId)}`, {
            method: "DELETE",
            headers: this.authHeaders({ "Content-Type": "application/json" }),
            signal: AbortSignal.timeout(15000),
        });
        const data = (await res.json()) as {
            success: boolean;
            deletedId: string;
            gamertag?: string;
            message?: string;
        };
        if (!res.ok || !data.success) {
            throw new Error(data.message || `Failed to delete account (${res.status})`);
        }
        return data;
    }

    /**
     * Fetches the featured bundle configuration and live regional pricing for a currency.
     */
    async getFeaturedBundle(currency = "IDR", bypassCache = false): Promise<FeaturedBundleConfig> {
        const cur = (currency || "IDR").toUpperCase();
        const now = Date.now();
        if (!bypassCache) {
            const cached = this.featuredCache.get(cur);
            if (cached && cached.expiresAt > now) {
                return cached.data;
            }
        }

        const res = await fetch(`${this.baseUrl}/api/featured?currency=${encodeURIComponent(cur)}`, {
            signal: AbortSignal.timeout(5000),
        });
        const data = (await res.json()) as FeaturedBundleResponse;
        if (!res.ok || !data.success || !data.featured) {
            throw new Error(data.message || `Failed to fetch featured bundle (${res.status})`);
        }
        this.featuredCache.set(cur, { data: data.featured, expiresAt: now + 5000 });
        return data.featured;
    }

    /**
     * Fetches the stored featured bundle promo image, caching by updatedAt timestamp.
     */
    async getFeaturedBundleImage(
        updatedAt?: string | null
    ): Promise<{ buffer: Buffer; mimetype: string } | null> {
        if (updatedAt && this.featuredImageCache && this.featuredImageCache.updatedAt === updatedAt) {
            return {
                buffer: this.featuredImageCache.buffer,
                mimetype: this.featuredImageCache.mimetype,
            };
        }

        const res = await fetch(`${this.baseUrl}/api/featured/image`, {
            signal: AbortSignal.timeout(10000),
        });
        if (res.status === 404) {
            return null;
        }
        if (!res.ok) {
            throw new Error(`Failed to fetch featured bundle image (${res.status})`);
        }

        const arrayBuf = await res.arrayBuffer();
        const buffer = Buffer.from(arrayBuf);
        const mimetype = res.headers.get("content-type")?.split(";")[0]?.trim() || "image/jpeg";

        if (updatedAt) {
            this.featuredImageCache = { updatedAt, buffer, mimetype };
        }
        return { buffer, mimetype };
    }

    /**
     * Creates or updates the featured bundle configuration and optional image.
     */
    async saveFeaturedBundle(payload: SaveFeaturedBundleInput): Promise<FeaturedBundleConfig> {
        const res = await fetch(`${this.baseUrl}/api/featured`, {
            method: "PUT",
            headers: {
                "Content-Type": "application/json",
                "X-Webhook-Secret": config.WEBHOOK_SECRET,
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(20000),
        });
        const data = (await res.json()) as FeaturedBundleResponse;
        if (!res.ok || !data.success || !data.featured) {
            throw new Error(data.message || `Failed to save featured bundle (${res.status})`);
        }
        this.invalidateFeaturedCache();
        return data.featured;
    }

    /**
     * Enables or disables the featured bundle promo without re-uploading assets.
     */
    async toggleFeaturedBundle(enabled: boolean): Promise<FeaturedBundleConfig> {
        const res = await fetch(`${this.baseUrl}/api/featured/toggle`, {
            method: "PATCH",
            headers: {
                "Content-Type": "application/json",
                "X-Webhook-Secret": config.WEBHOOK_SECRET,
            },
            body: JSON.stringify({ enabled }),
            signal: AbortSignal.timeout(15000),
        });
        const data = (await res.json()) as FeaturedBundleResponse;
        if (!res.ok || !data.success || !data.featured) {
            throw new Error(data.message || `Failed to toggle featured bundle (${res.status})`);
        }
        this.invalidateFeaturedCache();
        return data.featured;
    }
}

