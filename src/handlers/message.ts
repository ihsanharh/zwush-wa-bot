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
    startUserLiveChat
} from "../flows/supportFlow";
import { handleAdminAction } from "./adminActions";
import { handleAdminVoucherTextInput } from "./adminVouchers";
import { handleAdminFeaturedInput } from "./adminFeatured";
import type { IncomingImageAttachment } from "../types";
import {
    buildAdminPanelMenu,
    buildAdminPanelQuickReply,
    buildWelcomeButtons
} from "../utils/interactiveBuilders";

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
        await ctx.sendText(remoteJid, t("greeting", lang, { storeUrl: config.STORE_URL }));
    }
}

export async function handleIncomingMessage(
    remoteJidOrEvent: string | unknown,
    fromMeOrCtx: boolean | BotContext,
    bodyText?: string,
    ctx?: BotContext,
    participant?: string,
    timestampSeconds?: number,
    quotedMessageId?: string,
    mentionedJidsList?: string[],
    incomingImage?: IncomingImageAttachment
): Promise<void> {
    let remoteJid: string | undefined;
    let fromMe = false;
    let text = "";
    let context: BotContext;
    let part = participant;
    let quotedId = quotedMessageId;
    let mentionedJids: string[] = mentionedJidsList || [];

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
        text = extractMessageText(ev?.message) || "";
        context = fromMeOrCtx as BotContext;
        if (!quotedId) {
            quotedId = extractQuotedMessageId(ev?.message);
        }
        if (mentionedJids.length === 0) {
            mentionedJids = extractMentionedJids(ev?.message);
        }
    }

    if (!remoteJid || !context) return;
    if ((!text || !text.trim()) && !incomingImage) return;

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
            mentionedJids,
            incomingImage
        )
    );
}

async function handleIncomingMessageInternal(
    remoteJid: string,
    fromMe: boolean,
    bodyText: string,
    ctx: BotContext,
    participant?: string,
    mentionedJids: string[] = [],
    incomingImage?: IncomingImageAttachment
): Promise<void> {
    const isGroup = remoteJid.endsWith("@g.us");
    if (!isPrivateChat(remoteJid) && !isGroup) {
        return;
    }

    const trimmed = bodyText.trim();
    if (!trimmed && !incomingImage) return;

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

    // Drop captionless images unless sender is an admin actively uploading a featured bundle image in this chat
    if (!trimmed && incomingImage) {
        const featStep = isAdmin ? ctx.state.getAdminFeaturedStep?.(effectiveSender, remoteJid) : undefined;
        if (featStep !== "ADMIN_AWAITING_FEATURED_IMAGE") {
            return;
        }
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

        if (!isAuthorizedGroup || !participant) {
            return;
        }

        if (isAdmin && (trimmed.startsWith("admin_") || trimmed.startsWith("btn_admin_") || trimmed.startsWith("cmd_"))) {
            const handledAdminAction = await handleAdminAction(
                remoteJid,
                trimmed,
                effectiveSender,
                true,
                userLang,
                ctx
            );
            if (handledAdminAction) return;
        }

        const adminOrderCmdMatch = isAdmin ? trimmed.match(/^\/(cancel|refund)\s+#?((?:ORD|SIM)-[A-Z0-9-]{4,24})(?:\s+(.+))?$/i) : null;
        if (adminOrderCmdMatch && adminOrderCmdMatch[1] && adminOrderCmdMatch[2]) {
            const cmdType = adminOrderCmdMatch[1].toLowerCase();
            const customPayload = adminOrderCmdMatch[3] ? adminOrderCmdMatch[3].trim().slice(0, 200) : "";
            const targetAction = customPayload
                ? `btn_admin_${cmdType}_${adminOrderCmdMatch[2].toUpperCase()}::${customPayload}`
                : `btn_admin_${cmdType}_${adminOrderCmdMatch[2].toUpperCase()}`;
            await handleAdminAction(
                remoteJid,
                targetAction,
                effectiveSender,
                true,
                userLang,
                ctx
            );
            return;
        }

        if (isAdmin) {
            const adminStep = ctx.state.getAdminVoucherStep
                ? ctx.state.getAdminVoucherStep(effectiveSender, remoteJid)
                : ctx.state.getSession(effectiveSender).step;
            if (adminStep && adminStep.startsWith("ADMIN_AWAITING_VOUCHER_")) {
                const handledVoucherInput = await handleAdminVoucherTextInput(
                    remoteJid,
                    trimmed,
                    effectiveSender,
                    true,
                    userLang,
                    ctx
                );
                if (handledVoucherInput) return;
            }

            const featuredStep = ctx.state.getAdminFeaturedStep?.(effectiveSender, remoteJid);
            if (featuredStep && featuredStep.startsWith("ADMIN_AWAITING_FEATURED_")) {
                const handledFeaturedInput = await handleAdminFeaturedInput(
                    remoteJid,
                    trimmed,
                    effectiveSender,
                    true,
                    userLang,
                    ctx,
                    incomingImage
                );
                if (handledFeaturedInput) return;
            }
        }

        if (!isAdmin) {
            return;
        }

        const isAdminGroup = !adminGroupJid || remoteJid === adminGroupJid;
        if (isAdminGroup) {
            const isMention = trimmed === "@" || isBotMentioned(trimmed, mentionedJids, ctx.botJid, ctx.botLid);
            if (isMention) {
                const isMaint = ctx.state.isMaintenanceMode ? ctx.state.isMaintenanceMode() : false;
                try {
                    if (ctx.sendList) {
                        await ctx.sendList(remoteJid, buildAdminPanelMenu(userLang, isMaint));
                    } else if (ctx.sendButtons) {
                        await ctx.sendButtons(remoteJid, buildAdminPanelQuickReply(userLang, isMaint));
                    } else {
                        const qr = buildAdminPanelQuickReply(userLang, isMaint);
                        await ctx.sendText(remoteJid, qr.text, [effectiveSender]);
                    }
                } catch (err) {
                    console.error("[Admin Panel] Failed to send list menu, falling back to quick reply / text:", err);
                    if (ctx.sendButtons) {
                        await ctx.sendButtons(remoteJid, buildAdminPanelQuickReply(userLang, isMaint));
                    } else {
                        const qr = buildAdminPanelQuickReply(userLang, isMaint);
                        await ctx.sendText(remoteJid, qr.text, [effectiveSender]);
                    }
                }
                return;
            }
        }

        return;
    }

    // 2. Private 1:1 Support Chat Routing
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

    // Prevent bot self-reply loops in private chat
    if (fromMe) {
        return;
    }

    // Admin actions & wizards in private chat for authorized admins
    if (isAdmin) {
        if (trimmed.startsWith("admin_") || trimmed.startsWith("btn_admin_") || trimmed.startsWith("cmd_")) {
            const handledAdmin = await handleAdminAction(remoteJid, trimmed, remoteJid, false, userLang, ctx);
            if (handledAdmin) return;
        }
        const dmOrderCmdMatch = trimmed.match(/^\/(cancel|refund)\s+#?((?:ORD|SIM)-[A-Z0-9-]{4,24})(?:\s+(.+))?$/i);
        if (dmOrderCmdMatch && dmOrderCmdMatch[1] && dmOrderCmdMatch[2]) {
            const cmdType = dmOrderCmdMatch[1].toLowerCase();
            const customPayload = dmOrderCmdMatch[3] ? dmOrderCmdMatch[3].trim().slice(0, 200) : "";
            const targetAction = customPayload
                ? `btn_admin_${cmdType}_${dmOrderCmdMatch[2].toUpperCase()}::${customPayload}`
                : `btn_admin_${cmdType}_${dmOrderCmdMatch[2].toUpperCase()}`;
            await handleAdminAction(
                remoteJid,
                targetAction,
                remoteJid,
                false,
                userLang,
                ctx
            );
            return;
        }
        const adminStep = ctx.state.getAdminVoucherStep
            ? ctx.state.getAdminVoucherStep(remoteJid, remoteJid)
            : ctx.state.getSession(remoteJid).step;
        if (adminStep && adminStep.startsWith("ADMIN_AWAITING_VOUCHER_")) {
            const handledVoucher = await handleAdminVoucherTextInput(remoteJid, trimmed, remoteJid, false, userLang, ctx);
            if (handledVoucher) return;
        }
        const featuredStep = ctx.state.getAdminFeaturedStep?.(effectiveSender, remoteJid);
        if (featuredStep && featuredStep.startsWith("ADMIN_AWAITING_FEATURED_")) {
            const handledFeatured = await handleAdminFeaturedInput(
                remoteJid,
                trimmed,
                remoteJid,
                false,
                userLang,
                ctx,
                incomingImage
            );
            if (handledFeatured) return;
        }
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

    // Default IDLE message -> Support Welcome card redirecting to web storefront + Live Chat CTA (10s cooldown)
    const now = Date.now();
    const lastGreeting = ctx.state.getLastGreetingAt(remoteJid) || 0;
    if (now - lastGreeting < 10000) {
        return;
    }
    ctx.state.setLastGreetingAt(remoteJid, now);
    await sendSupportWelcome(remoteJid, userLang, ctx);
}
