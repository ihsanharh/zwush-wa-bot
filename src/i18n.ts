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
    JPY: { code: "JPY", name: "Japan (Yen)", flag: "🇯🇵", symbol: "¥", prefix: true, decimals: 0, qrisPartner: true },
    KRW: { code: "KRW", name: "South Korea (Won)", flag: "🇰🇷", symbol: "₩", prefix: true, decimals: 0, qrisPartner: true },
    CNY: { code: "CNY", name: "China (Yuan)", flag: "🇨🇳", symbol: "¥", prefix: true, decimals: 0, qrisPartner: true },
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

function extractBuyerWhatsappNumber(platformUserId?: string): string | null {
    if (!platformUserId) return null;
    if (platformUserId.startsWith("web:")) {
        const digits = platformUserId.slice(4).replace(/[^0-9]/g, "");
        return digits.length >= 10 && digits.length <= 14 ? digits : null;
    }
    if (platformUserId.endsWith("@s.whatsapp.net")) {
        const digits = platformUserId.split("@")[0]?.replace(/[^0-9]/g, "") || "";
        return digits.length >= 10 && digits.length <= 14 ? digits : null;
    }
    return null;
}

/**
 * Formats the final WhatsApp receipt matching zwush-web's plain-text receipt format.
 */
export function formatFinalReceipt(
    payload: OrderNotificationPayload,
    lang: Language = "id",
    storeName?: string
): string {
    const store = storeName || config.STORE_NAME || "Zwush Store";
    const rawTs = payload.createdAt || payload.timestamp || Date.now();
    const dt = new Date(rawTs);
    const safeDate = Number.isNaN(dt.getTime()) ? new Date() : dt;
    const formattedDate = new Intl.DateTimeFormat(lang === "id" ? "id-ID" : "en-US", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: "Asia/Jakarta",
    }).format(safeDate);
    const dateWithTz = `${formattedDate} WIB`;

    const p = payload.pricing;
    const hasExplicitTotal = p?.totalPaidIdr !== undefined || payload.totalNominal !== undefined;
    const totalPaid = Number(p?.totalPaidIdr ?? payload.totalNominal ?? 0) || 0;
    const basePrice = Number(p?.storePriceIdr ?? payload.basePrice ?? totalPaid) || totalPaid;
    const officialTotal = Number(p?.officialTotalIdr ?? payload.originalPrice ?? basePrice) || basePrice;
    const storeDiscount =
        p?.storeDiscountIdr !== undefined
            ? Number(p.storeDiscountIdr) || 0
            : officialTotal > basePrice
            ? officialTotal - basePrice
            : 0;
    const storeDiscountPct =
        p?.storeDiscountPercent !== undefined
            ? Number(p.storeDiscountPercent) || 0
            : officialTotal > 0 && storeDiscount > 0
            ? Math.round((storeDiscount / officialTotal) * 100)
            : 0;
    const voucherDiscount = Number(p?.voucherDiscountIdr ?? payload.voucherDiscountNominal ?? 0) || 0;
    const creditApplied = Number(p?.creditAppliedIdr ?? payload.creditAppliedNominal ?? 0) || 0;
    const uniqueCode = Number(p?.uniqueCodeIdr ?? payload.uniqueCode ?? 0) || 0;
    const totalSaved =
        p?.totalSavedIdr !== undefined
            ? Number(p.totalSavedIdr) || 0
            : officialTotal > totalPaid + creditApplied && hasExplicitTotal
            ? officialTotal - (totalPaid + creditApplied)
            : 0;
    const totalSavedPct =
        p?.totalSavedPercent !== undefined
            ? Number(p.totalSavedPercent) || 0
            : officialTotal > 0 && totalSaved > 0
            ? Math.round((totalSaved / officialTotal) * 100)
            : 0;

    const waNumber = extractBuyerWhatsappNumber(payload.platformUserId);

    const lines: Array<string | null> = [
        t("receipt.header", lang, { storeName: store }),
        `Order ID     : ${payload.orderId}`,
        t("receipt.dateLabel", lang, { date: dateWithTz }),
        t("receipt.statusDone", lang),
        "--------------------------------------",
        `Item         : ${payload.itemName || "-"}`,
        `Gamertag     : ${payload.gamertag || "-"}`,
        waNumber ? `WhatsApp     : ${waNumber}` : null,
        storeDiscount > 0
            ? t("receipt.hivePrice", lang, { amount: formatRupiah(officialTotal) })
            : basePrice > 0
            ? t("receipt.itemPrice", lang, { amount: formatRupiah(basePrice) })
            : null,
        storeDiscount > 0
            ? t("receipt.storeDisc", lang, { amount: formatRupiah(storeDiscount), pct: storeDiscountPct })
            : null,
        payload.voucherCode
            ? `Voucher (${payload.voucherCode}): ${
                  voucherDiscount > 0
                      ? `- ${formatRupiah(voucherDiscount)}`
                      : t("receipt.voucherAppliedFallback", lang)
              }`
            : null,
        creditApplied > 0 ? t("receipt.credit", lang, { amount: formatRupiah(creditApplied) }) : null,
        uniqueCode > 0 ? t("receipt.uniqueCode", lang, { amount: formatRupiah(uniqueCode) }) : null,
        hasExplicitTotal ? "--------------------------------------" : null,
        hasExplicitTotal ? t("receipt.total", lang, { amount: formatRupiah(totalPaid) }) : null,
        totalSaved > 0 ? t("receipt.saved", lang, { amount: formatRupiah(totalSaved), pct: totalSavedPct }) : null,
        "--------------------------------------",
        t("receipt.footer1", lang),
        t("receipt.footer2", lang),
    ];

    return `\`\`\`\n${lines.filter(Boolean).join("\n")}\n\`\`\``;
}

export function formatStatusNotification(
    payload: OrderNotificationPayload,
    lang: Language = "id",
    storeName?: string
): string {
    if (payload.status === "SUCCESS") {
        return formatFinalReceipt(payload, lang, storeName);
    }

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
