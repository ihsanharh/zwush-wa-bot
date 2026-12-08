import type { OrderNotificationPayload } from "./types";
import { config } from "./config";
import idLocale from "./locales/id.json";
import enLocale from "./locales/en.json";

export type Language = "id" | "en";

export const locales = {
    id: idLocale,
    en: enLocale,
};

export interface MarketConfig {
    code: string;
    name: string;
    flag: string;
    symbol: string;
    prefix: boolean;
    decimals: number;
    qrisPartner: boolean;
}

export const SUPPORTED_CURRENCIES: Record<string, MarketConfig> = {
    IDR: { code: "IDR", name: "Indonesia (Rupiah)", flag: "🇮🇩", symbol: "Rp ", prefix: true, decimals: 0, qrisPartner: true },
    MYR: { code: "MYR", name: "Malaysia (Ringgit)", flag: "🇲🇾", symbol: "RM ", prefix: true, decimals: 2, qrisPartner: true },
    SGD: { code: "SGD", name: "Singapore (Dollar)", flag: "🇸🇬", symbol: "S$", prefix: true, decimals: 2, qrisPartner: true },
    THB: { code: "THB", name: "Thailand (Baht)", flag: "🇹🇭", symbol: "฿", prefix: true, decimals: 0, qrisPartner: true },
    JPY: { code: "JPY", name: "Japan (Yen)", flag: "🇯🇵", symbol: "¥", prefix: true, decimals: 0, qrisPartner: true },
    KRW: { code: "KRW", name: "South Korea (Won)", flag: "🇰🇷", symbol: "₩", prefix: true, decimals: 0, qrisPartner: true },
    CNY: { code: "CNY", name: "China (Yuan)", flag: "🇨🇳", symbol: "¥", prefix: true, decimals: 0, qrisPartner: true },
    PHP: { code: "PHP", name: "Philippines (Peso)", flag: "🇵🇭", symbol: "₱", prefix: true, decimals: 2, qrisPartner: true },
    INR: { code: "INR", name: "India (Rupee)", flag: "🇮🇳", symbol: "₹", prefix: true, decimals: 0, qrisPartner: true },
    USD: { code: "USD", name: "United States (Dollar)", flag: "🇺🇸", symbol: "$", prefix: true, decimals: 2, qrisPartner: false },
    EUR: { code: "EUR", name: "Eurozone (Euro)", flag: "🇪🇺", symbol: "€", prefix: true, decimals: 2, qrisPartner: false },
};

export function formatCurrency(amount: number, currency = "IDR"): string {
    const cur = (currency || "IDR").toUpperCase();
    const cfg = SUPPORTED_CURRENCIES[cur];

    if (!cfg) {
        return `${cur} ${amount}`;
    }

    if (cur === "IDR") {
        return `Rp ${amount.toLocaleString("id-ID")}`;
    }

    if (cur === "KRW") {
        return `₩${amount.toLocaleString("id-ID")}`;
    }

    if (cfg.decimals === 0) {
        const numStr = Math.round(amount).toLocaleString("en-US");
        return cfg.prefix ? `${cfg.symbol}${numStr}` : `${numStr} ${cfg.symbol}`;
    }

    const numStr = amount.toLocaleString("en-US", {
        minimumFractionDigits: cfg.decimals,
        maximumFractionDigits: cfg.decimals,
    });
    return cfg.prefix ? `${cfg.symbol}${numStr}` : `${numStr} ${cfg.symbol}`;
}

export function formatRupiah(amount: number): string {
    return formatCurrency(amount, "IDR");
}


export function formatStatusBadge(status: string, lang: Language = "id", failureReason?: string | null): string {
    const key = `status.${status}`;
    const badge = t(key, lang, { reason: failureReason || t("unknown", lang) });
    return badge !== key ? badge : status;
}

export function formatStatusText(
    order: {
        id: string;
        itemName: string;
        gamertag: string;
        status: string;
        totalNominal: number;
        failureReason?: string | null;
    },
    lang: Language = "id"
): string {
    const badge = formatStatusBadge(order.status, lang, order.failureReason);
    return t("status.card", lang, {
        orderId: order.id,
        itemName: order.itemName,
        gamertag: order.gamertag,
        badge,
        totalFormatted: formatRupiah(order.totalNominal)
    });
}

export function formatStatusNotification(
    payload: OrderNotificationPayload,
    lang: Language = "id",
    storeName?: string
): string {
    const { orderId, gamertag, itemName, status, message } = payload;
    const store = storeName || config.STORE_NAME || "Store";
    const key = `notification.${status}`;

    const formatted = t(key, lang, {
        orderId,
        gamertag,
        itemName,
        store,
        storeUrl: config.STORE_URL,
        message: message || t("unknown", lang)
    });

    if (formatted !== key) {
        return formatted;
    }

    return t("statusNotificationFallback", lang, { orderId, status });
}

export interface StringParams {
    phone?: string;
    orderId?: string;
    itemName?: string;
    gamertag?: string;
    totalNominal?: number;
    count?: number;
    catName?: string;
    storeName?: string;
    isAdmin?: boolean;
    code?: string;
    discountNominal?: number;
    finalPrice?: number;
    percent?: number;
    discountType?: string;
    discountValue?: string | number;
    maxUses?: string | number | null;
    attempt?: number;
    maxAttempts?: number;
    reason?: string;
    message?: string;
    command?: string;
    senderPhone?: string;
    [key: string]: any;
}

export function t(key: string, lang: Language = "id", params?: StringParams): string {
    const store = params?.storeName || config.STORE_NAME || "Store";
    const storeUpper = store.toUpperCase();
    const storeUrl = params?.storeUrl || config.STORE_URL;

    // Special composite translations
    if (key === "greeting") {
        return rawTranslate("greeting", lang, {
            ...params,
            store,
            storeUpper,
            storeUrl
        });
    }

    if (key === "helpMessage") {
        let msg = rawTranslate("helpMessage", lang, { ...params, store, storeUpper, storeUrl });
        if (params?.isAdmin) {
            msg += rawTranslate("helpAdminSection", lang, params);
        }
        return msg;
    }

    return rawTranslate(key, lang, { ...params, store, storeUpper, storeUrl });
}

function rawTranslate(key: string, lang: Language, params?: Record<string, any>): string {
    const targetDict = locales[lang] || locales.id;
    let val: any = resolveNestedKey(targetDict, key);

    if (typeof val !== "string") {
        const fallbackDict = locales.id;
        val = resolveNestedKey(fallbackDict, key);
    }

    if (typeof val !== "string") {
        return key;
    }

    if (params) {
        val = val.replace(/\{\{(\w+)\}\}/g, (_: string, prop: string) => {
            if (params[prop] !== undefined && params[prop] !== null) {
                return String(params[prop]);
            }
            return "";
        });
    }

    return val;
}

function resolveNestedKey(obj: any, path: string): any {
    if (!obj || typeof obj !== "object") return undefined;
    if (path in obj) return obj[path];

    const parts = path.split(".");
    let curr = obj;
    for (const part of parts) {
        if (curr && typeof curr === "object" && part in curr) {
            curr = curr[part];
        } else {
            return undefined;
        }
    }
    return curr;
}
