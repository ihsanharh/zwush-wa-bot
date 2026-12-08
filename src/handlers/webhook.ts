import { Hono } from "hono";
import type { OrderNotificationPayload } from "../types";
import type { AdminGroupLogger } from "./adminLogger";
import type { StateManager } from "../state";
import { clearPosterCache } from "../poster";
import {
    formatStatusNotification,
    formatPlayerNotFoundRetry,
    formatPlayerNotFoundMaxExceeded,
    t,
    type Language
} from "../i18n";
import {
    buildUserOrderFailureButtons,
    buildOrderSuccessButtons,
    buildOrderExpiredButtons,
    buildOrderCancelledButtons,
    buildQuickReplyPayload
} from "../utils/interactiveBuilders";

export { formatStatusNotification, formatPlayerNotFoundRetry, formatPlayerNotFoundMaxExceeded };

export interface BotMessageSender {
    sendMessage(jid: string, text: string): Promise<void>;
    sendButtons?(jid: string, payload: any): Promise<any>;
}

async function sendFailureLiveChatButtons(
    sender: BotMessageSender,
    platformUserId: string,
    orderId: string,
    failureReason: string | undefined,
    lang: Language
): Promise<void> {
    if (!sender.sendButtons) return;
    try {
        const failBtns = buildUserOrderFailureButtons(orderId, failureReason, lang);
        await sender.sendButtons(platformUserId, failBtns);
    } catch (btnErr) {
        console.warn(`[Webhook] Failed to send live chat button for #${orderId}:`, btnErr);
    }
}

export interface WebhookAppOptions {
    sender: BotMessageSender;
    adminLogger?: AdminGroupLogger;
    qrDeleter?: (jid: string, key?: any) => Promise<void>;
    getBuyerLanguage?: (jid: string) => Language;
    stateManager?: StateManager;
    onCatalogSynced?: () => void;
}

export function createWebhookApp(
    senderOrOptions: BotMessageSender | WebhookAppOptions,
    _legacyAdminGroupJid?: string
): Hono {
    const app = new Hono();

    let sender: BotMessageSender;
    let adminLogger: AdminGroupLogger | undefined;
    let qrDeleter: ((jid: string, key?: any) => Promise<void>) | undefined;
    let getBuyerLanguage: ((jid: string) => Language) | undefined;
    let stateManager: StateManager | undefined;
    let onCatalogSynced: () => void = clearPosterCache;

    if ("sender" in senderOrOptions) {
        sender = senderOrOptions.sender;
        adminLogger = senderOrOptions.adminLogger;
        qrDeleter = senderOrOptions.qrDeleter;
        getBuyerLanguage = senderOrOptions.getBuyerLanguage;
        stateManager = senderOrOptions.stateManager;
        if (senderOrOptions.onCatalogSynced) {
            onCatalogSynced = senderOrOptions.onCatalogSynced;
        }
    } else {
        sender = senderOrOptions;
    }

    app.post("/webhook/order-update", async (c) => {
        try {
            const body = (await c.req.json()) as OrderNotificationPayload;

            if (!body.platformUserId || !body.orderId || !body.status) {
                return c.json({ success: false, message: "Missing required fields" }, 400);
            }

            // Ignore stale notifications older than 5 minutes (300 seconds)
            if (body.timestamp && (Date.now() - body.timestamp > 300000)) {
                console.log(`[Webhook Ignored] Stale notification for order ${body.orderId} (${Math.round((Date.now() - body.timestamp) / 1000)}s old > 300s limit)`);
                return c.json({ success: true, ignored: true, reason: "Stale notification" });
            }

            const isWebOrder = body.platform === "web" || body.platformUserId.startsWith("web:");
            const resolveWebRecipientJid = (userId: string): string | null => {
                if (!userId.startsWith("web:")) return null;
                const digits = userId.slice(4).replace(/[^0-9]/g, "");
                if (digits.length >= 10 && digits.length <= 14) {
                    return `${digits}@s.whatsapp.net`;
                }
                return null;
            };
            const buyerRecipientJid = isWebOrder ? resolveWebRecipientJid(body.platformUserId) : body.platformUserId;

            // 1. Log or Update Admin Group Logger if configured (unified format for WA & Web orders)
            if (adminLogger) {
                if (body.status === "PENDING_PAYMENT" && typeof adminLogger.logNewOrder === "function") {
                    await adminLogger.logNewOrder({
                        orderId: body.orderId,
                        itemName: body.itemName || "Item",
                        gamertag: body.gamertag || "-",
                        totalNominal: Number(body.totalNominal) || 0,
                        platformUserId: body.platformUserId,
                    });
                } else {
                    await adminLogger.updateOrderStatus(body.orderId, body.status, {
                        failureReason: body.message,
                        itemName: body.itemName,
                        gamertag: body.gamertag,
                        platformUserId: body.platformUserId,
                        totalNominal: body.totalNominal,
                    });
                }
            }

            // 2. Delete buyer's QR code image when payment received, expired, cancelled, failed, or succeeded (WA flow only)
            if (!isWebOrder && (body.status === "QUEUED" || body.status === "EXPIRED" || body.status === "CANCELLED" || body.status === "SUCCESS" || body.status === "FAILED")) {
                if (stateManager?.clearActiveOrderId) {
                    stateManager.clearActiveOrderId(body.platformUserId);
                }
                if (qrDeleter) {
                    try {
                        await qrDeleter(body.platformUserId);
                    } catch (err: unknown) {
                        console.error("[QR Delete Error]:", err);
                    }
                }
            }

            // 3. Dispatch alert to admin group if insufficient tokens
            if (body.status === "INSUFFICIENT_TOKENS" && adminLogger) {
                try {
                    await adminLogger.notifyInsufficientTokens({
                        orderId: body.orderId,
                        itemName: body.itemName,
                        gamertag: body.gamertag
                    });
                } catch (err: unknown) {
                    console.error("[Admin Group Token Alert Error]:", err);
                }
            }

            // 4. Skip buyer notification if silent mode, PENDING_PAYMENT creation log, or Web guest without WA number
            if (body.silent || body.status === "PENDING_PAYMENT") {
                console.log(`[Webhook Silent] Skipping buyer notification for order #${body.orderId} (${body.status})`);
                return c.json({ success: true, silent: true });
            }
            if (!buyerRecipientJid) {
                console.log(`[Webhook Web Guest] Skipping buyer notification for order #${body.orderId} (${body.status})`);
                return c.json({ success: true, skippedBuyerNotification: true });
            }

            // 5. Send notification to buyer in their chosen language
            const buyerLang = getBuyerLanguage ? getBuyerLanguage(buyerRecipientJid) : "id";

            if (body.status === "FAILED") {
                const msgLower = (body.message || "").toLowerCase();
                const isPlayerNotFound =
                    msgLower.includes("can't find a player named") ||
                    msgLower.includes("cant find a player named") ||
                    msgLower.includes("player named") ||
                    msgLower.includes("player not found");

                if (isPlayerNotFound && stateManager && !isWebOrder) {
                    const attempts = stateManager.incrementOrderRetryAttempts(body.orderId);
                    if (attempts < 3) {
                        stateManager.setRetryOrder(buyerRecipientJid, {
                            orderId: body.orderId,
                            itemName: body.itemName,
                            oldGamertag: body.gamertag,
                            attempts
                        });
                        const retryText = formatPlayerNotFoundRetry(
                            body.orderId,
                            body.itemName,
                            body.gamertag,
                            attempts,
                            3,
                            buyerLang
                        );
                        await sender.sendMessage(buyerRecipientJid, retryText);
                        return c.json({ success: true, retry: true, attempt: attempts });
                    } else {
                        stateManager.clearRetryOrder(buyerRecipientJid);
                        stateManager.setLastFailedOrder(buyerRecipientJid, {
                            orderId: body.orderId,
                            itemName: body.itemName,
                            gamertag: body.gamertag,
                            attempts
                        });
                        const maxText = formatPlayerNotFoundMaxExceeded(
                            body.orderId,
                            body.itemName,
                            body.gamertag,
                            buyerLang
                        );
                        await sender.sendMessage(buyerRecipientJid, maxText);

                        await sendFailureLiveChatButtons(sender, buyerRecipientJid, body.orderId, body.message, buyerLang);
                        return c.json({ success: true, retry: false, maxAttemptsReached: true });
                    }
                }

                const isDelayedPayment =
                    msgLower.includes("kedaluwarsa") ||
                    msgLower.includes("terlambat") ||
                    msgLower.includes("delayed");

                if (isDelayedPayment) {
                    if (adminLogger) {
                        try {
                            await adminLogger.notifyDelayedPayment({
                                orderId: body.orderId,
                                itemName: body.itemName || "Item",
                                gamertag: body.gamertag || "-",
                                failureReason: body.message
                            });
                        } catch (err: unknown) {
                            console.error("[Delayed Payment Alert Error]:", err);
                        }
                    }

                    const buyerNotice = t("notification.DELAYED_PAYMENT", buyerLang, {
                        orderId: body.orderId,
                        itemName: body.itemName || "Item"
                    });

                    await sender.sendMessage(buyerRecipientJid, buyerNotice);
                    return c.json({ success: true, delayedPayment: true });
                }

                const isUpgradeIneligible =
                    msgLower.includes("requires 22 tokens") ||
                    msgLower.includes("not eligible for upgrade") ||
                    msgLower.includes("ineligible_for_upgrade") ||
                    msgLower.includes("does not have hive+ rank");

                if (isUpgradeIneligible) {
                    const buyerNotice = t("notification.INELIGIBLE_UPGRADE", buyerLang, {
                        orderId: body.orderId,
                        gamertag: body.gamertag || "-",
                        itemName: body.itemName || "Hive+ to Ultimate Upgrade"
                    });

                    await sender.sendMessage(buyerRecipientJid, buyerNotice);
                    await sendFailureLiveChatButtons(sender, buyerRecipientJid, body.orderId, body.message, buyerLang);
                    return c.json({ success: true, ineligibleUpgrade: true });
                }
            }

            const formattedText = formatStatusNotification(body, buyerLang);
            if (body.status === "SUCCESS" && sender.sendButtons) {
                try {
                    const hasDefaultGt = Boolean(stateManager?.getDefaultGamertag?.(buyerRecipientJid));
                    await sender.sendButtons(
                        buyerRecipientJid,
                        buildOrderSuccessButtons(formattedText, buyerLang, body.gamertag, hasDefaultGt)
                    );
                } catch (btnErr) {
                    console.warn(`[Webhook] Failed to send success buttons for #${body.orderId}, falling back to text:`, btnErr);
                    await sender.sendMessage(buyerRecipientJid, formattedText);
                }
            } else if (body.status === "EXPIRED" && sender.sendButtons) {
                try {
                    await sender.sendButtons(buyerRecipientJid, buildOrderExpiredButtons(formattedText, buyerLang));
                } catch (btnErr) {
                    console.warn(`[Webhook] Failed to send expired buttons for #${body.orderId}, falling back to text:`, btnErr);
                    await sender.sendMessage(buyerRecipientJid, formattedText);
                }
            } else if (body.status === "CANCELLED" && sender.sendButtons) {
                try {
                    await sender.sendButtons(buyerRecipientJid, buildOrderCancelledButtons(formattedText, buyerLang));
                } catch (btnErr) {
                    console.warn(`[Webhook] Failed to send cancelled buttons for #${body.orderId}, falling back to text:`, btnErr);
                    await sender.sendMessage(buyerRecipientJid, formattedText);
                }
            } else {
                await sender.sendMessage(buyerRecipientJid, formattedText);
            }

            if (body.status === "FAILED" && !isWebOrder) {
                await sendFailureLiveChatButtons(sender, buyerRecipientJid, body.orderId, body.message, buyerLang);
            }

            return c.json({ success: true });
        } catch (err: unknown) {
            const errorMsg = err instanceof Error ? err.message : String(err);
            console.error("[Webhook Error]:", errorMsg);
            return c.json({ success: false, error: errorMsg }, 500);
        }
    });

    app.post("/webhook/catalog-sync", async (c) => {
        try {
            const body = (await c.req.json()) as {
                success: boolean;
                updated?: number;
                added?: string[];
                tokens?: number;
                costumeTokens?: number;
                error?: string;
                notifyJid?: string;
                source?: string;
                timestamp?: number;
            };

            if (typeof body.success !== "boolean") {
                return c.json({ success: false, message: "Missing required field: success" }, 400);
            }

            if (body.timestamp && (Date.now() - body.timestamp > 300000)) {
                console.log(`[Webhook Ignored] Stale catalog sync notification (${Math.round((Date.now() - body.timestamp) / 1000)}s old > 300s limit)`);
                return c.json({ success: true, ignored: true, reason: "Stale notification" });
            }

            const targetJid = body.notifyJid || adminLogger?.getAdminGroupJid() || adminLogger?.getLogGroupJid();

            if (body.success) {
                onCatalogSynced();

                const addedItems = Array.isArray(body.added) ? body.added : [];
                let msg = t("admin.syncWebhookHeader", "id", { updated: body.updated ?? 0 });
                if (typeof body.tokens === "number") {
                    msg += t("admin.syncWebhookTokens", "id", { tokens: body.tokens });
                    if (typeof body.costumeTokens === "number") {
                        msg += t("admin.syncWebhookCostumeTokens", "id", { costumeTokens: body.costumeTokens });
                    }
                    msg += `\n`;
                }
                if (addedItems.length > 0) {
                    msg += t("admin.syncWebhookAddedHeader", "id", { count: addedItems.length });
                    const shown = addedItems.slice(0, 15);
                    for (const name of shown) {
                        msg += `• ${name}\n`;
                    }
                    if (addedItems.length > 15) {
                        msg += t("admin.syncWebhookAddedOverflow", "id", { count: addedItems.length - 15 });
                    }
                } else {
                    msg += t("admin.syncWebhookNoNewItems", "id");
                }
                msg += t("admin.syncWebhookFooter", "id");

                if (targetJid) {
                    if (sender.sendButtons) {
                        try {
                            const payload = buildQuickReplyPayload(msg, [
                                { id: "admin_panel_balance", text: t("interactive.adminBtnBalance", "id") },
                                { id: "btn_admin_panel", text: t("buttons.adminPanel", "id") }
                            ]);
                            await sender.sendButtons(targetJid, payload);
                        } catch (btnErr) {
                            console.warn("[Webhook] Failed to send catalog sync buttons, falling back to text:", btnErr);
                            await sender.sendMessage(targetJid, msg);
                        }
                    } else {
                        await sender.sendMessage(targetJid, msg);
                    }
                }
            } else {
                const msg = t("admin.syncWebhookFailed", "id", {
                    error: body.error || t("admin.unknownError", "id")
                });
                if (targetJid) {
                    if (sender.sendButtons) {
                        try {
                            const payload = buildQuickReplyPayload(msg, [
                                { id: "admin_panel_sync", text: t("interactive.adminBtnSync", "id") }
                            ]);
                            await sender.sendButtons(targetJid, payload);
                        } catch {
                            await sender.sendMessage(targetJid, msg);
                        }
                    } else {
                        await sender.sendMessage(targetJid, msg);
                    }
                }
            }

            return c.json({ success: true, notified: Boolean(targetJid) });
        } catch (err: unknown) {
            const errorMsg = err instanceof Error ? err.message : String(err);
            console.error("[Catalog Sync Webhook Error]:", errorMsg);
            return c.json({ success: false, error: errorMsg }, 500);
        }
    });

    app.post("/webhook/account-login", async (c) => {
        try {
            const body = (await c.req.json()) as {
                success?: boolean;
                loginId?: string;
                gamertag?: string;
                tokens?: number;
                costumeTokens?: number;
                error?: string;
                notifyJid?: string;
                timestamp?: number;
            };

            if (typeof body.success !== "boolean") {
                return c.json({ success: false, message: "Missing required field: success" }, 400);
            }

            if (body.timestamp && (Date.now() - body.timestamp > 300000)) {
                return c.json({ success: true, ignored: true, reason: "Stale notification" });
            }

            const targetJid = body.notifyJid || adminLogger?.getAdminGroupJid() || adminLogger?.getLogGroupJid();
            if (!targetJid) {
                return c.json({ success: true, notified: false });
            }

            if (body.success) {
                const msg = t("admin.accountLoginWebhookSuccess", "id", {
                    gamertag: body.gamertag || body.loginId || "Account",
                    tokens: body.tokens ?? 0,
                    costumeTokens: body.costumeTokens ?? 0
                });
                if (sender.sendButtons) {
                    try {
                        const payload = buildQuickReplyPayload(msg, [
                            { id: "admin_panel_accounts", text: t("buttons.accountsManage", "id") },
                            { id: "btn_admin_panel", text: t("buttons.adminPanel", "id") }
                        ]);
                        await sender.sendButtons(targetJid, payload);
                    } catch {
                        await sender.sendMessage(targetJid, msg);
                    }
                } else {
                    await sender.sendMessage(targetJid, msg);
                }
            } else {
                const msg = t("admin.accountLoginWebhookFailed", "id", {
                    error: body.error || t("admin.unknownError", "id")
                });
                if (sender.sendButtons) {
                    try {
                        const payload = buildQuickReplyPayload(msg, [
                            { id: "admin_account_add", text: t("buttons.accountsRetryLogin", "id") }
                        ]);
                        await sender.sendButtons(targetJid, payload);
                    } catch {
                        await sender.sendMessage(targetJid, msg);
                    }
                } else {
                    await sender.sendMessage(targetJid, msg);
                }
            }

            return c.json({ success: true, notified: true });
        } catch (err: unknown) {
            const errorMsg = err instanceof Error ? err.message : String(err);
            console.error("[Account Login Webhook Error]:", errorMsg);
            return c.json({ success: false, error: errorMsg }, 500);
        }
    });

    return app;
}
