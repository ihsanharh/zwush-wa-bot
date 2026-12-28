import type { CoreClient } from "../coreClient";
import type { StateManager } from "../state";
import type { AdminGroupLogger } from "./adminLogger";
import { formatStatusBadge, formatRupiah, formatStatusText, t, type Language } from "../i18n";
import { config } from "../config";
import {
    extractMessageText,
    extractQuotedMessageId,
    isPrivateChat,
    extractEventTimestampSeconds,
    isEventStale,
    extractPhoneNumber,
    isUserAdmin,
    executeUserSequential,
    extractMentionedJids,
    isBotMentioned,
    isBotTaggedOrCalled
} from "../utils/messageUtils";
import {
    isLiveChatActive,
    isAwaitingSupportConfirmation,
    handleSupportConfirmation,
    startUserLiveChat,
    startSilentAdminLiveChat,
    resolveSupportTicket
} from "../flows/supportFlow";
import type { IncomingImageAttachment } from "../types";
import { buildWelcomeButtons } from "../utils/interactiveBuilders";

const LEGACY_ADMIN_REDIRECT_TEXT = "Admin controls moved to https://dash-ihfeuba.zwush.store";

function normalizeUserJid(jid?: string): string {
    if (!jid) return "";
    return jid.trim().toLowerCase().replace(/:[0-9]+(?=@)/, "");
}

function isSelfChatJid(remoteJid: string, botJid?: string, botLid?: string): boolean {
    const cleanRemote = normalizeUserJid(remoteJid);
    if (!cleanRemote) return false;
    const cleanBot = normalizeUserJid(botJid);
    const cleanLid = normalizeUserJid(botLid);
    return (Boolean(cleanBot) && cleanRemote === cleanBot) || (Boolean(cleanLid) && cleanRemote === cleanLid);
}

function hasMediaPayload(message: any): boolean {
    if (!message || typeof message !== "object") return false;
    return Boolean(
        message.imageMessage ||
            message.videoMessage ||
            message.audioMessage ||
            message.documentMessage ||
            message.stickerMessage
    );
}

function isSupportSolvedAction(trimmed: string): boolean {
    return trimmed.startsWith("btn_admin_solved_") || trimmed.startsWith("admin_solved_");
}

function isLegacyAdminAction(trimmed: string): boolean {
    return (
        trimmed.startsWith("btn_admin_") ||
        trimmed.startsWith("admin_panel") ||
        trimmed.startsWith("admin_account_") ||
        /^admin_(paid|done|reprocess|retry_same|cancel|refund)_/.test(trimmed)
    );
}

// Re-exports for backward compatibility
export {
    formatStatusBadge,
    formatRupiah,
    formatStatusText,
    extractMessageText,
    extractQuotedMessageId,
    isPrivateChat,
    extractEventTimestampSeconds,
    isEventStale,
    extractPhoneNumber,
    isUserAdmin,
    executeUserSequential,
    extractMentionedJids,
    isBotMentioned,
    isBotTaggedOrCalled
};

export interface BotContext {
    client: CoreClient;
    state: StateManager;
    adminLogger?: AdminGroupLogger;
    botJid?: string;
    botLid?: string;
    isBotSentMessage?: (messageId: string | undefined, remoteJid: string) => boolean;
    sendText(jid: string, text: string, mentions?: string[]): Promise<void>;
    sendImage(jid: string, buffer: Buffer, caption?: string): Promise<any>;
    sendPoll?(jid: string, title: string, options: string[]): Promise<void>;
    sendList?(jid: string, payload: any): Promise<any>;
    sendButtons?(jid: string, payload: any): Promise<any>;
    uploadMedia?(buffer: Buffer, mimetype?: string): Promise<any>;
}

async function sendSupportWelcome(remoteJid: string, lang: Language, ctx: BotContext): Promise<void> {
    if (ctx.sendButtons) {
        await ctx.sendButtons(remoteJid, buildWelcomeButtons(lang));
    } else {
        await ctx.sendText(remoteJid, `${t("greeting", lang)}\n\n🌐 ${config.STORE_URL}`);
    }
}

export async function handleIncomingMessage(
    remoteJidOrEvent: string | unknown,
    fromMeOrCtx: boolean | BotContext,
    bodyText?: string,
    ctx?: BotContext,
    participant?: string,
    _timestampSeconds?: number,
    _quotedMessageId?: string,
    _mentionedJidsList?: string[],
    incomingImage?: IncomingImageAttachment,
    incomingMessageId?: string,
    incomingHasMedia?: boolean
): Promise<void> {
    let remoteJid: string | undefined;
    let fromMe = false;
    let text = "";
    let context: BotContext;
    let part = participant;
    let messageId = incomingMessageId;
    let hasMedia = Boolean(incomingHasMedia || incomingImage);

    if (typeof remoteJidOrEvent === "string") {
        remoteJid = remoteJidOrEvent;
        fromMe = Boolean(fromMeOrCtx);
        text = bodyText || "";
        context = ctx!;
        part = participant;
    } else {
        const staleCheck = isEventStale(remoteJidOrEvent);
        if (staleCheck.stale) return;

        const ev = remoteJidOrEvent as Record<string, any>;
        remoteJid = ev?.key?.remoteJid;
        fromMe = Boolean(ev?.key?.fromMe);
        part = ev?.key?.participant || ev?.participant;
        messageId = ev?.key?.id ?? messageId;
        text = extractMessageText(ev?.message) || "";
        hasMedia = hasMedia || hasMediaPayload(ev?.message);
        context = fromMeOrCtx as BotContext;
    }

    if (!remoteJid || !context) return;
    if ((!text || !text.trim()) && !(fromMe && hasMedia)) return;

    const userKey = remoteJid.endsWith("@g.us")
        ? `${remoteJid}:${part || remoteJid}`
        : remoteJid;

    await executeUserSequential(userKey, () =>
        handleIncomingMessageInternal(
            remoteJid!,
            fromMe,
            text,
            context,
            part,
            messageId,
            hasMedia
        )
    );
}

async function handleIncomingMessageInternal(
    remoteJid: string,
    fromMe: boolean,
    bodyText: string,
    ctx: BotContext,
    participant?: string,
    messageId?: string,
    hasMedia?: boolean
): Promise<void> {
    const isGroup = remoteJid.endsWith("@g.us");
    if (!isPrivateChat(remoteJid) && !isGroup) {
        return;
    }

    const trimmed = bodyText.trim();
    if (!trimmed && !(fromMe && hasMedia)) return;

    const effectiveSender = isGroup ? (participant || remoteJid) : remoteJid;

    // Sync user language preference with zwush-core database if not yet cached in memory
    if (!isGroup && ctx.state.isUserSynced && !ctx.state.isUserSynced(remoteJid) && ctx.client?.getUserProfile) {
        try {
            const profile = await ctx.client.getUserProfile(remoteJid);
            if (profile && ctx.state.syncUserProfile) {
                ctx.state.syncUserProfile(remoteJid, { language: profile.language });
            }
        } catch {
            ctx.state.markUserSynced?.(remoteJid);
        }
    }

    const userLang = ctx.state.getLanguage(effectiveSender);
    const isAdmin = isUserAdmin(remoteJid, fromMe, effectiveSender, ctx.adminLogger);

    // If message comes from Admin Group, register the participant as an authorized admin for private chat
    if (isGroup && ctx.adminLogger && remoteJid === ctx.adminLogger.getAdminGroupJid() && participant) {
        ctx.adminLogger.addAdminUser(participant);
    }

    // Maintenance Mode enforcement: lock non-admins out while admins bypass normally
    if (ctx.state.isMaintenanceMode && ctx.state.isMaintenanceMode() && !isAdmin) {
        if (isGroup) {
            return;
        }
        const now = Date.now();
        const lastGreeting = ctx.state.getLastGreetingAt(remoteJid) || 0;
        if (now - lastGreeting < 5000) {
            return;
        }
        ctx.state.setLastGreetingAt(remoteJid, now);
        await ctx.sendText(remoteJid, t("maintenanceNotice", userLang, { store: config.STORE_NAME }));
        return;
    }

    // 1. Group Chat Routing (Admin Group & Log Group only)
    if (isGroup) {
        const adminGroupJid = ctx.adminLogger?.getAdminGroupJid();
        const logGroupJid = ctx.adminLogger?.getLogGroupJid();

        const isAuthorizedGroup =
            (!adminGroupJid && !logGroupJid) ||
            remoteJid === adminGroupJid ||
            remoteJid === logGroupJid;

        if (!isAuthorizedGroup || !participant || !isAdmin) {
            return;
        }

        if (isSupportSolvedAction(trimmed)) {
            await resolveSupportTicket(remoteJid, trimmed, effectiveSender, true, ctx);
            return;
        }

        if (isLegacyAdminAction(trimmed)) {
            await ctx.sendText(remoteJid, LEGACY_ADMIN_REDIRECT_TEXT);
            return;
        }

        return;
    }

    // 2. Private 1:1 Support Chat Routing
    // Outgoing message from bot's WhatsApp account: ignore bot echoes & self-chat,
    // otherwise treat as manual admin reply -> silently activate LIVE_CHAT & notify Admin Group only.
    if (fromMe) {
        if (ctx.isBotSentMessage?.(messageId, remoteJid)) {
            return;
        }
        if (isSelfChatJid(remoteJid, ctx.botJid, ctx.botLid)) {
            return;
        }
        if (!isLiveChatActive(remoteJid, ctx)) {
            await startSilentAdminLiveChat(remoteJid, ctx);
        }
        return;
    }

    // Direct Live Chat button click
    if (
        trimmed === "btn_start_livechat" ||
        trimmed.startsWith("btn_start_livechat_") ||
        trimmed === "btn_contact_admin" ||
        trimmed === "btn_support_confirm"
    ) {
        const orderIdMatch = trimmed.startsWith("btn_start_livechat_")
            ? trimmed.replace("btn_start_livechat_", "")
            : undefined;
        await startUserLiveChat(remoteJid, ctx, userLang, orderIdMatch, undefined, effectiveSender);
        return;
    }

    // Live chat active: bot stays paused so human admin can reply directly via WhatsApp
    if (isLiveChatActive(remoteJid, ctx)) {
        if (trimmed === "btn_cancel_livechat" || trimmed === "btn_cancel_order") {
            ctx.state.endLiveChat(remoteJid);
            await ctx.sendText(remoteJid, t("support.cancelledNotice", userLang, { storeUrl: config.STORE_URL }));
        }
        return;
    }

    // Awaiting support confirmation prompt (backwards-compatible safety)
    if (isAwaitingSupportConfirmation(remoteJid, ctx)) {
        await handleSupportConfirmation(remoteJid, trimmed, ctx, userLang, effectiveSender);
        return;
    }

    // Support solved or legacy admin button fallback in private chat
    if (isAdmin && isSupportSolvedAction(trimmed)) {
        await resolveSupportTicket(remoteJid, trimmed, remoteJid, false, ctx);
        return;
    }
    if (isLegacyAdminAction(trimmed)) {
        await ctx.sendText(remoteJid, LEGACY_ADMIN_REDIRECT_TEXT);
        return;
    }

    // Language switch quick-reply button
    if (trimmed === "act_switch_lang") {
        const nextLang: Language = userLang === "id" ? "en" : "id";
        ctx.state.setLanguage(remoteJid, nextLang);
        if (ctx.client?.updateUserProfile) {
            ctx.client.updateUserProfile(remoteJid, { language: nextLang }).catch((err: unknown) => {
                console.warn("[Message] Failed to update language on core:", err);
            });
        }
        if (ctx.sendButtons) {
            await ctx.sendButtons(remoteJid, buildWelcomeButtons(nextLang));
        } else {
            await ctx.sendText(remoteJid, t("languageSwitched", nextLang, { storeUrl: config.STORE_URL }));
        }
        return;
    }

    // Bare order ID inquiry (e.g. "ORD-ABC123" or "#ORD-ABC123")
    const orderMatch = trimmed.match(/^#?(ORD-[A-Z0-9]{4,10})$/i);
    if (orderMatch && orderMatch[1]) {
        const cleanId = orderMatch[1].toUpperCase();
        try {
            const order = await ctx.client.getOrderStatus(cleanId);
            await ctx.sendText(remoteJid, formatStatusText(order, userLang));
        } catch (err: unknown) {
            const errMsg = err instanceof Error ? err.message : String(err);
            await ctx.sendText(
                remoteJid,
                t("status.notFound", userLang, { orderId: cleanId, error: errMsg })
            );
        }
        return;
    }

    // Drop stale/unknown interactive button or list IDs from legacy messages
    if (/^(btn_|act_|opt_|cat_|item_|nav_|curr_)/.test(trimmed)) {
        return;
    }

    // Do NOT auto-reply with the welcome template for structured web support / refund / kendala messages
    // generated by zwush.store so human admin can handle the customer directly.
    if (isWebSupportTemplateMessage(trimmed)) {
        return;
    }

    // Default IDLE message -> Support Welcome card redirecting to web storefront + Live Chat CTA (10s cooldown)
    const now = Date.now();
    const lastGreeting = ctx.state.getLastGreetingAt(remoteJid) || 0;
    if (now - lastGreeting < 10000) {
        return;
    }
    ctx.state.setLastGreetingAt(remoteJid, now);
    await sendSupportWelcome(remoteJid, userLang, ctx);
}

/**
 * Detects structured support, refund, payment-issue, FAILED-order, or Minecoins-order
 * messages pre-filled by zwush.store wa.me links so the bot stays silent for human admin takeover.
 */
export function isWebSupportTemplateMessage(text: string): boolean {
    const normalized = text.trim();
    if (!normalized) return false;

    const startsWithWebAdminGreeting =
        /^(halo\s+admin\s+zwush\s+store|hello\s+zwush\s+store\s+admin)\b/i.test(normalized);
    const hasSupportOrOrderKeywords =
        /(\brefund\b|\bkendala\b|\bbutuh\s+bantuan\b|\bneed\s+help\b|\bfailed\b|\bdibatalkan\b|\bcancelled\b|\btop\s*up\s+minecoins\b|\bminecoins\s+top\s*up\b)/i.test(
            normalized
        );
    const hasStructuredOrderField = /(^|\n)\s*order\s*id\s*:/i.test(normalized);
    const hasStructuredPackageField =
        /(^|\n)\s*(paket|package)\s*:/i.test(normalized) && /(^|\n)\s*(harga|price)\s*:/i.test(normalized);

    if (startsWithWebAdminGreeting && (hasSupportOrOrderKeywords || hasStructuredOrderField || hasStructuredPackageField)) {
        return true;
    }

    // Also catch user-edited web support/refund templates that kept the multi-line Order ID + support context
    if (
        hasStructuredOrderField &&
        (hasSupportOrOrderKeywords || /(^|\n)\s*(gamertag|nominal|item|alasan|reason)\s*:/i.test(normalized))
    ) {
        return true;
    }

    return false;
}
